"use client";

import { useState } from "react";
import FilterChips from "@/components/mobile/FilterChips";
import { AUDIT_TABLES, auditOp, auditTable } from "@/lib/auditLabels";
import ActivityTimeline from "@/components/ActivityTimeline";
import FilteredEmpty from "@/components/FilteredEmpty";
import type { AuditRow } from "@/lib/repo/auditLog";

/** E4: «تاریخچهٔ تغییرات», who changed what, for the owner. Prices, credit limits, roles, payments and the
 *  like; each line is one change with the old and new value. A filter by record kind sits above it. */
export default function AuditHistoryCard({ rows, title = "تاریخچهٔ تغییرات", oneRecord = false }: { rows: AuditRow[]; title?: string; oneRecord?: boolean }) {
  const [table, setTable] = useState("");
  const shown = table ? rows.filter((r) => r.table_name === table) : rows;
  return (
    <section className="card flex flex-col gap-[var(--space-3)] p-[var(--space-4)]" dir="rtl" data-tour="audit-history">
      <h2 className="sechead__title">{title}</h2>
      {!oneRecord && <FilterChips
        groups={[
          {
            id: "table",
            label: "نوع",
            mode: "single",
            value: table,
            onChange: (v) => setTable(v as string),
            options: Object.entries(AUDIT_TABLES).map(([id, label]) => ({ id, label })),
          },
        ]}
      />}
      {shown.length === 0 && table ? (
        <FilteredEmpty title="تغییری از این نوع ثبت نشده است" hidden={rows.length} onClear={() => setTable("")} />
      ) : (
        <ActivityTimeline label={title} empty="هنوز تغییری ثبت نشده است." entries={shown.map((row) => ({
          id: row.id,
          at: row.created_at,
          title: <>{auditTable(row.table_name)}{oneRecord ? "" : row.record ? ` «${row.record}»` : <> <bdi className="tabular-nums">{row.row_id}</bdi></>} {auditOp(row.op)}</>,
          actor: <>{row.actor_name ?? "سیستم"}{row.impersonator_name ? ` (با ورود به‌جای او: ${row.impersonator_name})` : ""}</>,
          detail: row.lines.length > 0 && (
            <details>
              <summary className="touch inline-flex min-h-11 cursor-pointer items-center">جزئیات تغییر</summary>
              <ul className="m-0 list-none p-0">
                {row.lines.map((line, index) => <li key={index}>{line}</li>)}
              </ul>
            </details>
          ),
        }))} />
      )}
    </section>
  );
}
