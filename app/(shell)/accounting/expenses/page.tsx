import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import PageHeader from "@/components/meridian/PageHeader";
import Link from "next/link";
import { cookies } from "next/headers";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { isOwner } from "@/lib/roles";
import SectionHead from "@/components/meridian/SectionHead";
import AcctTable, { CELL, NUM } from "@/components/accounting/AcctTable";
import { requireAccounting } from "@/lib/accountingGate";
import { expenseDailyTotals, expensesByCategory, expensesByEnterer, recentExpenses } from "@/lib/repo/reports";
import { faNum, faToman } from "@/lib/format";
import ExpenseEntry from "@/components/flows/ExpenseEntry";
import { expenseCategories } from "@/lib/repo/ledgerPostings";
import { hiddenAccountIdsFor, privateAccountIds } from "@/lib/repo/privateCategories";
import PrivateCategories from "@/components/accounting/PrivateCategories";
import { listSuppliers } from "@/lib/repo/suppliers";
import { pageMetadata } from "@/lib/pageMeta";
import { addDaysIso } from "@/lib/flows/dates";
import { jalaliToIsoDate, JALALI_MONTHS, tehranTodayIso, toJalali } from "@/lib/jalali";
import ExpensesComposition from "@/components/charts/ExpensesComposition";
import DonutChart from "@/components/charts/DonutChart";
import { Icon } from "@/components/meridian/Icon";

export const metadata = pageMetadata("/accounting/expenses");

export const dynamic = "force-dynamic";

/** Expenses, two ways: by what they were spent on, and by who entered them.
 *
 *  COGS (5101) is excluded everywhere here. It is matched against revenue in the income
 *  statement, and counting it again as an expense would subtract the cost of the goods a
 *  second time — which is the arithmetic behind a plausible-looking loss.
 *
 *  The second table exists because a group_manager can enter expenses: the money is
 *  pooled, so without naming the entrant nobody can answer "who spent this?". That is
 *  accountability, not a second set of books — the amounts are the same sums. */
/** B3: the books button is the owner's; a group_manager reads this page but not the ledger. */
async function viewerRole() {
  const session = await getSessionFromCookies((await cookies()).get(COOKIE_NAME)?.value);
  return session?.role ?? null;
}

export default async function ExpensesPage({ searchParams }: { searchParams: Promise<{ month?: string | string[] }> }) {
  const organizationId = await requireAccounting("/accounting/expenses");
  const role = await viewerRole();
  const owner = role !== null && isOwner(role);
  // Z11: private categories show dots (and stay out of the totals) for everyone but an owner.
  const hidden = role ? await hiddenAccountIdsFor(role, organizationId) : [];
  const { month } = await searchParams;
  const today = toJalali(tehranTodayIso())!;
  const current = today.jy * 12 + today.jm - 1;
  const match = typeof month === "string" ? /^(\d{4})-(0[1-9]|1[0-2])$/.exec(month) : null;
  const requested = match ? Number(match[1]) * 12 + Number(match[2]) - 1 : current;
  const selected = requested >= 12000 && requested <= current ? requested : current;
  const selectedYear = Math.floor(selected / 12);
  const selectedMonth = selected % 12 + 1;
  const from = jalaliToIsoDate(selectedYear, selectedMonth, 1);
  const nextMonth = jalaliToIsoDate(Math.floor((selected + 1) / 12), (selected + 1) % 12 + 1, 1);
  const chartRows = await expenseDailyTotals(organizationId, from, addDaysIso(nextMonth, -1), hidden);
  const monthHref = (index: number) => `/accounting/expenses?month=${Math.floor(index / 12)}-${String(index % 12 + 1).padStart(2, "0")}`;
  const byCategory = await expensesByCategory(organizationId) as {
    id: number;
    code: string;
    nameFa: string;
    amountToman: number;
  }[];
  const byEnterer = await expensesByEnterer(organizationId, hidden) as {
    displayName: string | null;
    entries: number;
    amountToman: number;
  }[];

  /* Plain objects: rows straight from the database have a null prototype, which React refuses to
     pass from a server component to a client one. */
  const categories = (await expenseCategories()).map((c) => ({ id: c.id, nameFa: c.nameFa }));
  const suppliers = (await listSuppliers(organizationId)).map((x) => x.name);
  const recent = (await recentExpenses(organizationId)).map((r) => ({ ...r, hidden: hidden.includes(r.accountId) }));

  const total = byCategory.filter((r) => !hidden.includes(Number(r.id))).reduce((s, r) => s + r.amountToman, 0);
  const priv = owner ? await privateAccountIds(organizationId) : [];

  return (
    <>
      <PageHeader route="/accounting/expenses" />
      <span hidden data-preline-demo />
      <SectionHead
        title="هزینه‌ها"
        sub={
          total
            ? `جمع ${faNum(total)} تومان، بدون بهای تمام‌شدهٔ کالا`
            : "هنوز هزینه‌ای ثبت نشده است."
        }
      />

      <ExpenseEntry categories={categories} suppliers={suppliers} recent={recent} canSeeBooks={owner}
        canRecordHistory={role !== null && allowsHistoricalEntry(await historicalEntryPolicy(organizationId), role)} />
      {owner ? <PrivateCategories categories={categories} initial={priv} /> : null}

      <div className="expense-report-charts">
        <ExpensesComposition rows={chartRows} period={`${JALALI_MONTHS[selectedMonth - 1]} ${faNum(selectedYear)}`}
          actions={<nav aria-label="ماه هزینه‌ها" className="flex flex-wrap gap-2">
            {selected > 12000 && <Link className="btn ghost touch" href={monthHref(selected - 1)}><Icon name="chevron-right" size="sm" /> ماه قبل</Link>}
            {selected < current && <Link className="btn ghost touch" href={monthHref(selected + 1)}><Icon name="chevron-left" size="sm" /> ماه بعد</Link>}
          </nav>} />
        <DonutChart title="سهم حساب‌های هزینه"
          subtitle="حساب‌هایی که ماندهٔ هزینهٔ مثبت دارند، از آغاز ثبت"
          data={byCategory.filter((row) => !hidden.includes(Number(row.id)) && Number(row.amountToman) > 0)
            .map((row) => ({ label: row.nameFa, value: Number(row.amountToman) }))}
          formatValue={faToman} centreLabel="تومان" />
      </div>

      <section className="mb-6">
        <SectionHead title="بر اساس حساب" as="h3" />
        <AcctTable
          head={["کد", "حساب", "مبلغ"]}
          foot={
            <tr className="bg-surface">
              <td className={CELL}>جمع</td>
              <td className={CELL} />
              <td className={NUM}>{faNum(total)}</td>
            </tr>
          }
        >
          {byCategory.map((r) => (
            <tr key={r.code} className="border-t border-border">
              <td className={`${CELL} tnum`}>{r.code}</td>
              <td className={CELL}>{r.nameFa}</td>
              <td className={NUM}>{hidden.includes(Number(r.id)) ? "••••••" : faNum(r.amountToman)}</td>
            </tr>
          ))}
        </AcctTable>
      </section>

      <section>
        <SectionHead
          title="بر اساس ثبت‌کننده"
          as="h3"
          sub="هزینه‌ها نقدی یکی‌اند؛ این جدول می‌گوید چه کسی آن‌ها را ثبت کرده است."
        />
        <AcctTable head={["ثبت‌کننده", "تعداد سند", "مبلغ"]}>
          {byEnterer.map((r) => (
            <tr key={r.displayName ?? "—"} className="border-t border-border">
              <td className={CELL}>{r.displayName ?? "نامشخص"}</td>
              <td className={NUM}>{faNum(r.entries)}</td>
              <td className={NUM}>{faNum(r.amountToman)}</td>
            </tr>
          ))}
        </AcctTable>
      </section>
    </>
  );
}
