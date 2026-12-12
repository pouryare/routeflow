import { getDb } from "@/lib/db";
import type { Session } from "@/lib/session";
import { canReachGroup } from "@/lib/session";
import { withHistoricalEntry } from "./historicalEntry";
import { postJournal, periodKeyOf } from "./ledgerCore";
import { appendOrderEvent } from "./orders";
import { recordMovementsTxn, StockError } from "./stock";

export async function recordHistoricalReturn(session: Session, orderId: number, date: string, source: string) {
  return withHistoricalEntry(session, date, async () => {
    const db = getDb();
    const org = session.organizationId;
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    const order = await db.prepare(`SELECT status,group_id,delivered_at FROM orders WHERE id=? AND organization_id=?
      AND historical_invoice_reference IS NOT NULL FOR UPDATE`).get(orderId, org) as {
        status: string; group_id: number | null; delivered_at: string;
      } | undefined;
    if (!order || !(await canReachGroup(session, order.group_id)) ||
        !["DELIVERED", "PARTIALLY_DELIVERED"].includes(order.status) || date < order.delivered_at.slice(0, 10)) {
      throw new StockError("سفارش یا تاریخ برگشت معتبر نیست");
    }

    if (await db.prepare("SELECT 1 FROM fiscal_periods WHERE organization_id=? AND period_key=? AND status='closed'")
      .get(org, periodKeyOf(date))) throw new StockError("دورهٔ مالی بسته است");
    const delivery = await db.prepare(`SELECT id,historical_journal_id FROM deliveries
      WHERE order_id=? AND organization_id=? AND route_stop_id IS NULL AND status IN ('DELIVERED','PARTIAL')`)
      .get(orderId, org) as { id: number; historical_journal_id: number | null } | undefined;
    if (!delivery) throw new StockError("تحویل تاریخی پیدا نشد");
    const movements = await db.prepare(`SELECT facility_id,product_id,batch_id,base_qty FROM stock_movements
      WHERE organization_id=? AND ref_type='historical_delivery' AND ref_id=? AND kind='DELIVERY_OUT'`)
      .all(org, delivery.id) as { facility_id: number; product_id: number; batch_id: number | null; base_qty: number }[];
    if (!movements.length) throw new StockError("خروج کالای تحویل پیدا نشد");
    const at = `${date}T23:59:59.000+03:30`;
    if (delivery.historical_journal_id !== null) {
      const legs = await db.prepare(`SELECT account_id,side,amount_toman,customer_id,supplier_id,party_id,group_id
        FROM ledger_entries WHERE organization_id=? AND journal_id=?`).all(org, delivery.historical_journal_id) as {
          account_id: number; side: "D" | "C"; amount_toman: number; customer_id: number | null;
          supplier_id: number | null; party_id: number | null; group_id: number | null;
        }[];
      await postJournal(db, {
        organizationId: org, postedAt: at, sourceType: "REVERSAL", reversesJournalId: delivery.historical_journal_id,
        createdBy: session.user.id, memo: `برگشت تاریخی: ${source}`,
        legs: legs.map(leg => ({
          accountId: leg.account_id, side: leg.side === "D" ? "C" : "D", amountToman: leg.amount_toman,
          customerId: leg.customer_id, supplierId: leg.supplier_id, partyId: leg.party_id, groupId: leg.group_id,
        })),
      });
    }
    await recordMovementsTxn(db, org, movements.map(movement => ({
      ...movement, base_qty: -movement.base_qty, kind: "RETURN_IN", ref_type: "historical_return",
      ref_id: delivery.id, occurred_at: at, created_by: session.user.id, notes: source,
    })));
    // Applied money becomes customer credit. A cash refund is a separate evidenced transaction.
    await db.prepare("UPDATE payment_allocations SET order_id=NULL WHERE order_id=?").run(orderId);
    await db.prepare(`UPDATE orders SET status='RETURNED',total_toman=0,paid_toman=0,payment_status='unpaid',updated_at=?
      WHERE id=? AND organization_id=?`).run(new Date().toISOString(), orderId, org);
    await db.prepare("UPDATE deliveries SET status='RETURNED' WHERE id=? AND organization_id=?").run(delivery.id, org);
    await db.prepare("UPDATE delivery_lines SET qty_returned=qty_delivered WHERE delivery_id=?").run(delivery.id);
    await appendOrderEvent(db, {
      organization_id: org, order_id: orderId, from_status: order.status, to_status: "RETURNED",
      action: "historical_return", actor_user_id: session.user.id, impersonated_by: session.actorId,
      note: `${date} · ${source}`,
    });
    return delivery.id;
  });
}
