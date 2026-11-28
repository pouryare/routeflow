import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import PageHeader from "@/components/meridian/PageHeader";
import SectionHead from "@/components/meridian/SectionHead";
import AcctTable, { CELL, NUM } from "@/components/accounting/AcctTable";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { homePathFor, isShareholder } from "@/lib/roles";
import { boardMonthlySummary } from "@/lib/repo/boardMonthlySummary";
import { faNum, faToman } from "@/lib/format";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/reports/board");

export const dynamic = "force-dynamic";

export default async function MySharePage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!isShareholder(session.role)) redirect(homePathFor(session.role));

  const months = await boardMonthlySummary(session.organizationId);
  return <>
    <PageHeader route="/reports/board" />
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
