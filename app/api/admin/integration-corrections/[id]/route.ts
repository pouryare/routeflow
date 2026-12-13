import type { NextRequest } from "next/server";
import { withDbActor, withDbScope } from "@/lib/database/scope";
import { integrationError, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { OrderError } from "@/lib/orders";
import { PurchaseError } from "@/lib/purchases";
import { CrmError } from "@/lib/repo/crm/write";
import { ToolInputError } from "@/lib/mcp/inputs";
import { decideIntegrationCorrection } from "@/lib/repo/integrationCorrections";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";
import { guardStepUp } from "@/lib/repo/stepUp";
import { StockError } from "@/lib/repo/stock";
import { OWNER_ROLES } from "@/lib/roles";
import { orgScopeId, requireRole } from "@/lib/session";

export async function POST(req: NextRequest, context: RouteContext<"/api/admin/integration-corrections/[id]">) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const { session } = guard;
  if (orgScopeId(session) === null || session.actorId !== undefined || session.user.must_change_password) {
    return integrationError(403,"owner_required","برای تصمیم‌گیری از حساب مالک شرکت وارد شوید");
  }
  const { id } = await context.params;
  const body = await integrationInput(req);
  const decision = body?.decision;
  const answer = typeof body?.answer === "string" ? body.answer.trim() : undefined;
  if (!isIntegrationKeyId(id) || (decision !== "posted" && decision !== "dismissed") || (answer && answer.length > 500)) {
    return integrationError(400,"invalid_decision","تصمیم یا پاسخ معتبر نیست");
  }
  const stepUp = await guardStepUp(req,session,"owner_settings");
  if (stepUp) return stepUp;
  try {
    const review = await withDbScope(`org:${session.organizationId}`, () => withDbActor(String(session.user.id),
      () => decideIntegrationCorrection(session,id,decision,answer)));
    return review ? integrationJson({ ok: true, review }) : integrationError(404,"proposal_not_found","پیشنهاد پیدا نشد یا منقضی شده است");
  } catch (error) {
    if (error instanceof ToolInputError || error instanceof LedgerError || error instanceof PaymentError || error instanceof StockError ||
        error instanceof CrmError || error instanceof OrderError || error instanceof PurchaseError) {
      return integrationError(409,"correction_conflict",error.message);
    }
    throw error;
  }
}
