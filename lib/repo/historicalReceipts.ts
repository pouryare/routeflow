import { getDb } from "@/lib/db";
import type { Session } from "@/lib/session";
import { withHistoricalEntry } from "./historicalEntry";
import { deliveredOrdersForCustomer, PaymentError, recordPaymentTxn, type AllocationInput } from "./payments";

export async function recordHistoricalReceipt(session: Session, input: {
  date: string;
  customerId: number;
  amountToman: number;
  method: "CASH" | "POS" | "CARD_TO_CARD";
  source: string;
  reference: string;
  allocations?: AllocationInput[];
}) {
  return withHistoricalEntry(session, input.date, async () => {
    const db = getDb();
    const org = session.organizationId;
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    const duplicate = await db.prepare(`SELECT id FROM payments WHERE organization_id=? AND customer_id=?
      AND reference=? AND method=? AND left(received_at,10)=? AND amount_toman=? AND voided_at IS NULL`)
      .get(org, input.customerId, input.reference, input.method, input.date, input.amountToman);
    if (duplicate) throw new PaymentError("این رسید قبلاً ثبت شده است");
    if (input.allocations) {
      const orderIds = input.allocations.flatMap(row => row.order_id === null ? [] : [row.order_id]).sort((a,b) => a-b);
      for (const orderId of orderIds) {
        await db.prepare("SELECT id FROM orders WHERE organization_id=? AND customer_id=? AND id=? FOR UPDATE")
          .get(org,input.customerId,orderId);
      }
      const outstanding = new Map((await deliveredOrdersForCustomer(db,org,input.customerId))
        .map(row => [row.id,Math.max(0,row.total_toman - row.paid_toman)]));
      for (const row of input.allocations) {
        if (row.order_id !== null && row.amount_toman > (outstanding.get(row.order_id) ?? 0)) {
          throw new PaymentError("مبلغ تخصیص از ماندهٔ سفارش تحویل‌شده بیشتر است");
        }
      }
    }

    return recordPaymentTxn(db, org, {
      customer_id: input.customerId, amount_toman: input.amountToman, method: input.method,
      received_at: `${input.date}T23:59:59.000+03:30`, received_by: session.user.id,
      reference: input.reference, note: input.source,
      allocations: input.allocations ?? [{ order_id: null, amount_toman: input.amountToman }],
    }, { historical: true });
  });
}
