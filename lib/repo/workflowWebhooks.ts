import { createHmac, randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { BlockList, isIP } from "node:net";
import { deriveKey } from "@/lib/auth";
import type { Db } from "@/lib/database/client";
import { getDb } from "@/lib/db";

export const WEBHOOK_EVENT = /^[a-z][a-z0-9_.-]{0,79}$/i;
const MAX_ATTEMPTS = 6;

function configuredDestination(org: number, name: string) {
  try {
    const options = JSON.parse(process.env.ROUTEFLOW_WEBHOOK_DESTINATIONS ?? "{}");
    const entry = Object.hasOwn(options,name) ? options[name] : undefined;
    if (entry?.organizationId !== org || typeof entry.url !== "string") return null;
    const url = new URL(entry.url);
    return url.protocol === "https:" && !url.username && !url.password && !url.hash &&
      !url.port && !isIP(url.hostname) && url.hostname.includes(".") ? url : null;
  } catch {
    return null;
  }
}

const webhookSecret = (id: string) => deriveKey(`workflow-webhook:${id}`).toString("hex");

export async function subscribeWorkflowWebhook(org: number, destination: string, kinds: string[]) {
  if (!configuredDestination(org,destination)) return null;
  const id = randomUUID();
  await getDb().prepare(`INSERT INTO workflow_webhooks (id,organization_id,destination,kinds,created_at)
    VALUES (?::uuid,?,?,ARRAY(SELECT jsonb_array_elements_text(?::jsonb)),?)`)
    .run(id,org,destination,JSON.stringify(kinds),new Date().toISOString());
  return { id };
}

export async function getWebhookSigningSecret(org: number, id: string) {
  const row = await getDb().prepare("SELECT id FROM workflow_webhooks WHERE organization_id=? AND id=?::uuid AND revoked_at IS NULL").get(org,id);
  return row ? webhookSecret(id) : null;
}

export async function listWorkflowWebhooks(org: number) {
  return getDb().prepare("SELECT id,destination,kinds,created_at,revoked_at FROM workflow_webhooks WHERE organization_id=? ORDER BY created_at DESC LIMIT 100").all(org);
}

export async function revokeWorkflowWebhook(org: number, id: string) {
  const result = await getDb().prepare("UPDATE workflow_webhooks SET revoked_at=? WHERE id=?::uuid AND organization_id=? AND revoked_at IS NULL")
    .run(new Date().toISOString(),id,org);
  return result.changes === 1;
}

export async function webhookDeliveryStatus(org: number, id: string) {
  return getDb().prepare(`SELECT event_id,attempts,next_attempt_at,delivered_at FROM workflow_webhook_deliveries
    WHERE organization_id=? AND webhook_id=?::uuid ORDER BY id DESC LIMIT 100`).all(org,id);
}

export async function queueWorkflowWebhooks(db: Db, org: number, event: {
  id: number; kind: string; entityType: string | null; entityId: number | null; occurredAt: string;
}) {
  await db.prepare(`INSERT INTO workflow_webhook_deliveries (organization_id,webhook_id,event_id,body,next_attempt_at)
    SELECT w.organization_id,w.id,?,?,? FROM workflow_webhooks w
    JOIN organizations o ON o.id=w.organization_id AND o.active=1 AND o.integrations_enabled
    WHERE w.organization_id=? AND w.revoked_at IS NULL AND ? = ANY(w.kinds)
    ON CONFLICT (webhook_id,event_id) DO NOTHING`).run(event.id,JSON.stringify(event),new Date().toISOString(),org,event.kind);
}

const nonPublic = new BlockList();
for (const [base,bits] of [
  ["0.0.0.0",8],["10.0.0.0",8],["100.64.0.0",10],["127.0.0.0",8],["169.254.0.0",16],
  ["172.16.0.0",12],["192.0.0.0",24],["192.0.2.0",24],["192.168.0.0",16],["198.18.0.0",15],
  ["198.51.100.0",24],["203.0.113.0",24],["224.0.0.0",3],
] as const) nonPublic.addSubnet(base,bits);

async function deliver(url: URL, webhookId: string, eventId: number, body: string) {
  // Resolve once and connect to the selected address. TLS still authenticates the configured host.
  const { address } = await lookup(url.hostname,{ family:4 });
  if (nonPublic.check(address)) return false;
  const signature = createHmac("sha256",Buffer.from(webhookSecret(webhookId),"hex")).update(body).digest("hex");
  return new Promise<boolean>((resolve) => {
    const req = request(url,{
      method:"POST", family:4, agent:false, signal:AbortSignal.timeout(8_000),
      lookup:(_host,_opts,callback) => callback(null,address,4),
      headers:{ "Content-Type":"application/json","Content-Length":Buffer.byteLength(body),
        "X-RouteFlow-Event":String(eventId),"X-RouteFlow-Signature":`sha256=${signature}` },
    },res => {
      res.destroy();
      resolve((res.statusCode ?? 0) >= 200 && (res.statusCode ?? 0) < 300);
    });
    req.on("error",() => resolve(false));
    req.end(body);
  });
}

type Delivery = { id: number; webhook_id: string; event_id: number; body: string; destination: string; attempts: number };

export async function drainWorkflowWebhooks(org: number) {
  const db = getDb();
  const now = Date.now();
  const batch = await db.prepare(`WITH due AS (
      SELECT d.id,w.destination FROM workflow_webhook_deliveries d
      JOIN workflow_webhooks w ON w.id=d.webhook_id AND w.organization_id=d.organization_id
      JOIN organizations o ON o.id=d.organization_id AND o.active=1 AND o.integrations_enabled
      WHERE d.organization_id=? AND d.delivered_at IS NULL AND d.attempts<? AND d.next_attempt_at<=?
        AND w.revoked_at IS NULL ORDER BY d.id LIMIT 8 FOR UPDATE OF d SKIP LOCKED
    ) UPDATE workflow_webhook_deliveries d SET next_attempt_at=?
      FROM due WHERE d.id=due.id AND d.organization_id=?
      RETURNING d.id,d.webhook_id,d.event_id,d.body,d.attempts,due.destination`)
    .all(org,MAX_ATTEMPTS,new Date(now).toISOString(),new Date(now+120_000).toISOString(),org) as unknown as Delivery[];
  await Promise.all(batch.map(async job => {
    const url = configuredDestination(org,job.destination);
    const ok = url ? await deliver(url,job.webhook_id,job.event_id,job.body).catch(() => false) : false;
    const stamp = Date.now();
    await db.prepare(`UPDATE workflow_webhook_deliveries SET attempts=attempts+1,delivered_at=?,next_attempt_at=?
      WHERE organization_id=? AND id=? AND attempts=?`).run(ok ? new Date(stamp).toISOString() : null,
        new Date(stamp + 60_000 * 2 ** job.attempts).toISOString(),org,job.id,job.attempts);
  }));
}
