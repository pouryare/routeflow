import { deriveKey } from "@/lib/auth";
import { integrationError, integrationInput, integrationJson } from "@/lib/integrationHttp";
import { rateLimitDb } from "@/lib/repo/rateLimitDb";
import { checkSecondFactor, secondFactorRequired } from "@/lib/repo/secondFactor";
import type { Session } from "@/lib/session";
import { mintTrust, normaliseCode, readTrust } from "@/lib/stepUp";
import type { NextRequest } from "next/server";

const signingKey = (id: string) => deriveKey(`workflow-step-up:${id}`);

export function validWorkflowStepUp(req: NextRequest, session: Session, keyId: string) {
  return !!readTrust(signingKey(keyId), req.headers.get("x-routeflow-step-up"), session.user.id, session.user.token_version);
}

export async function issueWorkflowStepUp(req: NextRequest, session: Session, keyId: string) {
  const userId = session.user.id;
  if (!await secondFactorRequired(userId)) return integrationError(403, "step_up_not_enrolled", "ورود دومرحله‌ای را در امنیت حساب فعال کنید");
  const limit = await rateLimitDb(`stepup:${userId}`, [
    { max: 5, windowMs: 10 * 60_000 },
    { max: 20, windowMs: 60 * 60_000 },
  ]);
  if (!limit.allowed) {
    const response = integrationError(429, "step_up_rate_limit", "تعداد تلاش‌ها بیش از حد مجاز است");
    response.headers.set("Retry-After", String(limit.retryAfterSeconds));
    return response;
  }
  const data = await integrationInput(req);
  const code = normaliseCode(typeof data?.code === "string" ? data.code : "");
  if (!code || !await checkSecondFactor(userId, code)) return integrationError(400, "invalid_step_up_code", "کد نادرست است");
  return integrationJson({ token: mintTrust(signingKey(keyId), userId, session.user.token_version), expiresIn: 600 });
}
