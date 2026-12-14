import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { deriveKey } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { PERMANENT_DELETE_SCOPE } from "@/lib/integrationScopes";
import { recordPermanentDeletion } from "./auditLog";
import { tombstone } from "./tombstones";

const targets = ["customers", "contacts", "suppliers", "products"] as const;
export type PurgeTarget = (typeof targets)[number];

export function purgeTarget(value: string): value is PurgeTarget {
  return targets.some(target => target === value);
}

const escapeIdent = (name: string) => '"' + name.replaceAll('"', '""') + '"';
type RecordState = { state: string; blockers: string[]; removable: string[] };

const customerReferences = [
  "SELECT 1 FROM customers WHERE organization_id=? AND (merged_into_id=? OR referred_by_customer_id=?)",
  "SELECT 1 FROM tasks WHERE organization_id=? AND entity_type IN ('customer','business','lead') AND entity_id=?",
  "SELECT 1 FROM photos WHERE activity_id IN (SELECT id FROM activities WHERE organization_id=? AND customer_id=?)",
  "SELECT 1 FROM photos WHERE entity_type='customer' AND entity_id IN (SELECT id FROM customers WHERE organization_id=? AND id=?)",
  "SELECT 1 FROM reminders WHERE entity_type='customer' AND entity_id IN (SELECT id FROM customers WHERE organization_id=? AND id=?)",
  "SELECT 1 FROM visit_plans WHERE entity_type='customer' AND entity_id IN (SELECT id FROM customers WHERE organization_id=? AND id=?)",
];

export async function recordState(org: number, target: PurgeTarget, id: number, lock = false): Promise<RecordState | null> {
  const db = getDb();
  const row = await db.prepare(`SELECT to_jsonb(r)::text AS snapshot FROM ${target} r
    WHERE organization_id=? AND id=?${lock ? " FOR UPDATE" : ""}`).get(org,id);
  if (!row) return null;
  // Refuse all linked state, including relations whose FK would otherwise cascade.
  const refs = await db.prepare(`SELECT n.nspname AS schema, r.relname AS relation, a.attname AS field
    FROM pg_constraint c JOIN pg_class r ON r.oid=c.conrelid JOIN pg_namespace n ON n.oid=r.relnamespace
    JOIN pg_attribute a ON a.attrelid=r.oid AND a.attnum=c.conkey[1]
    WHERE c.contype='f' AND c.confrelid=to_regclass(?) AND cardinality(c.conkey)=1`).all(`public.${target}`) as
    unknown as { schema: string; relation: string; field: string }[];
  const blockers: string[] = [];
  const removable: string[] = [];
  for (const ref of refs) {
    const relation = `${escapeIdent(ref.schema)}.${escapeIdent(ref.relation)}`;
    const field = escapeIdent(ref.field);
    const creation = target === "customers" && ref.relation === "activities" && ref.field === "customer_id";
    const condition = creation ? " AND type NOT IN ('lead_created','customer_created')" : "";
    if (await db.prepare(`SELECT 1 FROM ${relation} WHERE ${field}=?${condition} LIMIT 1`).get(id)) blockers.push(ref.relation);
    if (creation && !blockers.includes("activities")) {
      const records = await db.prepare("SELECT id FROM activities WHERE organization_id=? AND customer_id=? ORDER BY id").all(org,id);
      for (const item of records) removable.push(String(item.id));
    }
  }
  if (target === "customers") {
    for (const [i, sql] of customerReferences.entries()) {
      if (await db.prepare(sql).get(...(i === 0 ? [org,id,id] : [org,id]))) blockers.push(["related_customers","tasks","activity_photos","photos","reminders","visit_plans"][i]);
    }
    // Sales summaries are projections, but an existing row also proves sales history.
    if (await db.prepare("SELECT 1 FROM sales_daily WHERE organization_id=? AND customer_id=? LIMIT 1").get(org,id)) blockers.push("sales_history");
  }
  return { state: createHash("sha256").update(JSON.stringify([row.snapshot,removable])).digest("hex"),
    blockers: [...new Set(blockers)].sort(), removable };
}

function approvalDigest(value: string, org: number, user: number, key: string, target: PurgeTarget, id: number, state: string) {
  return createHmac("sha256", deriveKey(PERMANENT_DELETE_SCOPE)).update(JSON.stringify([value,org,user,key,target,id,state])).digest("hex");
}

export function deletionConfirmation(org: number, user: number, key: string, target: PurgeTarget, id: number, state: string) {
  const expires = String(Date.now() + 5 * 60_000);
  return `${expires}.${approvalDigest(expires,org,user,key,target,id,state)}`;
}

export function acceptsDeletion(proof: string, org: number, user: number, key: string, target: PurgeTarget, id: number, state: string) {
  const parts = /^(\d{13})\.([a-f0-9]{64})$/.exec(proof);
  return !!parts && Number(parts[1]) > Date.now() && timingSafeEqual(
    Buffer.from(parts[2],"hex"), Buffer.from(approvalDigest(parts[1],org,user,key,target,id,state),"hex"),
  );
}

/** Runs inside the approval transaction, after locking the record and rechecking its references. */
export async function purgeRecord(org: number, user: number, target: PurgeTarget, id: number, reason: string, creationRows: string[]) {
  const db = getDb();
  if (target === "customers" && creationRows.length) {
    await db.prepare("SELECT set_config('rf.purge_customer',?,true)").get(String(id));
    await db.prepare(`DELETE FROM activities WHERE organization_id=? AND customer_id=?
      AND type IN ('lead_created','customer_created') AND id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)`)
      .run(org,id,JSON.stringify(creationRows));
    await db.prepare("SELECT set_config('rf.purge_customer','',true)").get();
    for (const activity of creationRows) await tombstone(org,"activities",Number(activity),db);
  }
  await db.prepare(`DELETE FROM ${target} WHERE organization_id=? AND id=?`).run(org,id);
  await tombstone(org,target,id,db);
  await recordPermanentDeletion(org,user,target,id,reason);
}
