import { getDb } from "@/lib/db";
import { canReachGroup, type Session } from "@/lib/session";
import { withHistoricalEntry } from "./historicalEntry";
import { postJournal } from "./ledgerCore";
import { PaymentError } from "./payments";

export async function recordHistoricalRefund(session: Session, input: {
  orderId: number; paymentId: number; amount: number; date: string; source: string;
}) {
  return withHistoricalEntry(session, input.date, async () => {
    const db = getDb();
    const org = session.organizationId;
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    const order = await db.prepare(`SELECT customer_id,group_id FROM orders WHERE organization_id=? AND id=?
      AND historical_invoice_reference IS NOT NULL`).get(org, input.orderId) as {
        customer_id: number; group_id: number | null;
      } | undefined;
    if (!order || !(await canReachGroup(session, order.group_id))) throw new PaymentError("سفارش پیدا نشد");
    const payment = await db.prepare(`SELECT id FROM payments WHERE organization_id=? AND id=? AND customer_id=?
      AND left(received_at,10)<=? AND voided_at IS NULL AND in_hand=0 AND method IN ('CASH','POS','CARD_TO_CARD') FOR UPDATE`)
      .get(org, input.paymentId, order.customer_id, input.date);
    if (!payment) throw new PaymentError("رسید پرداخت‌شده برای این مشتری پیدا نشد");
    const credit = await db.prepare(`SELECT COALESCE(sum(credit_toman),0) AS amount FROM historical_returns
      WHERE organization_id=? AND order_id=? AND returned_on<=?`).get(org, input.orderId, input.date) as { amount: number };
    const refunded = await db.prepare(`SELECT COALESCE(sum(amount_toman),0) AS amount FROM cash_refunds
      WHERE organization_id=? AND historical_order_id=?`).get(org, input.orderId) as { amount: number };
    if (input.amount > Number(credit.amount) - Number(refunded.amount) ||
        await db.prepare("SELECT 1 FROM cash_refunds WHERE organization_id=? AND historical_order_id=? AND historical_source=?")
          .get(org, input.orderId, input.source)) throw new PaymentError("مبلغ بیش از اعتبار برگشت است یا سند تکراری است");

    const slices = await db.prepare(`SELECT id,amount_toman FROM payment_allocations
      WHERE payment_id=? AND order_id IS NULL ORDER BY id FOR UPDATE`).all(input.paymentId) as { id: number; amount_toman: number }[];
    if (input.amount > slices.reduce((sum, slice) => sum + Number(slice.amount_toman), 0)) {
      throw new PaymentError("مبلغ بیش از اعتبار تخصیص‌نیافتهٔ رسید است");
    }
    const now = new Date().toISOString();
    const at = `${input.date}T23:59:59.000+03:30`;
    const saved = await db.prepare(`INSERT INTO cash_refunds
      (organization_id,customer_id,amount_toman,reason,paid_by,created_at,historical_order_id,
       historical_payment_id,historical_paid_on,historical_source)
      VALUES (?,?,?,'other',?,?,?,?,?,?) RETURNING id`)
      .get(org, order.customer_id, input.amount, session.user.id, now, input.orderId, input.paymentId, input.date, input.source) as { id: number };
    const accounts = await db.prepare("SELECT code,id FROM accounts WHERE code IN ('1201','1101')").all() as { code: string; id: number }[];
    const accountIds = new Map(accounts.map(row => [row.code, row.id]));
    const receiptAccount = accountIds.get("1201");
    const cashAccount = accountIds.get("1101");
    if (!receiptAccount || !cashAccount) throw new PaymentError("حساب استرداد پیدا نشد");
    const journal = await postJournal(db, {
      organizationId: org, createdBy: session.user.id, sourceType: "MANUAL", sourceId: saved.id,
      postedAt: at, memo: `استرداد نقدی تاریخی: ${input.source}`,
      legs: [
        { accountId: receiptAccount, side: "D", amountToman: input.amount, customerId: order.customer_id, groupId: order.group_id },
        { accountId: cashAccount, side: "C", amountToman: input.amount },
      ],
    });
    await db.prepare("UPDATE cash_refunds SET journal_id=? WHERE organization_id=? AND id=?").run(journal, org, saved.id);
    let remaining = input.amount;
    for (const slice of slices) {
      if (!remaining) break;
      const spent = Math.min(Number(slice.amount_toman), remaining);
      if (spent === Number(slice.amount_toman)) await db.prepare("DELETE FROM payment_allocations WHERE id=?").run(slice.id);
      else await db.prepare("UPDATE payment_allocations SET amount_toman=amount_toman-? WHERE id=?").run(spent, slice.id);
      remaining -= spent;
    }
    await db.prepare(`INSERT INTO activities (organization_id,customer_id,user_id,type,note,occurred_at,created_at)
      VALUES (?,?,?,'note',?,?,?)`).run(org,order.customer_id,session.user.id,`استرداد تاریخی ${input.amount} تومان · ${input.source}`,at,now);
    return saved.id;
  });
}
