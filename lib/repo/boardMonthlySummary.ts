import { getDb } from "@/lib/db";
import { incomeStatement } from "./reports";
import { jalaliMonthKey, jalaliToIsoDate, shiftMonth, todayJalali } from "@/lib/jalali";

export async function boardMonthlySummary(org: number) {
  const { jy, jm } = todayJalali();
  return Promise.all([0, -1, -2].map(async (offset) => {
    const month = shiftMonth(jy, jm, offset);
    const next = shiftMonth(jy, jm, offset + 1);
    const start = jalaliToIsoDate(month.jy, month.jm, 1);
    const end = jalaliToIsoDate(next.jy, next.jm, 1);
    const periodKey = jalaliMonthKey(start);
    const [income, totals] = await Promise.all([
      incomeStatement(org, { periodKey }),
      getDb().prepare(`SELECT
        (SELECT COUNT(*) FROM orders WHERE organization_id = ? AND order_date >= ? AND order_date < ?
          AND status <> 'CANCELLED' AND COALESCE(order_type, 'SALE') = 'SALE') AS orders,
        (SELECT COALESCE(SUM(amount_toman), 0) FROM payments WHERE organization_id = ?
          AND received_at >= ? AND received_at < ? AND voided_at IS NULL
          AND method NOT IN ('LEFTOVER','CREDIT_NOTE')) AS collections`).get(org, start, end, org, start, end) as Promise<{ orders: number; collections: number }>,
    ]);
    return { periodKey, income, totals };
  }));
}
