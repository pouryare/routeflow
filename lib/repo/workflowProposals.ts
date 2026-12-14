import type { NextRequest } from "next/server";
import { integrationError, integrationInput, integrationJson, isIntegrationKeyId } from "@/lib/integrationHttp";
import { parseCorrection } from "@/lib/mcp/corrections";
import { ToolInputError } from "@/lib/mcp/inputs";
import { correctionStatus, ownSalesDraftStatus, stageCorrection } from "@/lib/repo/integrationCorrections";
import { draftContact, draftOrder, draftPurchase } from "@/lib/repo/mcpDrafts";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { PaymentError } from "@/lib/repo/payments";
import { StockError } from "@/lib/repo/stock";
import { getDb } from "@/lib/db";
import { isOwner } from "@/lib/roles";
import type { Session } from "@/lib/session";

const drafts = { contact:draftContact, order:draftOrder, purchase:draftPurchase } as const;

export async function createWorkflowProposal(
  req: NextRequest, session: Session, keyId: string, kind: keyof typeof drafts | "correction",
) {
  const input = await integrationInput(req);
  if (!input) return integrationError(400,"invalid_proposal","اطلاعات پیشنهاد معتبر نیست");
  try {
    const proposal = kind === "correction"
      ? await stageCorrection(session,keyId,parseCorrection(input))
      : await drafts[kind](session,keyId,input);
    return integrationJson({ proposal },201);
  } catch (error) {
    if (error instanceof ToolInputError || error instanceof LedgerError || error instanceof PaymentError || error instanceof StockError) {
      return integrationError(409,"proposal_conflict",error.message);
    }
    throw error;
  }
}

export async function workflowProposalStatus(session: Session, id: string, historical: boolean) {
  if (!isIntegrationKeyId(id)) return integrationError(404,"proposal_not_found","پیشنهاد پیدا نشد");
  const proposal = historical && isOwner(session.role) ? await correctionStatus(session.organizationId,id) : await ownSalesDraftStatus(session,id);
  return proposal ? integrationJson({ proposal }) : integrationError(404,"proposal_not_found","پیشنهاد پیدا نشد");
}


export async function isSubmittingCredential(org: number, keyId: string, path: string[], id: string | undefined) {
  if (path[0] !== "admin" || !isIntegrationKeyId(id)) return false;
  const table = path[1] === "integration-corrections" ? "integration_corrections"
    : path[1] === "historical-sale-batches" ? "historical_sale_batch_approvals" : null;
  if (!table) return false;
  const row = await getDb().prepare(`SELECT 1 FROM ${table}
    WHERE organization_id=? AND id=?::uuid AND integration_key_id=?::uuid`).get(org,id,keyId);
  return !!row;
}
