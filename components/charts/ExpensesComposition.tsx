import type { ReactNode } from "react";
import ChartFrame from "./ChartFrame";
import { barLayout } from "@/lib/chartScale";
import { faJalaliDate } from "@/lib/jalali";
import { faToman } from "@/lib/format";

const width = 560;
const height = 160;
const debitColor = "var(--accent)";
const creditColor = "var(--info)";

export default function ExpensesComposition({ rows, period, actions }: {
  rows: { day: string; debit: number; credit: number }[];
  period: string;
  actions: ReactNode;
}) {
  const bars = barLayout(rows.map((row) => row.debit + row.credit), width, height);
  const debits = rows.reduce((sum, row) => sum + row.debit, 0);
  const credits = rows.reduce((sum, row) => sum + row.credit, 0);
  return (
    <ChartFrame title="ثبت روزانهٔ هزینه‌ها" subtitle={period} actions={actions} valueHeader="بدهکار، بستانکار و خالص"
      legend={[{ label: "بدهکار", color: debitColor }, { label: "بستانکار", color: creditColor }]}
      rows={rows.map((row) => ({ label: faJalaliDate(row.day),
        value: `بدهکار ${faToman(row.debit)} · بستانکار ${faToman(row.credit)} · خالص ${faToman(row.debit - row.credit)}` }))}
      empty="هزینه‌ای در این بازه ثبت نشده است.">
      <div className="expense-composition">
        <svg viewBox={`0 0 ${width} ${height + 26}`} className="w-full" role="img" aria-label="بدهکار و بستانکار هزینه‌ها به تفکیک روز">
          {bars.map((bar, index) => {
            const row = rows[index];
            const total = row.debit + row.credit;
            const debit = total ? bar.height * row.debit / total : 0;
            const credit = bar.height - debit;
            const label = faJalaliDate(row.day);
            return <g key={row.day}>
              <title>{label} · بدهکار {faToman(row.debit)} · بستانکار {faToman(row.credit)}</title>
              <rect x={bar.x} y={bar.y + credit} width={bar.width} height={debit} fill={debitColor} />
              <rect x={bar.x} y={bar.y} width={bar.width} height={credit} fill={creditColor} />
              {(rows.length <= 12 || index % 5 === 0) && <text x={bar.x + bar.width / 2} y={height + 17}
                textAnchor="middle" fill="var(--muted)" fontSize="11">{label.slice(-5)}</text>}
            </g>;
          })}
        </svg>
        <dl className="expense-composition__totals">
          <div><dt>جمع بدهکار</dt><dd>{faToman(debits)}</dd></div>
          <div><dt>جمع بستانکار</dt><dd>{faToman(credits)}</dd></div>
          <div><dt>خالص هزینه</dt><dd>{faToman(debits - credits)}</dd></div>
        </dl>
      </div>
    </ChartFrame>
  );
}
