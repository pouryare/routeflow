import { getDb } from "@/lib/db";
import type { Db } from "@/lib/database/client";
import { canReachGroup, type Session } from "@/lib/session";
import { checkHistoricalPeriod, withHistoricalEntry } from "./historicalEntry";
import { postJournal, type LedgerLeg } from "./ledgerCore";
import { appendOrderEvent } from "./orders";
import { recordMovementsTxn, StockError } from "./stock";
import { recomputeOrderPaymentTxn } from "./payments";
import { refreshOrderFigures } from "./orderFigures";
import { roundToman } from "@/lib/money";

export interface ReturnSelection {
  lines: { lineId: number; packs: number }[];
  creditToman: number;
  taxToman: number;
}

interface DeliveredLine {
  line_id: number;
  product_id: number;
  packaging_id: number;
  historical_batch_id: number | null;
  facility_id: number;
  qty_per_pack: number;
  kg_per_base_unit: number;
  unit_price_toman: number;
  unit_cost_toman: number;
  qty_delivered: number;
  qty_returned: number;
}

const EPSILON = 0.000001;

export async function recordHistoricalReturn(session: Session, orderId: number, date: string, source: string, selection?: ReturnSelection) {
  return withHistoricalEntry(session, date, async () => {
    const db = getDb();
    const org = session.organizationId;
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    const order = await db.prepare(`SELECT status,group_id,delivered_at,customer_id,discount_toman,total_toman,historical_tax_toman
      FROM orders WHERE id=? AND organization_id=? AND historical_invoice_reference IS NOT NULL FOR UPDATE`)
      .get(orderId, org) as {
        status: string; group_id: number | null; delivered_at: string; customer_id: number;
        discount_toman: number; total_toman: number; historical_tax_toman: number | null;
      } | undefined;
    if (!order || !(await canReachGroup(session, order.group_id)) ||
        !["DELIVERED", "PARTIALLY_DELIVERED"].includes(order.status) || date < order.delivered_at.slice(0, 10)) {
      throw new StockError("سفارش یا تاریخ برگشت معتبر نیست");
    }

    await checkHistoricalPeriod(db, org, date);
    const delivery = await db.prepare(`SELECT id,historical_journal_id FROM deliveries
      WHERE order_id=? AND organization_id=? AND route_stop_id IS NULL AND status IN ('DELIVERED','PARTIAL')`)
      .get(orderId, org) as { id: number; historical_journal_id: number | null } | undefined;
    if (!delivery) throw new StockError("تحویل تاریخی پیدا نشد");
    if (await db.prepare("SELECT 1 FROM historical_returns WHERE organization_id=? AND order_id=? AND (source=? OR returned_on>?)")
      .get(org, orderId, source, date)) throw new StockError("سند برگشت تکراری است یا برگشت جدیدتری برای سفارش ثبت شده است");

    const lines = await db.prepare(`SELECT l.id AS line_id,l.product_id,l.packaging_id,l.historical_batch_id,l.qty_per_pack,
      l.kg_per_base_unit,l.unit_price_toman,l.unit_cost_toman,dl.qty_delivered,dl.qty_returned,
      (SELECT m.facility_id FROM stock_movements m WHERE m.organization_id=? AND m.ref_type='historical_delivery'
        AND m.ref_id=dl.delivery_id AND m.product_id=l.product_id AND m.batch_id IS NOT DISTINCT FROM l.historical_batch_id
        ORDER BY m.id LIMIT 1) AS facility_id
      FROM delivery_lines dl JOIN order_lines l ON l.id=dl.order_line_id
      WHERE dl.delivery_id=? AND dl.qty_delivered>dl.qty_returned ORDER BY l.id`)
      .all(org, delivery.id) as unknown as DeliveredLine[];
    const byId = new Map(lines.map(line => [Number(line.line_id), line]));
    if (!lines.length) throw new StockError("خروج کالای تحویل پیدا نشد");
    const selected = selection?.lines ?? lines.map(line => ({
      lineId: Number(line.line_id), packs: (line.qty_delivered - line.qty_returned) / line.qty_per_pack,
    }));
    const returns = selected.map(item => {
      const line = byId.get(item.lineId);
      const qty = line ? item.packs * line.qty_per_pack : 0;
      if (!line || !line.facility_id || !Number.isFinite(qty) || qty <= 0 ||
          qty > line.qty_delivered - line.qty_returned + EPSILON) throw new StockError("تعداد برگشتی از مقدار تحویل‌شده بیشتر است");
      return { line, qty: Math.min(qty, line.qty_delivered - line.qty_returned) };
    });
    const full = returns.length === lines.length &&
      returns.every(({ line, qty }) => line.qty_delivered - line.qty_returned - qty <= EPSILON);
    const prior = await db.prepare("SELECT COALESCE(sum(tax_toman),0) AS tax FROM historical_returns WHERE organization_id=? AND order_id=?")
      .get(org, orderId) as { tax: number };
    const remainingTax = (order.historical_tax_toman ?? 0) - Number(prior.tax);
    const credit = selection?.creditToman ?? order.total_toman;
    const tax = selection?.taxToman ?? remainingTax;
    const gross = returns.reduce((sum, { line, qty }) => sum + roundedReturn(line, qty, line.unit_price_toman), 0);
    const discountRemoved = gross - credit;
    if (credit > order.total_toman || tax > remainingTax || tax > credit ||
        credit - tax > order.total_toman - remainingTax || discountRemoved < 0 || discountRemoved > order.discount_toman ||
        (full && (credit !== order.total_toman || tax !== remainingTax))) {
      throw new StockError("مبلغ برگشت، مالیات یا تخفیف با ماندهٔ فاکتور سازگار نیست");
    }

    const now = new Date().toISOString();
    const at = `${date}T23:59:59.000+03:30`;
    const saved = await db.prepare(`INSERT INTO historical_returns
      (organization_id,order_id,delivery_id,returned_on,source,credit_toman,tax_toman,created_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?) RETURNING id`)
      .get(org, orderId, delivery.id, date, source, credit, tax, session.user.id, now) as { id: number };
    await postReturnJournal(db, org, session.user.id, order.customer_id, order.group_id, delivery.historical_journal_id,
      saved.id, at, source, credit, tax, returns.reduce((sum, { line, qty }) => sum + roundedReturn(line, qty, line.unit_cost_toman), 0));

    await recordMovementsTxn(db, org, returns.map(({ line, qty }) => ({
      facility_id: line.facility_id, product_id: line.product_id, batch_id: line.historical_batch_id,
      base_qty: qty, kind: "RETURN_IN", ref_type: "historical_return", ref_id: saved.id,
      occurred_at: at, created_by: session.user.id, notes: source,
    })));
    for (const { line, qty } of returns) {
      await db.prepare("UPDATE delivery_lines SET qty_returned=qty_returned+? WHERE delivery_id=? AND order_line_id=?")
        .run(qty, delivery.id, line.line_id);
      // Store the remaining fulfilled quantity on the sale snapshot so existing analytics and
      // commission use the net outcome. Delivery lines retain original and returned quantities.
      const remaining = Math.max(0, line.qty_delivered - line.qty_returned - qty);
      await db.prepare("UPDATE order_lines SET packs_delivered=? WHERE id=?")
        .run(remaining / line.qty_per_pack, line.line_id);
    }
    await db.prepare("UPDATE orders SET discount_toman=?,status=?,updated_at=? WHERE id=? AND organization_id=?")
      .run(order.discount_toman - discountRemoved, full ? "RETURNED" : order.status, now, orderId, org);
    if (full) await db.prepare("UPDATE deliveries SET status='RETURNED' WHERE id=? AND organization_id=?").run(delivery.id, org);
    await refreshOrderFigures(db, orderId);
    await releaseExcess(db, org, orderId, order.total_toman - credit, now);
    await recomputeOrderPaymentTxn(db, org, orderId);
    await appendOrderEvent(db, {
      organization_id: org, order_id: orderId, from_status: order.status, to_status: full ? "RETURNED" : order.status,
      action: "historical_return", actor_user_id: session.user.id, impersonated_by: session.actorId,
      note: `${date} · ${source}`,
    });
    return delivery.id;
  });
}

function roundedReturn(line: DeliveredLine, qty: number, price: number) {
  return roundToman((line.qty_delivered - line.qty_returned) / line.qty_per_pack * price) -
    roundToman((line.qty_delivered - line.qty_returned - qty) / line.qty_per_pack * price);
}

async function postReturnJournal(db: Db, org: number, actor: number, customer: number, group: number | null,
  original: number | null, returnId: number, at: string, source: string, credit: number, tax: number, cost: number) {
  if (original === null) return;
  const originalCost = await db.prepare(`SELECT 1 FROM ledger_entries e JOIN accounts a ON a.id=e.account_id
    WHERE e.organization_id=? AND e.journal_id=? AND a.code='5101'`).get(org, original);
  const values = [
    { code: "4101", side: "D", amount: credit - tax, customerId: null },
    { code: "2104", side: "D", amount: tax, customerId: null },
    { code: "1201", side: "C", amount: credit, customerId: customer },
    { code: "1203", side: "D", amount: originalCost ? cost : 0, customerId: null },
    { code: "5101", side: "C", amount: originalCost ? cost : 0, customerId: null },
  ] as const;
  const legs: LedgerLeg[] = [];
  for (const entry of values) {
    if (!entry.amount) continue;
    const account = await db.prepare("SELECT id FROM accounts WHERE code=?").get(entry.code) as { id: number } | undefined;
    if (!account) throw new StockError("حساب برگشت پیدا نشد");
    legs.push({ accountId: account.id, side: entry.side, amountToman: entry.amount, customerId: entry.customerId, groupId: group });
  }
  if (legs.length) await postJournal(db, {
    organizationId: org, postedAt: at, sourceType: "REVERSAL", sourceId: returnId, reversesJournalId: original,
    createdBy: actor, memo: `برگشت تاریخی: ${source}`, legs,
  });
}

async function releaseExcess(db: Db, org: number, orderId: number, total: number, now: string) {
  const allocations = await db.prepare(`SELECT a.id,a.payment_id,a.amount_toman FROM payment_allocations a
    JOIN payments p ON p.id=a.payment_id WHERE a.order_id=? AND p.organization_id=? AND p.voided_at IS NULL
    ORDER BY p.received_at DESC,a.id DESC`).all(orderId, org) as { id: number; payment_id: number; amount_toman: number }[];
  let excess = allocations.reduce((sum, item) => sum + Number(item.amount_toman), 0) - total;
  for (const allocation of allocations) {
    if (excess <= 0) break;
    const released = Math.min(excess, Number(allocation.amount_toman));
    if (released === Number(allocation.amount_toman)) {
      await db.prepare("UPDATE payment_allocations SET order_id=NULL WHERE id=?").run(allocation.id);
    } else {
      await db.prepare("UPDATE payment_allocations SET amount_toman=amount_toman-? WHERE id=?").run(released, allocation.id);
      await db.prepare("INSERT INTO payment_allocations (payment_id,order_id,amount_toman,created_at) VALUES (?,NULL,?,?)")
        .run(allocation.payment_id, released, now);
    }
    excess -= released;
  }
}
