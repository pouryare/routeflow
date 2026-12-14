import { NextRequest } from "next/server";
import { withDbActor, withDbScope } from "@/lib/database/scope";
import { integrationError, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { approveAndPostSaleBatch } from "@/lib/repo/historicalSaleBatchApprovals";
import { HistoricalSaleError } from "@/lib/repo/historicalSales";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";
import { guardStepUp } from "@/lib/repo/stepUp";
import { StockError } from "@/lib/repo/stock";
import { OWNER_ROLES } from "@/lib/roles";
import { orgScopeId, requireRole } from "@/lib/session";

export async function POST(req: NextRequest, context: RouteContext<"/api/admin/historical-sale-batches/[id]/post">) {
  const guard = await requireRole(req, OWNER_ROLES);
  if (!guard.ok) return guard.response;
  const { session } = guard;
  if (orgScopeId(session) === null || session.actorId !== undefined || session.user.must_change_password) {
    return integrationError(403, "owner_required", "برای تأیید از حساب مالک شرکت وارد شوید");
  }
  const { id } = await context.params;
  if (!isIntegrationKeyId(id) || (await integrationInput(req))?.approve !== true) {
    return integrationError(400, "invalid_approval", "شناسه یا تأیید دسته معتبر نیست");
  }
  const stepUp = await guardStepUp(req, session, "owner_settings");
  if (stepUp) return stepUp;
  try {
    const result = await withDbScope(`org:${session.organizationId}`, () =>
      withDbActor(String(session.user.id), () => approveAndPostSaleBatch(session, id)));
    return result ? integrationJson({ ok: true, ...result }, result.replayed ? 200 : 201)
      : integrationError(404, "batch_not_found", "دستهٔ فروش پیدا نشد");
  } catch (error) {
    if (error instanceof HistoricalSaleError || error instanceof LedgerError || error instanceof PaymentError || error instanceof StockError) {
      return integrationError(409, "posting_conflict", error.message);
    }
    throw error;
  }
}
