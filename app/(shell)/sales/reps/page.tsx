import CardTable from "@/components/CardTable";
import Avatar from "@/components/meridian/Avatar";
import Sparkline from "@/components/charts/Sparkline";
import { Icon } from "@/components/meridian/Icon";
import { CardHelp } from "@/components/meridian/CardHelp";
import RepDefinitions from "@/components/sales/RepDefinitions";
import Link from "next/link";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";

import { repOrderTrends, repsOverview, REP_HEALTH_BAND_FA } from "@/lib/repo/repHealth";
import { faJalaliDate, tehranTodayIso } from "@/lib/jalali";
import { REP_STAGE_LABEL, type RepStage } from "@/lib/repStages";
import { faNum } from "@/lib/format";
import PageHeader from "@/components/meridian/PageHeader";

import { isOwner, MANAGE_ROLES } from "@/lib/roles";
import { pageMetadata } from "@/lib/pageMeta";

export const metadata = pageMetadata("/sales/reps");
export const dynamic = "force-dynamic";

/* Labels from REP_HEALTH_BAND_FA, the one map (this page's own copy said «مراقبت» where
   the rep's page said «نیازمند پیگیری»); only the tone is this table's business. */
const BAND_TONE: Record<string, string> = { good: "var(--success)", watch: "var(--warning)", risk: "var(--danger)" };

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Representatives, in two modes (item 25): «عملکرد», how each rep is doing, and
 *  «تعریف و راه‌اندازی», defining a rep and walking them through onboarding. The second
 *  was its own page at /sales/admin/representatives; it is shown here to the roles its
 *  API admits (owner, rep_manager). The mode lives in the URL, like the journey page's. */
export default async function RepsPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) redirect("/login");
  if (!(MANAGE_ROLES.includes(session.role) || session.role === "rep_manager")) redirect("/reports/sales-summary");

  const canDefine = isOwner(session.role) || session.role === "rep_manager";
  const mode = canDefine && one((await searchParams).view) === "define" ? "define" : "perform";
  const [reps, trends] = mode === "perform" ? await Promise.all([
    repsOverview(session.organizationId), repOrderTrends(session, tehranTodayIso()),
  ]) : [[], { starts: [], counts: new Map<number, number[]>() }];

  return (
    <>
    <PageHeader route="/sales/reps" />
      <span hidden data-preline-demo />
    {canDefine ? (
      <nav className="jmode" aria-label="نمای نمایندگان">
        <Link className={`btn ${mode === "perform" ? "solid" : "ghost"}`} aria-current={mode === "perform" ? "page" : undefined} href="/sales/reps">
          <Icon name="chart" size="md" />
          عملکرد
        </Link>
        <Link className={`btn ${mode === "define" ? "solid" : "ghost"}`} aria-current={mode === "define" ? "page" : undefined} href="/sales/reps?view=define">
          <Icon name="settings" size="md" />
          تعریف و راه‌اندازی
        </Link>
      </nav>
    ) : null}
    {mode === "define" ? (
      <RepDefinitions />
    ) : (
    <div className="kblock" dir="rtl">
      <div className="bhead">
        <div>
          <h2>نمایندگان</h2>
          <div className="n">{reps.length === 0 ? "نماینده‌ای ثبت نشده" : `${faNum(reps.length)} نماینده`}</div>
        </div>
        <CardHelp id="card.reps" />
      </div>
      <div className="kblock__body overflow-x-auto">
        <CardTable className="people-directory">
          <thead>
            <tr className="text-[var(--muted)]">
              <th className="border-b border-[var(--border)] py-2 text-right font-medium">کد / نام</th>
              <th className="border-b border-[var(--border)] py-2 text-left font-medium">مرحله</th>
              <th className="border-b border-[var(--border)] py-2 text-left font-medium">سلامت</th>
              <th className="border-b border-[var(--border)] py-2 text-left font-medium">راه‌اندازی</th>
              <th className="border-b border-[var(--border)] py-2 text-left font-medium">آخرین سفارش</th>
              <th scope="col">روند تحویل</th>
            </tr>
          </thead>
          <tbody>
            {reps.map((r) => (
              <tr key={r.representative_id}>
                <td className="border-b border-[var(--border)] py-2 text-[var(--foreground)]">
                  <Link href={`/sales/reps/${r.representative_id}`} className="people-directory__profile">
                    <Avatar name={r.business_name} size={36} />
                    <span><strong>{r.business_name}</strong><small><bdi>{r.rep_code}</bdi></small></span>
                  </Link>
                </td>
                <td className="border-b border-[var(--border)] py-2 text-left text-[var(--muted)]">{REP_STAGE_LABEL[r.stage as RepStage] ?? "نامشخص"}</td>
                <td className="border-b border-[var(--border)] py-2 text-left tabular-nums" style={{ color: BAND_TONE[r.band] }}>
                  {faNum(r.score)} · {REP_HEALTH_BAND_FA[r.band as keyof typeof REP_HEALTH_BAND_FA] ?? "نامشخص"}
                </td>
                <td className="border-b border-[var(--border)] py-2 text-left tabular-nums text-[var(--muted)]">
                  {faNum(r.onboarding_done)}/{faNum(r.onboarding_total)}
                </td>
                <td className="border-b border-[var(--border)] py-2 text-left tabular-nums text-[var(--muted)]">
                  {r.last_order_date ? faJalaliDate(r.last_order_date) : "—"}
                </td>
                <td>
                  {trends.counts.has(r.representative_id) ? (
                    <details className="min-w-28">
                      <summary className="touch cursor-pointer text-xs">
                        شش بازهٔ هفت‌روزه
                        <Sparkline values={trends.counts.get(r.representative_id)!} />
                      </summary>
                      <ol className="m-0 list-none p-0 text-xs">
                        {trends.starts.map((start, index) => <li key={start}>
                          از {faJalaliDate(start)} · {faNum(trends.counts.get(r.representative_id)![index])} سفارش
                        </li>)}
                      </ol>
                    </details>
                  ) : <span className="text-xs text-text-muted">بدون تحویل در ۴۲ روز گذشته</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </CardTable>
      </div>
    </div>
    )}
    </>
  );
}
