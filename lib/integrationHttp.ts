import { NextResponse, type NextRequest } from "next/server";
import { withDbActor, withDbScope } from "@/lib/database/scope";
import type { IntegrationScope } from "@/lib/integrationScopes";
import { authenticateIntegrationKey, markIntegrationKeyUsed } from "@/lib/repo/integrationKeys";
import type { Session } from "@/lib/session";

export function integrationError(status: number, code: string, error: string) {
  return NextResponse.json({ ok: false, code, error }, {
    status, headers: { "Cache-Control": "no-store", ...(status === 401 ? { "WWW-Authenticate": "Bearer" } : {}) },
  });
}

export const integrationJson = (body: object, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

export function integrationFromRequest(req: NextRequest) {
  const token = /^Bearer (rfk_[A-Za-z0-9_-]{43})$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  return token ? authenticateIntegrationKey(token) : Promise.resolve(null);
}

export async function withIntegration(
  req: NextRequest, scope: IntegrationScope, run: (session: Session, keyId: string) => Promise<NextResponse>,
) {
  const integration = await integrationFromRequest(req);
  if (!integration || integration.resource !== null) return integrationError(401, "invalid_key", "کلید API معتبر نیست");
  if (!integration.scopes.includes(scope)) return integrationError(403, "insufficient_scope", "این کلید اجازهٔ این عملیات را ندارد");
  const { id, session } = integration;
  return await withDbScope(`org:${session.organizationId}`, () =>
    withDbActor(String(session.user.id), async () => {
      const response = await run(session, id);
      if (response.ok) await markIntegrationKeyUsed(id);
      return response;
    }));
}

export async function integrationBytes(req: NextRequest, maxBytes: number): Promise<Buffer | null> {
  const reader = req.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > maxBytes) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks,size);
  } catch {
    return null;
  }
}

export async function integrationText(req: NextRequest, maxBytes: number): Promise<string | null> {
  const body = await integrationBytes(req,maxBytes);
  return body === null ? null : new TextDecoder().decode(body);
}

export async function integrationInput(req: NextRequest): Promise<Record<string, unknown> | null> {
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") return null;
  const raw = await integrationText(req,512 * 1024);
  if (raw === null) return null;
  try {
    const value: unknown = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

export function isIntegrationKeyId(id: unknown): id is string {
  return typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id);
}
