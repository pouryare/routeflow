import type { WeekFigures } from "@/lib/repo/weekCompare";
import { changePercent } from "@/lib/weekCompare";
import { faNum, faToman } from "@/lib/format";
import { Icon, type IconName } from "@/components/meridian/Icon";

const ROWS: { key: keyof WeekFigures; label: string; money: boolean; icon: IconName }[] = [
  { key: "orders", label: "سفارش‌های تأییدشده", money: false, icon: "receipt" },
  { key: "sales_toman", label: "مبلغ فروش", money: true, icon: "chart" },
  { key: "delivered", label: "سفارش‌های تحویل‌شده", money: false, icon: "truck" },
  { key: "collected_toman", label: "دریافتی", money: true, icon: "wallet" },
];

function Change({ now, before }: { now: number; before: number }) {
  const pct = changePercent(now, before);
  if (pct === null) return <span className="text-[var(--text-faint)]">{now === 0 ? "بدون تغییر" : "هفتهٔ قبل صفر بود"}</span>;
  const tone = pct > 0 ? "var(--success)" : pct < 0 ? "var(--danger)" : "var(--text-faint)";
  return <span style={{ color: tone }}>{pct === 0 ? "بدون تغییر" : `${pct > 0 ? "+" : "−"}${faNum(Math.abs(pct))}٪`}</span>;
}

/** F67: this week so far against the same days of last week, for the owner and managers. */
export default function WeekCompareCard({ now, before, days }: { now: WeekFigures; before: WeekFigures; days: number }) {
  return (
    <section className="card mb-3 p-[var(--space-4)]">
      <h2 className="sechead__title">این هفته در برابر هفتهٔ قبل</h2>
      <p className="m-0 mt-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]">
        {days === 7 ? "از شنبه تا جمعه" : `${faNum(days)} روز اول هفته، در برابر همین روزهای هفتهٔ قبل`}
      </p>
      <ul className="today-kpis">
        {ROWS.map((r) => (
          <li key={r.key}>
            <span className="flex items-center gap-2"><Icon name={r.icon} size="sm" />{r.label}</span>
            <strong className="tabular-nums">{r.money ? faToman(now[r.key]) : faNum(now[r.key])}</strong>
            <span className="tabular-nums text-text-muted">
              هفتهٔ قبل {r.money ? faToman(before[r.key]) : faNum(before[r.key])} ·{" "}
              <Change now={now[r.key]} before={before[r.key]} />
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
