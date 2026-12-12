import { getDb } from "@/lib/db";
import type { Session } from "@/lib/session";
import { withHistoricalEntry } from "./historicalEntry";
import { PaymentError, recordPaymentTxn } from "./payments";

export async function recordHistoricalReceipt(session: Session, input: {
  date: string;
  customerId: number;
  amountToman: number;
  method: "CASH" | "POS" | "CARD_TO_CARD";
  source: string;
  reference: string;
}) {
  return withHistoricalEntry(session, input.date, async () => {
    const db = getDb();
    const org = session.organizationId;
    await db.prepare("SELECT pg_advisory_xact_lock(hashtextextended(?::text, 0))").get(`historical-sales:${org}`);
    const duplicate = await db.prepare(`SELECT id FROM payments WHERE organization_id=? AND customer_id=?
      AND reference=? AND method=? AND left(received_at,10)=? AND amount_toman=? AND voided_at IS NULL`)
      .get(org, input.customerId, input.reference, input.method, input.date, input.amountToman);
    if (duplicate) throw new PaymentError("این رسید قبلاً ثبت شده است");
    return recordPaymentTxn(db, org, {
      customer_id: input.customerId, amount_toman: input.amountToman, method: input.method,
      received_at: `${input.date}T23:59:59.000+03:30`, received_by: session.user.id,
      reference: input.reference, note: input.source,
      allocations: [{ order_id: null, amount_toman: input.amountToman }],
    }, { historical: true });
  });
}
