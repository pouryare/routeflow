import { getDb } from "@/lib/db";
import { periodKeyOf } from "./ledgerCore";
import { withHistoricalEntry } from "./historicalEntry";
import { StockError, recordMovementsTxn } from "./stock";
import type { Session } from "@/lib/session";

export async function recordHistoricalOpeningStock(session: Session, input: {
  date: string; quantity: number; facilityId: number; productId: number; batchId: number | null; source: string;
}) {
  const org = session.organizationId;
  return withHistoricalEntry(session, input.date, async () => {
    const db = getDb();
    // Use the same lock as historical sales, which validate against this physical history.
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    if (await db.prepare("SELECT 1 FROM fiscal_periods WHERE organization_id=? AND period_key=? AND status='closed'")
      .get(org, periodKeyOf(input.date))) throw new StockError("دورهٔ مالی بسته است");
    if (!await db.prepare("SELECT id FROM facilities WHERE organization_id=? AND id=?").get(org, input.facilityId) ||
        !await db.prepare("SELECT id FROM products WHERE organization_id=? AND id=?").get(org, input.productId)) {
      throw new StockError("انبار یا کالا پیدا نشد");
    }
    if (input.batchId !== null && !await db.prepare(`SELECT id FROM batches WHERE id=? AND product_id=?
      AND organization_id=? AND (produced_at IS NULL OR left(produced_at,10)<=?)`)
      .get(input.batchId, input.productId, org, input.date)) throw new StockError("سری ساخت با کالا یا تاریخ سازگار نیست");
    if (await db.prepare(`SELECT id FROM stock_movements WHERE organization_id=? AND facility_id=? AND product_id=?
      AND batch_id IS NOT DISTINCT FROM ?::bigint AND (ref_type='historical_opening' OR left(occurred_at,10) <= ?) LIMIT 1`)
      .get(org, input.facilityId, input.productId, input.batchId, input.date)) {
      throw new StockError("برای این کالا و محل، سابقهٔ موجودی یا ماندهٔ آغازین ثبت شده است");
    }
    const [id] = await recordMovementsTxn(db, org, [{
      facility_id: input.facilityId, product_id: input.productId, batch_id: input.batchId,
      base_qty: input.quantity, kind: "ADJUSTMENT", ref_type: "historical_opening",
      occurred_at: `${input.date}T00:00:00.000Z`, created_by: session.user.id, notes: input.source,
    }]);
    return id;
  });
}
