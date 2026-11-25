import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import PageHeader from "@/components/meridian/PageHeader";
import SectionHead from "@/components/meridian/SectionHead";
import { getDb } from "@/lib/db";
import AcctTable, { CELL, NUM } from "@/components/accounting/AcctTable";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { homePathFor, isShareholder } from "@/lib/roles";
import { incomeStatement } from "@/lib/repo/reports";
import { jalaliMonthKey, jalaliToIsoDate, shiftMonth, todayJalali } from "@/lib/jalali";
import { faNum, faToman } from "@/lib/format";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/my-share");

export const dynamic = "force-dynamic";

export default async function MySharePage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!isShareholder(session.role)) redirect(homePathFor(session.role));

  const org = session.organizationId;
  const { jy, jm } = todayJalali();
  const months = await Promise.all([0, -1, -2].map(async (offset) => {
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
  return <>
    <PageHeader route="/my-share" />
    <SectionHead title="عملکرد ماهانه شرکت" />
    <AcctTable head={["ماه", "درآمد", "سود ناخالص", "تعداد سفارش", "وصولی"]}>
      {months.map(({ periodKey, income, totals }) => <tr key={periodKey}>
        <td className={CELL}>{periodKey}</td><td className={NUM}>{faToman(income.revenueToman)}</td>
        <td className={NUM}>{income.costComplete ? faToman(income.grossProfitToman) : "بهای تمام‌شده ناقص است"}</td>
        <td className={NUM}>{faNum(Number(totals.orders))}</td><td className={NUM}>{faToman(Number(totals.collections))}</td>
      </tr>)}
    </AcctTable>
  </>;
}
