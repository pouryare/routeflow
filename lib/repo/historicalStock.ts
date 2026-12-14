import { tehranTodayIso } from "@/lib/jalali";
import { getDb } from "@/lib/db";
import { checkHistoricalPeriod, withHistoricalEntry } from "./historicalEntry";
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
    await checkHistoricalPeriod(db, org, input.date);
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

export type HistoricalStockKind = "adjustment" | "count" | "sample" | "writeoff" | "transfer";

type StockMovementInput = {
  date: string; quantity: number; facilityId: number; productId: number; batchId: number | null;
  source: string; kind: HistoricalStockKind; destinationId: number | null;
};

export async function recordHistoricalStockMovement(session: Session, input: StockMovementInput) {
  return withHistoricalEntry(session,input.date,() => applyStockMovement(session,input,false));
}

export async function recordCurrentStockMovement(session: Session, input: Omit<StockMovementInput,"date">) {
  return getDb().tx(() => applyStockMovement(session,{ ...input,date:tehranTodayIso() },true));
}

async function applyStockMovement(session: Session, input: StockMovementInput, current: boolean) {
  const org = session.organizationId;
  const db = getDb();
  await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text,0))").get(`historical-sales:${org}`);
  await checkHistoricalPeriod(db, org, input.date);
  const site = async (id: number) => db.prepare("SELECT 1 FROM facilities WHERE organization_id=? AND id=?").get(org, id);
  if (!(await site(input.facilityId)) || (input.destinationId !== null && !(await site(input.destinationId))) ||
      !await db.prepare("SELECT 1 FROM products WHERE organization_id=? AND id=?").get(org, input.productId)) {
    throw new StockError("انبار یا کالا پیدا نشد");
  }
  if (input.batchId !== null && !await db.prepare(`SELECT 1 FROM batches WHERE organization_id=? AND product_id=? AND id=?
    AND (produced_at IS NULL OR left(produced_at,10)<=?)`).get(org,input.productId,input.batchId,input.date)) {
    throw new StockError("سری ساخت با کالا یا تاریخ سازگار نیست");
  }
  const totals = await db.prepare(`WITH daily AS (
    SELECT left(occurred_at,10) AS day,sum(base_qty) AS qty FROM stock_movements
    WHERE organization_id=? AND facility_id=? AND product_id=? AND batch_id IS NOT DISTINCT FROM ?::bigint GROUP BY 1
    UNION ALL SELECT ?,0
  ), grouped AS (SELECT day,sum(qty) AS qty FROM daily GROUP BY day),
    balances AS (SELECT day,sum(qty) OVER (ORDER BY day) AS units FROM grouped)
    SELECT max(units) FILTER (WHERE day=?) AS current,min(units) FILTER (WHERE day>=?) AS lowest FROM balances`)
    .get(org,input.facilityId,input.productId,input.batchId,input.date,input.date,input.date) as { current: number; lowest: number };
  const quantity = input.kind === "count" ? input.quantity - Number(totals.current) :
    input.kind === "adjustment" ? input.quantity : -input.quantity;
  if (Number(totals.lowest) + quantity < -0.000001) throw new StockError("این ثبت باعث موجودی تاریخی منفی می‌شود");
  if (Math.abs(quantity) < 0.000001) throw new StockError("تغییری در موجودی ثبت نمی‌شود");
  const kinds = { adjustment: "ADJUSTMENT", count: "COUNT", sample: "SAMPLE_OUT", writeoff: "WRITE_OFF", transfer: "TRANSFER_OUT" } as const;
  const movement = {
    facility_id: input.facilityId, product_id: input.productId, batch_id: input.batchId,
    base_qty: quantity, kind: kinds[input.kind], ref_type: current ? "stock_api" : "historical_stock",
    occurred_at: current ? new Date().toISOString() : `${input.date}T23:59:59.000+03:30`, created_by: session.user.id, notes: input.source,
  };
  const ids = await recordMovementsTxn(db, org, input.destinationId === null ? [movement] : [movement, {
    ...movement, facility_id: input.destinationId, kind: "TRANSFER_IN", base_qty: -quantity,
  }]);
  return ids;
}
