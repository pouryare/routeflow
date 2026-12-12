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
    periodAccrual: statement.accrued_toman,
    periodPaid: statement.paid_toman,
    openBalance: statement.owed_toman,
  };
}


export async function historicalDriverCommissionReview(orderId: number, driverId: number, deliveredAt: string) {
  const day = toJalali(deliveredAt.slice(0, 10));
  if (!day) return null;
  const statement = await driverStatementFor(getDb(), driverId, monthPeriod(day.jy, day.jm));
  return {
    saleAccrual: statement.stops.find(stop => stop.order_id === orderId)?.accrual_toman ?? 0,
    periodAccrual: statement.accrued_toman,
    periodPaid: statement.paid_toman,
    openBalance: statement.owed_toman,
  };
}
