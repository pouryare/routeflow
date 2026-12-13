import { randomUUID } from "node:crypto";
import { getDb } from "@/lib/db";
import type { HistoricalSale } from "@/lib/historicalSale";
import type { Session } from "@/lib/session";
import { historicalSaleOptions, HistoricalSaleError, processHistoricalSalesBatch } from "./historicalSales";

type Outcomes = Awaited<ReturnType<typeof processHistoricalSalesBatch>>["outcomes"];
export type SaleBatchReview = {
  id: string;
  sales: HistoricalSale[];
  preview: Outcomes;
  created_at: string;
  expires_at: string;
  submitted_by_name: string;
  integration_name: string;
};

export async function previewSaleBatchForApproval(session: Session, keyId: string, sales: HistoricalSale[]) {
  const db = getDb();
  const ordered = [...sales].sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
  return db.tx(async () => {
    const result = await processHistoricalSalesBatch(session, ordered, true);
    const batchId = randomUUID();
    const createdAt = new Date().toISOString();
    const expiresAt = new Date(Date.now() + 7 * 86_400_000).toISOString();
    await db.prepare(`INSERT INTO historical_sale_batch_approvals
      (id,organization_id,submitted_by,integration_key_id,sales,preview,created_at,expires_at)
      VALUES (?::uuid,?,?,?::uuid,?::jsonb,?::jsonb,?,?)`)
      .run(batchId, session.organizationId, session.user.id, keyId,
        JSON.stringify(ordered), JSON.stringify(result.outcomes), createdAt, expiresAt);
    return { batchId, expiresAt, ...result };
  });
}

export async function pendingSaleBatchApprovals(org: number) {
  return await getDb().prepare(`SELECT a.id,a.sales,a.preview,a.created_at,a.expires_at,
    u.display_name AS submitted_by_name,k.name AS integration_name
    FROM historical_sale_batch_approvals a
    JOIN users u ON u.id=a.submitted_by
    JOIN integration_keys k ON k.id=a.integration_key_id AND k.organization_id=a.organization_id
    WHERE a.organization_id=? AND a.posted_at IS NULL AND a.expires_at>?
    ORDER BY a.created_at DESC,a.id LIMIT 20`).all(org, new Date().toISOString()) as unknown as SaleBatchReview[];
}

export async function saleBatchApprovalOptions(org: number, batches: SaleBatchReview[]) {
  const ids = [...new Set(batches.flatMap(batch => batch.sales.map(sale => sale.customerId)))];
  if (!ids.length) return { customers: [], names: null };
  const [rows, names] = await Promise.all([
    getDb().prepare(`SELECT id,business_name AS label FROM customers
      WHERE organization_id=? AND id IN (SELECT jsonb_array_elements_text(?::jsonb)::bigint)`)
      .all(org, JSON.stringify(ids)) as unknown as Promise<{ id: number; label: string }[]>,
    historicalSaleOptions(org),
  ]);
  return { customers: rows.map(row => ({ id: String(row.id), label: row.label })), names };
}

/** The row lock and all resulting sale writes commit together. A retry returns the saved IDs. */
export async function approveAndPostSaleBatch(session: Session, batchId: string) {
  const db = getDb();
  return db.tx(async () => {
    const row = await db.prepare(`SELECT sales,expires_at,posted_outcomes FROM historical_sale_batch_approvals
      WHERE organization_id=? AND id=?::uuid FOR UPDATE`).get(session.organizationId, batchId) as
      { sales: HistoricalSale[]; expires_at: string; posted_outcomes: Outcomes | null } | undefined;
    if (!row) return null;
    if (row.posted_outcomes) return { batchId, outcomes: row.posted_outcomes, replayed: true };
    if (row.expires_at <= new Date().toISOString()) throw new HistoricalSaleError("پیش‌نمایش منقضی شده است؛ دوباره پیش‌نمایش بگیرید");

    // Posting uses only the saved payload. The historical writer rechecks permissions,
    // stock, references and accounting periods for every sale in this transaction.
    const result = await processHistoricalSalesBatch(session, row.sales, false);
    await db.prepare(`UPDATE historical_sale_batch_approvals
      SET approved_by=?,posted_at=?,posted_outcomes=?::jsonb WHERE organization_id=? AND id=?::uuid`)
      .run(session.user.id, new Date().toISOString(), JSON.stringify(result.outcomes), session.organizationId, batchId);
    return { batchId, ...result, replayed: false };
  });
}
