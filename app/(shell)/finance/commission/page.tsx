import { cookies } from "next/headers";
import { listPlans } from "@/lib/repo/commissionTiers";
import { latestPlans } from "@/lib/commission/copyPlan";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { commissionStatementsFor, commissionPeopleFor, commissionRatesFor } from "@/lib/repo/commissionView";
import { faToman, faNum } from "@/lib/format";
import { faJalaliDate, toJalali, jalaliToIsoDate } from "@/lib/jalali";
import CommissionEditor from "@/components/sales/CommissionEditor";
import Avatar from "@/components/meridian/Avatar";
import EarnerCard from "@/components/meridian/EarnerCard";
import PageHeader from "@/components/meridian/PageHeader";
import { isVanRole, isOwner } from "@/lib/roles";
import { pageMetadata } from "@/lib/pageMeta";
import Link from "next/link";
import { Icon } from "@/components/meridian/Icon";

export const metadata = pageMetadata("/finance/commission");


export const dynamic = "force-dynamic";

/** The commission ledger -- سه دفتر, one per way of earning it.
 *
 *  فروشنده and راننده are both "weight × the rate in force", just measured against a
 *  different set of rows (orders credited to them vs. stops their own runs delivered).
 *  مدیر گروه is not a weight at all -- it is a percentage of what their whole group's
 *  فروشنده‌ها accrued, which is why it gets its own section rather than being forced
 *  through EarnerCard's kg-shaped layout.
 *
 *  Defaults to the current Jalali month rather than the Gregorian one -- everyone here
 *  thinks in شهریور, and a report window that ends on the 31st of a month nobody uses
 *  makes the figures impossible to check against anything.
 */
export default async function CommissionPage() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (isVanRole(session.role)) redirect("/work/route");

  const today = toJalali(new Date().toISOString())!;
  const period = {
    from: jalaliToIsoDate(today.jy, today.jm, 1),
    to: jalaliToIsoDate(today.jy, today.jm, today.jd),
  };

  const { statements, driverStatements, managerStatements } = await commissionStatementsFor(session, period);
  const { sellers, drivers, managers } = await commissionPeopleFor(session);
  const { rates, driverRates, managerOverrides } = await commissionRatesFor(session, { limit: 12 });

  return (
    <>
    <PageHeader route="/finance/commission" />
    <div className="flex flex-col gap-[var(--space-5)]">
      <p className="m-0 text-[length:var(--text-sm)] text-[var(--muted)]">
        دوره {faJalaliDate(period.from)} تا {faJalaliDate(period.to)} · پورسانت فروشنده و
        راننده روی وزن تحویل‌شده حساب می‌شود، نه سفارش‌شده.
      </p>
      {isOwner(session.role) && (
        <Link href="/finance/commission/month" className="inline-flex min-h-[44px] items-center gap-[var(--space-2)] self-start rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-4)] text-[length:var(--text-sm)] no-underline">
          <Icon name="receipt" size="md" />
          برگهٔ پرداخت ماه برای حسابدار
        </Link>
      )}

      {/* ---- فروشنده‌ها ---------------------------------------------------- */}
      {statements.length === 0 ? (
        <p className="rounded-[var(--radius-lg)] border border-dashed border-[var(--border)] p-[var(--space-6)] text-center text-[length:var(--text-sm)] text-[var(--muted)]">
          هنوز فروشنده‌ای ثبت نشده است. فروشنده‌ها را از صفحهٔ «کاربران» اضافه کنید.
        </p>
      ) : (
        <div className="pcards">
          {statements.map((s) => (
            <EarnerCard
              key={s.salesperson_user_id}
              id={s.salesperson_user_id}
              displayName={s.display_name}
              subLabel={`${faNum(s.kg)} کیلو در این دوره`}
              accruedToman={s.accrued_toman}
              paidToman={s.paid_toman}
              owedToman={s.owed_toman}
              deductions={s.deductions}
              carriedToman={s.carried_toman}
              lineNoun="سفارش"
              lines={s.orders.map((o) => ({ key: o.order_id, who: o.customer_name, kg: o.kg, amount_toman: o.accrual_toman }))}
            />
          ))}
        </div>
      )}

      {/* ---- راننده‌ها ------------------------------------------------------ */}
      {driverStatements.length > 0 && (
        <>
          <h2 className="sechead__title">پورسانت راننده‌ها</h2>
          <div className="pcards">
            {driverStatements.map((s) => (
              <EarnerCard
                key={s.driver_user_id}
                id={s.driver_user_id}
                displayName={s.display_name}
                subLabel={`${faNum(s.kg)} کیلو تحویل‌شده در این دوره`}
                accruedToman={s.accrued_toman}
                paidToman={s.paid_toman}
                owedToman={s.owed_toman}
                deductions={s.deductions}
                carriedToman={s.carried_toman}
                lineNoun="تحویل"
                lines={s.stops.map((st) => ({ key: st.order_id, who: st.customer_name, kg: st.kg, amount_toman: st.accrual_toman }))}
              />
            ))}
          </div>
        </>
      )}

      {/* ---- مدیران گروه ------------------------------------------------------
          A percentage of the group's total, not a weight -- so the card says the
          arithmetic in words instead of pretending it is one more EarnerCard. */}
      {managerStatements.length > 0 && (
        <>
          <h2 className="sechead__title">پورسانت مدیران گروه</h2>
          <div className="pcards">
            {managerStatements.map((m) => (
              <article className="pcard" key={m.manager_user_id}>
                <header className="pcard__head">
                  <Avatar userId={m.manager_user_id} name={m.display_name} size={46} className="pcard__av" />
                  <div className="min-w-0">
                    <h2>{m.display_name}</h2>
                    <div className="pcard__sub mono">
                      {m.group_name ?? "بدون گروه"} · {faNum(m.override_pct)}٪ از فروش گروه
                    </div>
                  </div>
                </header>

                <div className="pcard__big mono">
                  {faNum(m.accrued_toman)}
                  <small>تومان پورسانت</small>
                </div>

                <p className="m-0 text-[length:var(--text-xs)] text-[var(--muted)]">
                  گروه در این دوره {faToman(m.group_accrued_toman)} پورسانت فروشنده انباشته — سهم شما
                  {" "}{faNum(m.override_pct)}٪ آن است.
                </p>

                {m.deduction_toman > 0 && (
                  <p className="m-0 text-[length:var(--text-xs)] text-[var(--muted)]">
                    کسر تخفیف از سهم شما {faToman(m.deduction_toman)}
                    {m.carried_toman > 0 && ` · ${faToman(m.carried_toman)} به دورهٔ بعد می‌رود`}
                  </p>
                )}

                <dl className="pcard__grid">
                  <div>
                    <dt>پرداخت‌شده</dt>
                    <dd className="mono">{faToman(m.paid_toman)}</dd>
                  </div>
                  <div>
                    <dt>مانده</dt>
                    <dd className="mono" style={{ color: m.owed_toman > 0 ? "var(--accent)" : "var(--sage)" }}>
                      {faToman(m.owed_toman)}
                    </dd>
                  </div>
                </dl>
              </article>
            ))}
          </div>
        </>
      )}

      {isOwner(session.role) && (
        <CommissionEditor sellers={sellers} drivers={drivers} managers={managers} plans={latestPlans(await listPlans(session.organizationId), new Map(sellers.map((x) => [x.id, x.display_name])))} />
      )}

      {(rates.length > 0 || driverRates.length > 0 || managerOverrides.length > 0) && (
        <section className="card p-[var(--space-4)]">
          <h2 className="sechead__title">نرخ‌های پورسانت</h2>
          <p className="mt-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]">
            نرخ‌ها پاک نمی‌شوند. هر تغییر یک سطر تازه است.
          </p>

          {rates.length > 0 && (
            <>
              <h3 className="sechead__title sechead__title--minor mt-[var(--space-4)]">فروشنده</h3>
              <ul className="mt-[var(--space-2)] flex list-none flex-col gap-[var(--space-2)] p-0 text-[length:var(--text-sm)]">
                {rates.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-[var(--space-2)] border-b border-[var(--border)] pb-[var(--space-2)]">
                    <span className="text-[var(--foreground)]">{r.display_name ?? "همه فروشنده‌ها"}</span>
                    <span className="tabular-nums text-[var(--muted)]">
                      {faToman(r.rate_per_kg_toman)} در هر کیلو · از {faJalaliDate(r.valid_from)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {driverRates.length > 0 && (
            <>
              <h3 className="sechead__title sechead__title--minor mt-[var(--space-4)]">راننده</h3>
              <ul className="mt-[var(--space-2)] flex list-none flex-col gap-[var(--space-2)] p-0 text-[length:var(--text-sm)]">
                {driverRates.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-[var(--space-2)] border-b border-[var(--border)] pb-[var(--space-2)]">
                    <span className="text-[var(--foreground)]">{r.display_name ?? "همه راننده‌ها"}</span>
                    <span className="tabular-nums text-[var(--muted)]">
                      {faToman(r.rate_per_kg_toman)} در هر کیلو · از {faJalaliDate(r.valid_from)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}

          {managerOverrides.length > 0 && (
            <>
              <h3 className="sechead__title sechead__title--minor mt-[var(--space-4)]">مدیر گروه</h3>
              <ul className="mt-[var(--space-2)] flex list-none flex-col gap-[var(--space-2)] p-0 text-[length:var(--text-sm)]">
                {managerOverrides.map((r) => (
                  <li key={r.id} className="flex flex-wrap items-baseline justify-between gap-[var(--space-2)] border-b border-[var(--border)] pb-[var(--space-2)]">
                    <span className="text-[var(--foreground)]">{r.display_name ?? "همه مدیران"}</span>
                    <span className="tabular-nums text-[var(--muted)]">
                      {faNum(r.override_pct)}٪ از فروش گروه · از {faJalaliDate(r.valid_from)}
                    </span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>    </>
  );
}
