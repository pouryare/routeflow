import { nextOrderNo } from "@/lib/orders";
import { getDb } from "@/lib/db";
import type { Db } from "@/lib/database/client";
import type { HistoricalSale } from "@/lib/historicalSale";
import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { canReachGroup, type Session } from "@/lib/session";
import { LedgerError, periodKeyOf } from "./ledgerCore";
import { postDeliveryRecognition } from "./ledgerPostings";
import { orderFiguresOf, refreshOrderFigures } from "./orderFigures";
import { appendOrderEvent } from "./orders";
import { recordPaymentTxn } from "./payments";
import { historicalEntryPolicy } from "./historicalEntry";
import { recordMovementsTxn } from "./stock";

export class HistoricalSaleError extends Error {}

function quantities(sale: HistoricalSale) {
  const items = new Map<string, { productId: number; batchId: number | null; qty: number }>();
  for (const line of sale.lines) {
    const qty = (line.deliveredPacks ?? line.packs) * line.unitsPerPack;
    if (!qty) continue;
    const batchId = line.batchId ?? null;
    const key = `${line.productId}:${batchId ?? ""}`;
    const item = items.get(key);
    if (item) item.qty += qty;
    else items.set(key, { productId: line.productId, batchId, qty });
  }
  return [...items.values()];
}

async function checkStock(db: Db, org: number, sale: HistoricalSale) {
  for (const { productId, batchId, qty } of quantities(sale)) {
    const row = await db.prepare(`WITH daily AS (
        SELECT left(occurred_at,10) AS day, sum(base_qty) AS units
        FROM stock_movements WHERE organization_id=? AND facility_id=? AND product_id=? AND batch_id IS NOT DISTINCT FROM ?::bigint
        GROUP BY 1
        UNION ALL SELECT ?, 0
      ), grouped AS (SELECT day, sum(units) AS units FROM daily GROUP BY day),
      balances AS (SELECT day, sum(units) OVER (ORDER BY day) AS balance FROM grouped)
      SELECT min(balance) AS lowest FROM balances WHERE day >= ?`)
      .get(org, sale.facilityId, productId, batchId, sale.deliveryDate, sale.deliveryDate) as { lowest: number };
    if (Number(row.lowest) + 0.000001 < qty) {
      throw new HistoricalSaleError(`موجودی تاریخی برای کالا ${productId} کافی نیست؛ اول رسید یا موجودی آغازین را ثبت کنید`);
    }
  }
}

async function checkReferences(db: Db, session: Session, sale: HistoricalSale) {
  const org = session.organizationId;
  const customer = await db.prepare("SELECT group_id FROM customers WHERE organization_id=? AND id=?")
    .get(org, sale.customerId) as { group_id: number | null } | undefined;
  if (!customer || !(await canReachGroup(session, customer.group_id))) throw new HistoricalSaleError("مشتری پیدا نشد");
  if (!await db.prepare("SELECT id FROM facilities WHERE organization_id=? AND id=?").get(org, sale.facilityId)) {
    throw new HistoricalSaleError("انبار پیدا نشد");
  }
  for (const userId of [sale.salespersonId, sale.driverId]) {
    if (userId !== null && !await db.prepare("SELECT id FROM users WHERE organization_id=? AND id=?").get(org, userId)) {
      throw new HistoricalSaleError("همکار پیدا نشد");
    }
  }
  for (const line of sale.lines) {
    if (!await db.prepare(`SELECT pk.id FROM packagings pk JOIN products p ON p.id=pk.product_id
      WHERE pk.id=? AND p.id=? AND p.organization_id=?`).get(line.packagingId, line.productId, org)) {
      throw new HistoricalSaleError("بسته‌بندی کالا پیدا نشد");
    }
    if (line.batchId != null && !await db.prepare(`SELECT id FROM batches WHERE id=? AND product_id=? AND organization_id=?
      AND (produced_at IS NULL OR left(produced_at,10)<=?)`).get(line.batchId, line.productId, org, sale.deliveryDate)) {
      throw new HistoricalSaleError("سری ساخت با کالا یا تاریخ تحویل سازگار نیست");
    }
  }
  if (await db.prepare("SELECT id FROM orders WHERE organization_id=? AND customer_id=? AND historical_invoice_reference=?")
    .get(org, sale.customerId, sale.invoiceReference)) throw new HistoricalSaleError("این فاکتور قبلاً ثبت شده است");
  if (sale.payment && await db.prepare(`SELECT id FROM payments WHERE organization_id=? AND customer_id=?
      AND reference=? AND method=? AND left(received_at,10)=? AND amount_toman=? AND voided_at IS NULL`)
    .get(org, sale.customerId, sale.payment.reference, sale.payment.method, sale.payment.date, sale.payment.amountToman)) {
    throw new HistoricalSaleError("این رسید قبلاً ثبت شده است");
  }
  return customer;
}

export async function processHistoricalSale(session: Session, sale: HistoricalSale, preview: boolean) {
  const db = getDb();
  const org = session.organizationId;
  return db.tx(async () => {
    const policy = await historicalEntryPolicy(org, db, !preview);
    // Serialize historical sales per company. Preview always repeats its checks at posting.
    if (!preview) await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    const dates = [sale.orderDate, sale.deliveryDate, ...(sale.payment ? [sale.payment.date] : [])];
    if (!dates.every(date => allowsHistoricalEntry(policy, session.role, date))) {
      throw new HistoricalSaleError("ثبت تاریخی در این تاریخ مجاز نیست");
    }
    const customer = await checkReferences(db, session, sale);
    for (const date of dates.slice(1)) {
      if (await db.prepare("SELECT 1 FROM fiscal_periods WHERE organization_id=? AND period_key=? AND status='closed'")
        .get(org, periodKeyOf(date))) throw new LedgerError("دورهٔ مالی بسته است");
    }
    const snapshots = sale.lines.map(line => ({
      packs_ordered: line.packs, packs_delivered: line.deliveredPacks ?? line.packs, unit_price_toman: line.priceToman,
      unit_cost_toman: line.costToman ?? 0, qty_per_pack: line.unitsPerPack, kg_per_base_unit: line.kgPerUnit,
    }));
    const gross = orderFiguresOf(snapshots).total_toman;
    const totals = orderFiguresOf(snapshots, sale.discountToman);
    const taxToman = sale.taxToman ?? 0;
    if (!Number.isSafeInteger(gross) || !Number.isSafeInteger(totals.cost_toman) || sale.discountToman > gross || (taxToman > 0 && taxToman >= totals.total_toman) ||
        (sale.payment && sale.payment.amountToman > totals.total_toman)) {
      throw new HistoricalSaleError("مبلغ دریافت یا تخفیف با جمع فاکتور سازگار نیست");
    }
    await checkStock(db, org, sale);
    const result = {
      revenueToman: totals.total_toman - taxToman,
      invoiceToman: totals.total_toman,
      taxToman,
      costToman: sale.lines.every(line => (line.deliveredPacks ?? line.packs) === 0 || line.costToman !== null) ? totals.cost_toman : null,
      outstandingToman: totals.total_toman - (sale.payment?.amountToman ?? 0),
      kg: totals.kg_total,
    };
    if (preview) return result;
    const ids = await postSale(db, session, sale, customer.group_id, result.invoiceToman, result.costToman);
    return { ...result, ...ids };
  });
}

async function postSale(db: Db, session: Session, sale: HistoricalSale, groupId: number | null, revenueToman: number, costToman: number | null) {
  const org = session.organizationId;
  const actor = session.user.id;
  const now = new Date().toISOString();
  const partial = sale.lines.some(line => (line.deliveredPacks ?? line.packs) < line.packs);
  const orderStatus = partial ? "PARTIALLY_DELIVERED" : "DELIVERED";
  const deliveredAt = `${sale.deliveryDate}T23:59:59.000+03:30`;
  const order = await db.prepare(`INSERT INTO orders
    (order_no,customer_id,group_id,salesperson_user_id,status,order_date,delivered_at,notes,
     created_by,created_at,updated_at,organization_id,discount_toman,historical_invoice_reference,historical_tax_toman)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) RETURNING id`)
    .get(await nextOrderNo(db, sale.orderDate, org), sale.customerId, groupId, sale.salespersonId, orderStatus, sale.orderDate, deliveredAt, sale.source,
      actor, now, now, org, sale.discountToman, sale.invoiceReference, sale.taxToman ?? null) as { id: number };
  const delivery = await db.prepare(`INSERT INTO deliveries
    (organization_id,order_id,status,actual_arrival,completed_at,created_at,notes,historical_driver_user_id)
    VALUES (?,?,?,?,?,?,?,?) RETURNING id`)
    .get(org, order.id, partial ? "PARTIAL" : "DELIVERED", deliveredAt, deliveredAt, now, sale.source, sale.driverId) as { id: number };
  for (const line of sale.lines) {
    const deliveredPacks = line.deliveredPacks ?? line.packs;
    const inserted = await db.prepare(`INSERT INTO order_lines
      (order_id,product_id,packaging_id,packs_ordered,packs_delivered,unit_price_toman,
       unit_cost_toman,qty_per_pack,kg_per_base_unit,created_at,historical_batch_id)
      VALUES (?,?,?,?,?,?,?,?,?,?,?) RETURNING id`)
      .get(order.id,line.productId,line.packagingId,line.packs,deliveredPacks,line.priceToman,
        line.costToman ?? 0,line.unitsPerPack,line.kgPerUnit,now,line.batchId ?? null) as { id: number };
    await db.prepare("INSERT INTO delivery_lines (delivery_id,order_line_id,qty_planned,qty_delivered) VALUES (?,?,?,?)")
      .run(delivery.id, inserted.id, line.packs * line.unitsPerPack, deliveredPacks * line.unitsPerPack);
  }
  await refreshOrderFigures(db, order.id);
  await recordMovementsTxn(db, org, quantities(sale).map(({ productId, batchId, qty }) => ({
    facility_id: sale.facilityId, product_id: productId, batch_id: batchId, base_qty: -qty, kind: "DELIVERY_OUT",
    ref_type: "historical_delivery", ref_id: delivery.id, occurred_at: deliveredAt, created_by: actor, notes: sale.source,
  })));
  // Live SALE journals use a positive delivery stop ID. A standalone historical delivery
  // uses a negative delivery ID to reserve a separate range in the same journal type.
  const journalId = await postDeliveryRecognition(db, {
    organizationId: org, deliveryStopId: -Number(delivery.id), customerId: sale.customerId,
    deliveredAt, deliveredBy: actor, revenueToman, taxToman: sale.taxToman, costToman,
  });
  await db.prepare("UPDATE deliveries SET historical_journal_id=? WHERE organization_id=? AND id=?").run(journalId, org, delivery.id);
  await appendOrderEvent(db, {
    organization_id: org, order_id: order.id, from_status: null, to_status: orderStatus,
    action: "historical_delivery", actor_user_id: actor, impersonated_by: session.actorId,
    note: `${sale.deliveryDate} · ${sale.invoiceReference} · ${sale.source}`,
  });
  const paymentId = sale.payment ? await recordPaymentTxn(db, org, {
    customer_id: sale.customerId, amount_toman: sale.payment.amountToman, method: sale.payment.method,
    received_at: `${sale.payment.date}T23:59:59.000+03:30`, received_by: actor, reference: sale.payment.reference,
    note: sale.source, allocations: [{ order_id: order.id, amount_toman: sale.payment.amountToman }],
  }, { historical: true }) : null;
  return { orderId: order.id, deliveryId: delivery.id, paymentId };
}

export async function historicalSaleOptions(org: number) {
  const db = getDb();
  const [staff, facilities, packagings, batches] = await Promise.all([
    db.prepare("SELECT id, display_name AS label FROM users WHERE organization_id=? ORDER BY display_name").all(org),
    db.prepare("SELECT id, name AS label FROM facilities WHERE organization_id=? ORDER BY name").all(org),
    db.prepare(`SELECT pk.id, p.id AS product_id, p.name || ' · ' || pk.name AS label
      FROM packagings pk JOIN products p ON p.id=pk.product_id WHERE p.organization_id=? ORDER BY p.name,pk.name`).all(org),
    db.prepare("SELECT id, product_id, batch_code AS label FROM batches WHERE organization_id=? ORDER BY batch_code").all(org),
  ]);
  const options = (rows: unknown) => (rows as { id: number; label: string }[]).map(row => ({ id: String(row.id), label: row.label }));
  return {
    staff: options(staff), facilities: options(facilities),
    batches: (batches as { id: number; product_id: number; label: string }[]).map(row =>
      ({ id: String(row.id), label: row.label, productId: Number(row.product_id) })),
    packagings: (packagings as { id: number; product_id: number; label: string }[]).map(row =>
      ({ id: String(row.id), label: row.label, productId: Number(row.product_id) })),
  };
}

/** A batch accepts manual drafts in any order. Preview accounts for cumulative stock across
 * all drafts. Posting rechecks each sale within one transaction and rolls back on refusal. */
export async function processHistoricalSalesBatch(session: Session, sales: HistoricalSale[], preview: boolean) {
  const db = getDb();
  const ordered = [...sales].sort((a, b) => a.deliveryDate.localeCompare(b.deliveryDate));
  const invoices = new Set<string>();
  const receipts = new Set<string>();
  for (const sale of ordered) {
    const invoice = JSON.stringify([sale.customerId, sale.invoiceReference]);
    if (invoices.has(invoice)) throw new HistoricalSaleError("شمارهٔ فاکتور در این دسته تکراری است");
    invoices.add(invoice);
    if (sale.payment) {
      const receipt = JSON.stringify([sale.customerId, sale.payment.date, sale.payment.reference, sale.payment.method, sale.payment.amountToman]);
      if (receipts.has(receipt)) throw new HistoricalSaleError("رسید در این دسته تکراری است");
      receipts.add(receipt);
    }
  }
  return db.tx(async () => {
    const outcomes: (Awaited<ReturnType<typeof processHistoricalSale>> & { invoiceReference: string })[] = [];
    for (const sale of ordered) {
      outcomes.push({ invoiceReference: sale.invoiceReference, ...await processHistoricalSale(session, sale, preview) });
    }
    if (preview) await checkCumulativeStock(db, session.organizationId, ordered);
    return { outcomes };
  });
}

async function checkCumulativeStock(db: Db, org: number, sales: HistoricalSale[]) {
  const items = sales.flatMap(sale => quantities(sale).map(item => ({
    facility: sale.facilityId, product: item.productId, batch: item.batchId, day: sale.deliveryDate, units: -item.qty,
  })));
  const collision = await db.prepare(`WITH incoming AS (
        SELECT * FROM jsonb_to_recordset(?::jsonb) AS x(facility bigint, product bigint, batch bigint, day text, units double precision)
      ), starts AS (
        SELECT facility,product,batch,min(day) AS start FROM incoming GROUP BY 1,2,3
      ), combined AS (
        SELECT facility,product,batch,day,units FROM incoming
        UNION ALL
        SELECT m.facility_id,m.product_id,m.batch_id,left(m.occurred_at,10),m.base_qty
        FROM stock_movements m JOIN starts s ON (s.facility,s.product)=(m.facility_id,m.product_id)
          AND s.batch IS NOT DISTINCT FROM m.batch_id
        WHERE m.organization_id=?
      ), daily AS (
        SELECT facility,product,batch,day,sum(units) AS units FROM combined GROUP BY 1,2,3,4
      ), balances AS (
        SELECT *,sum(units) OVER (PARTITION BY facility,product,batch ORDER BY day) AS balance FROM daily
      )
      SELECT b.product FROM balances b JOIN starts s ON (s.facility,s.product)=(b.facility,b.product)
        AND s.batch IS NOT DISTINCT FROM b.batch
      WHERE b.day>=s.start AND b.balance < -0.000001 LIMIT 1`)
    .get(JSON.stringify(items), org) as { product: number } | undefined;
  if (collision) throw new HistoricalSaleError(`موجودی کالا ${collision.product} برای مجموع فروش‌های این دسته کافی نیست`);
}
