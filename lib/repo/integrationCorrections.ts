import { createHash, randomUUID } from "node:crypto";
import { setRate } from "@/lib/commissionLedger";
import { getDb } from "@/lib/db";
import { setDriverRate } from "@/lib/driverCommissionLedger";
import { postsBusinessDraft, type Correction } from "@/lib/mcp/corrections";
import { ToolInputError } from "@/lib/mcp/inputs";
import { isOwner } from "@/lib/roles";
import type { Session } from "@/lib/session";
import { postApprovedBusinessDraft } from "./approvedMcpDrafts";
import { replaceAllocations } from "./payments";
import { withHistoricalEntry, checkHistoricalPeriod } from "./historicalEntry";
import { recordHistoricalReceipt } from "./historicalReceipts";
import { recordHistoricalRefund } from "./historicalRefunds";
import { recordHistoricalReturn } from "./historicalReturns";
import { recordHistoricalStaff } from "./historicalStaff";
import { recordHistoricalStockMovement } from "./historicalStock";
import { userWithRoleInOrg } from "./orgRefs";

type Result = {
  ids?: number[]; recorded?: boolean; answer?: string; movements?: unknown[]; allocations?: unknown[];
  recordType?: "lead" | "order" | "purchase"; status?: "DRAFT"; orderNumber?: string;
};
export type CorrectionReview = {
  id: string; payload: Correction; preview: Result; created_at: string; expires_at: string;
  decision: "posted" | "dismissed" | null; decided_at: string | null; result: Result | null;
};

function requiredResult<T>(result: T | null) {
  if (result === null) throw new ToolInputError("Historical entry is disabled for this role or date.");
  return result;
}

async function perform(session: Session, proposal: Exclude<Correction, { kind: "review_question" }>): Promise<Result> {
  const db = getDb();
  const org = session.organizationId;
  switch (proposal.kind) {
    case "receipt":
      return { ids: [requiredResult(await recordHistoricalReceipt(session, {
        ...proposal, amountToman: proposal.amount.toman,
      }))] };
    case "allocation":
      return requiredResult(await withHistoricalEntry(session, proposal.date, async () => {
        const payment = await db.prepare("SELECT id FROM payments WHERE organization_id=? AND id=? FOR UPDATE").get(org, proposal.paymentId);
        if (!payment) throw new ToolInputError("Payment not found.");
        await checkHistoricalPeriod(db, org, proposal.date);
        await replaceAllocations(org, proposal.paymentId, proposal.allocations);
        return { ids: [proposal.paymentId], allocations: proposal.allocations };
      }));
    case "return":
      return { ids: [requiredResult(await recordHistoricalReturn(session, proposal.orderId, proposal.date, proposal.source, proposal.selection))] };
    case "refund":
      return { ids: [requiredResult(await recordHistoricalRefund(session, { ...proposal, amount: proposal.amount.toman }))] };
    case "stock": {
      const ids = requiredResult(await recordHistoricalStockMovement(session, { ...proposal, kind: proposal.movement }));
      const movements = await db.prepare(`SELECT facility_id,product_id,batch_id,kind,base_qty FROM stock_movements WHERE organization_id=?
        AND id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint) ORDER BY id`).all(org, JSON.stringify(ids));
      return { ids, movements };
    }
    case "staff_assignment": {
      const result = requiredResult(await recordHistoricalStaff(session, proposal.userId, {
        kind: proposal.assignment, from: proposal.date, through: proposal.through, detail: proposal.detail, source: proposal.source,
      }));
      if (!("id" in result)) throw new ToolInputError("Worker not found or this assignment already exists.");
      return { ids: [result.id] };
    }
    case "commission_rate":
      return requiredResult(await withHistoricalEntry(session, proposal.date, async () => {
        await checkHistoricalPeriod(db, org, proposal.date);
        const roles = proposal.worker === "salesperson" ? ["phone_sales"] : ["delivery_driver", "field_rep"];
        if (!await userWithRoleInOrg(proposal.userId, roles, org)) throw new ToolInputError("Worker has no matching role in this company.");
        const fields = { rate_per_kg_toman: proposal.rate.toman, valid_from: proposal.date, created_by: session.user.id };
        const row = proposal.worker === "salesperson"
          ? await setRate(db, { ...fields, salesperson_user_id: proposal.userId })
          : await setDriverRate(db, { ...fields, driver_user_id: proposal.userId });
        return { ids: [row] };
      }));
  }
}

class PreviewRollback extends Error {
  constructor(readonly result: Result) { super("Rollback integration preview"); }
}

async function simulate(session: Session, proposal: Correction): Promise<Result> {
  if (proposal.kind === "review_question") return {};
  try {
    // Run the actual database-only historical path in a transaction that never commits.
    await getDb().tx(async () => { throw new PreviewRollback(await perform(session, proposal)); });
  } catch (error) {
    if (!(error instanceof PreviewRollback)) throw error;
    const { allocations, movements } = error.result;
    return { recorded: false, ...(allocations ? { allocations } : {}), ...(movements ? { movements } : {}) };
  }
  throw new Error("Preview transaction did not roll back");
}

const fields = "id,payload,preview,created_at,expires_at,decision,decided_at,result";

export async function stageCorrection(session: Session, keyId: string, proposal: Correction) {
  const db = getDb();
  const payload = JSON.stringify(proposal);
  const hash = createHash("sha256").update(payload);
  if (postsBusinessDraft(proposal) && !isOwner(session.role)) hash.update(`:${session.user.id}`);
  const fingerprint = hash.digest("hex");
  const now = new Date().toISOString();
  const existing = await db.prepare(`SELECT ${fields} FROM integration_corrections
    WHERE organization_id=? AND fingerprint=? AND (decision IS NOT NULL OR expires_at>?)`)
    .get(session.organizationId, fingerprint, now) as CorrectionReview | undefined;
  if (existing) return existing;
  const preview = await simulate(session, proposal);
  const result = await db.prepare(`INSERT INTO integration_corrections
    (id,organization_id,submitted_by,integration_key_id,fingerprint,payload,preview,created_at,expires_at)
    VALUES (?::uuid,?,?,?::uuid,?,?::jsonb,?::jsonb,?,?)
    ON CONFLICT (organization_id,fingerprint) DO UPDATE
      SET preview=excluded.preview,created_at=excluded.created_at,expires_at=excluded.expires_at
      WHERE integration_corrections.decision IS NULL AND integration_corrections.expires_at<=excluded.created_at
    RETURNING ${fields}`).get(randomUUID(),session.organizationId,session.user.id,keyId,fingerprint,payload,
      JSON.stringify(preview),now,new Date(Date.now()+7*86_400_000).toISOString()) as CorrectionReview | undefined;
  return result ?? await db.prepare(`SELECT ${fields} FROM integration_corrections WHERE organization_id=? AND fingerprint=?`)
    .get(session.organizationId,fingerprint) as CorrectionReview;
}

export async function correctionStatus(org: number, id: string) {
  return await getDb().prepare(`SELECT ${fields} FROM integration_corrections WHERE organization_id=? AND id=?::uuid`)
    .get(org,id) as CorrectionReview | undefined;
}

export async function ownSalesDraftStatus(session: Session, id: string) {
  // Staff can see the decision and IDs for their submission. The owner inbox keeps the source evidence.
  return await getDb().prepare(`SELECT id,decision,decided_at,expires_at,result FROM integration_corrections
    WHERE organization_id=? AND submitted_by=? AND id=?::uuid
    AND payload->>'kind'='review_question' AND payload->>'subject' IN ('new_contact','order_draft')`)
    .get(session.organizationId,session.user.id,id);
}

export async function pendingIntegrationCorrections(org: number) {
  return await getDb().prepare(`SELECT ${fields} FROM integration_corrections WHERE organization_id=? AND decision IS NULL
    AND expires_at>? ORDER BY created_at DESC LIMIT 25`).all(org,new Date().toISOString()) as unknown as CorrectionReview[];
}

export async function decideIntegrationCorrection(session: Session, id: string, decision: "posted" | "dismissed", answer?: string) {
  const db = getDb();
  return db.tx(async () => {
    const row = await db.prepare(`SELECT ${fields},submitted_by,integration_key_id FROM integration_corrections WHERE organization_id=? AND id=?::uuid FOR UPDATE`)
      .get(session.organizationId,id) as (CorrectionReview & { submitted_by:number; integration_key_id:string }) | undefined;
    if (!row || (!row.decision && row.expires_at <= new Date().toISOString())) return null;
    const { submitted_by, integration_key_id, ...publicReview } = row;
    if (row.decision) return publicReview;
    let result: Result;
    if (decision === "dismissed") result = { ...(answer ? { answer } : {}) };
    else if (row.payload.kind === "review_question" && postsBusinessDraft(row.payload)) {
      result = await postApprovedBusinessDraft(session,row.payload,id,submitted_by,integration_key_id);
    } else if (row.payload.kind === "review_question") {
      if (!answer) throw new ToolInputError("An answer is required for a review item.");
      if (row.payload.subject === "currency" && row.payload.sourceKey && answer !== "rial" && answer !== "toman") {
        throw new ToolInputError("برای ثبت ارز این منبع، rial یا toman را انتخاب کنید.");
      }
      result = { answer };
    } else {
      result = await perform(session,row.payload);
      if (row.preview.movements && JSON.stringify(row.preview.movements) !== JSON.stringify(result.movements)) {
        // PostgreSQL jsonb may reorder object keys. Compare the values that affect stock.
        const signature = (movements: unknown[]) => movements.map(value => {
          const m = value as Record<string, unknown>;
          return [m.facility_id,m.product_id,m.batch_id,m.kind,m.base_qty];
        });
        if (JSON.stringify(signature(row.preview.movements)) !== JSON.stringify(signature(result.movements ?? []))) {
          throw new ToolInputError("Stock changed since preview. Dismiss this proposal and submit a new one with updated stock evidence.");
        }
      }
    }
    return await db.prepare(`UPDATE integration_corrections SET decision=?,decided_by=?,decided_at=?,result=?::jsonb
      WHERE organization_id=? AND id=?::uuid RETURNING ${fields}`)
      .get(decision,session.user.id,new Date().toISOString(),JSON.stringify(result),session.organizationId,id) as CorrectionReview;
  });
}

export async function salesBatchStatus(org: number, batchId: string) {
  return await getDb().prepare(`SELECT id,created_at,expires_at,posted_at,preview,posted_outcomes
    FROM historical_sale_batch_approvals WHERE organization_id=? AND id=?::uuid`).get(org,batchId);
}

export async function confirmedSourceCurrency(org: number, sourceKey: string) {
  const evidence = await getDb().prepare(`SELECT id,decided_at,payload->>'source' AS source,result->>'answer' AS currency
    FROM integration_corrections WHERE organization_id=? AND decision='posted'
      AND payload->>'kind'='review_question' AND payload->>'subject'='currency' AND payload->>'sourceKey'=?
      AND result->>'answer' IN ('rial','toman') ORDER BY decided_at DESC,id LIMIT 1`).get(org,sourceKey);
  return { sourceKey, confirmed: evidence ?? null };
}
