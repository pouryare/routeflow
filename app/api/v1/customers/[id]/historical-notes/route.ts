import type { NextRequest } from "next/server";
import { isId } from "@/lib/inputChecks";
import { integrationError, integrationInput, integrationJson, withIntegration } from "@/lib/integrationHttp";
import { recordHistoricalNote } from "@/lib/repo/crm/historicalNote";
import { CrmError } from "@/lib/repo/crm/write";

export const POST = (req: NextRequest, context: RouteContext<"/api/v1/customers/[id]/historical-notes">) =>
  withIntegration(req, "history:notes", async (session, keyId) => {
    const { id } = await context.params;
    if (!isId(id)) return integrationError(400, "invalid_customer", "شناسهٔ مشتری معتبر نیست");
    try {
      const activityId = await recordHistoricalNote(session, Number(id), await integrationInput(req), keyId);
      return integrationJson({ ok: true, activityId }, 201);
    } catch (error) {
      if (!(error instanceof CrmError)) throw error;
      const code = error.status === 404 ? "customer_not_found" : error.status === 403 ? "history_forbidden"
        : error.status === 409 ? "note_conflict" : "invalid_note";
      return integrationError(error.status, code, error.message);
    }
  });
