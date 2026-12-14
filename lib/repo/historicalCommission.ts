import { driverStatementFor } from "@/lib/driverCommissionLedger";
import { statementFor } from "@/lib/commissionLedger";
import { getDb } from "@/lib/db";
import { toJalali } from "@/lib/jalali";
import { monthPeriod } from "./payrollSheet";

export async function historicalCommissionReview(orderId: number, salespersonId: number, orderDate: string) {
  const day = toJalali(orderDate);
  if (!day) return null;
  const statement = await statementFor(getDb(), salespersonId, monthPeriod(day.jy, day.jm));
  const order = statement.orders.find(item => item.order_id === orderId);
  return {
    saleAccrual: order?.accrual_toman ?? 0,
    ratePerKgToman: order?.rate_per_kg_toman ?? null,
    planMode: statement.plan_mode,
    periodAccrual: statement.accrued_toman,
    periodPaid: statement.paid_toman,
    openBalance: statement.owed_toman,
  };
}


export async function historicalDriverCommissionReview(orderId: number, driverId: number, deliveredAt: string) {
  const day = toJalali(deliveredAt.slice(0, 10));
  if (!day) return null;
  const statement = await driverStatementFor(getDb(), driverId, monthPeriod(day.jy, day.jm));
  const stop = statement.stops.find(item => item.order_id === orderId);
  return {
    saleAccrual: stop?.accrual_toman ?? 0,
    ratePerKgToman: stop?.rate_per_kg_toman ?? null,
    periodAccrual: statement.accrued_toman,
    periodPaid: statement.paid_toman,
    openBalance: statement.owed_toman,
  };
}
