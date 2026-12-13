import { NextRequest, type NextResponse } from "next/server";
import { integrationError, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { integrationKeys, integrationsEnabled, revokeIntegrationKey, setIntegrationsEnabled } from "@/lib/repo/integrationKeys";
import { guardStepUp } from "@/lib/repo/stepUp";
import { orgScopeId, requireRole, type Session } from "@/lib/session";
import { OWNER_ROLES } from "@/lib/roles";
import { withDbActor, withDbScope } from "@/lib/database/scope";

async function owner(req: NextRequest, run: (session: Session) => Promise<NextResponse>) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const { session } = guard;
  if (session.actorId !== undefined || session.user.must_change_password || orgScopeId(session) === null) {
    return integrationError(403, "company_required", "ابتدا با حساب مالک یک شرکت را انتخاب کنید");
  }
  return withDbScope(`org:${session.organizationId}`, () => withDbActor(String(session.user.id), () => run(session)));
}

export const GET = (req: NextRequest) => owner(req, async session => integrationJson({
  ok: true, enabled: await integrationsEnabled(session.organizationId), keys: await integrationKeys(session.organizationId, null),
}));

export const PUT = (req: NextRequest) => owner(req, async session => {
  const data = await integrationInput(req);
  if (typeof data?.enabled !== "boolean") return integrationError(400, "invalid_policy", "وضعیت دسترسی معتبر نیست");
  const stepUp = await guardStepUp(req, session, "owner_settings");
  if (stepUp) return stepUp;
  await setIntegrationsEnabled(session.organizationId, data.enabled);
  return integrationJson({ ok: true, enabled: data.enabled });
});

export const POST = (req: NextRequest) => owner(req, async session => {
  const data = await integrationInput(req);
  if (!isIntegrationKeyId(data?.id)) return integrationError(400, "invalid_id", "شناسهٔ کلید معتبر نیست");
  const stepUp = await guardStepUp(req, session, "owner_settings");
  if (stepUp) return stepUp;
  return await revokeIntegrationKey(session, data.id, true)
    ? integrationJson({ ok: true })
    : integrationError(404, "key_not_found", "کلید پیدا نشد");
});
