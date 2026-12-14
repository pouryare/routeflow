import type { NextRequest } from "next/server";
import { integrationError, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { DEFAULT_INTEGRATION_KEY_DAYS, MAX_INTEGRATION_KEY_DAYS, PERMANENT_DELETE_SCOPE, integrationScopesFor, INTEGRATION_ROLES, type IntegrationScope } from "@/lib/integrationScopes";
import { integrationKeys, integrationsEnabled, issueIntegrationKey, renameIntegrationKey, revokeIntegrationKey, rotateIntegrationKey } from "@/lib/repo/integrationKeys";
import { guardStepUp } from "@/lib/repo/stepUp";
import { requireRole, type Session } from "@/lib/session";
import { withDbActor, withDbScope } from "@/lib/database/scope";

async function self(req: NextRequest, run: (session: Session) => Promise<import("next/server").NextResponse>) {
  const guard = await requireRole(req, INTEGRATION_ROLES);
  if (!guard.ok) return guard.response;
  const { session } = guard;
  if (session.actorId !== undefined || session.user.must_change_password || !Number.isSafeInteger(session.organizationId) || session.organizationId <= 0) {
    return integrationError(403, "account_required", "از حساب شرکت خود وارد شوید");
  }
  return withDbScope(`org:${session.organizationId}`, () => withDbActor(String(session.user.id), () => run(session)));
}

export const GET = (req: NextRequest) => self(req, async session => integrationJson({
  ok: true,
  enabled: await integrationsEnabled(session.organizationId),
  keys: await integrationKeys(session.organizationId, session.user.id),
}));

export const POST = (req: NextRequest) => self(req, async session => {
  const data = await integrationInput(req);
  if (data?.action === "revoke" && isIntegrationKeyId(data.id)) {
    return await revokeIntegrationKey(session, data.id, false)
      ? integrationJson({ ok: true })
      : integrationError(404, "key_not_found", "کلید پیدا نشد");
  }
  const name = typeof data?.name === "string" ? data.name.trim() : "";
  if (data?.action === "rename" && isIntegrationKeyId(data.id) && name && name.length <= 80) {
    return await renameIntegrationKey(session,data.id,name)
      ? integrationJson({ ok:true })
      : integrationError(404,"key_not_found","کلید پیدا نشد");
  }
  if (data?.action === "rotate" && isIntegrationKeyId(data.id)) {
    const stepUp = await guardStepUp(req,session,"api_key_rotate");
    if (stepUp) return stepUp;
    const replacement = await rotateIntegrationKey(session,data.id);
    return replacement ? integrationJson({ ok:true,...replacement },201)
      : integrationError(409,"key_rotation_failed","کلید قابل جایگزینی نیست");
  }
  const allowed = integrationScopesFor(session.role);
  const scopes = data?.scopes;
  const days = data?.expiresInDays === undefined ? DEFAULT_INTEGRATION_KEY_DAYS : data.expiresInDays;
  if (data?.action !== "issue" || typeof days !== "number" || !Number.isInteger(days) || days < 1 ||
      days > MAX_INTEGRATION_KEY_DAYS || !name || name.length > 80 || !Array.isArray(scopes) || !scopes.length ||
      scopes.length > allowed.length || !scopes.every(scope => allowed.includes(scope)) || new Set(scopes).size !== scopes.length) {
    return integrationError(400, "invalid_key_request", "نام، مدت اعتبار و دسترسی‌های کلید را بررسی کنید");
  }
  const stepUp = await guardStepUp(req, session, scopes.includes(PERMANENT_DELETE_SCOPE) ? "api_purge_key" : "owner_settings");
  if (stepUp) return stepUp;
  const created = await issueIntegrationKey(session, name, scopes as IntegrationScope[], days);
  return created ? integrationJson({ ok: true, ...created }, 201)
    : integrationError(403, "integrations_disabled", "دسترسی API شرکت خاموش است");
});
