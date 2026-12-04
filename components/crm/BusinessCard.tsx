"use client";

import RecordActions, { type RecordAction } from "@/components/RecordActions";
import FavouriteHeart from "@/components/FavouriteHeart";
import StatusBadge from "@/components/StatusBadge";
import { Icon } from "@/components/meridian/Icon";
import type { BusinessRow } from "@/lib/repo/crm/businesses";
import { labelDue } from "@/lib/crm/due";
import { formatPhone } from "@/lib/crm/phone";
import {
  BUSINESS_TYPES, BUSINESS_TYPE_LABEL, CONTACT_ROLES, CONTACT_ROLE_LABEL, SALES_STAGES, SALES_STAGE_LABEL, isOneOf,
} from "@/lib/crm/vocab";

/** "next" mode is the pocket card (the task is the headline) for the follow-up views;
 *  "business" mode leads with the business, for browsing. Two buttons only: Call, Open. */
export default function BusinessCard({ row, mode, highlight, favourite, onFavourite, selected, onSelect, onCall, onOpen, onNavigate, onLogVisit }: {
  row: BusinessRow; mode: "next" | "business"; highlight: boolean; favourite: boolean; onFavourite: (row: BusinessRow) => void;
  /** Set while the list is in «انتخاب» mode: the heart gives way to a tick box. */
  selected?: boolean; onSelect?: (row: BusinessRow) => void;
  onCall: (row: BusinessRow) => void; onOpen: (row: BusinessRow) => void; onNavigate: (row: BusinessRow) => void;
  onLogVisit?: (row: BusinessRow) => void;
}) {
  const now = new Date().toISOString();
  const overdue = !!row.next_due_at && row.next_due_at < now;
  const stage = isOneOf(SALES_STAGES, row.sales_stage) ? SALES_STAGE_LABEL[row.sales_stage] : SALES_STAGE_LABEL.unknown;
  const type = isOneOf(BUSINESS_TYPES, row.business_type) ? BUSINESS_TYPE_LABEL[row.business_type] : null;
  const role = isOneOf(CONTACT_ROLES, row.contact_role) ? CONTACT_ROLE_LABEL[row.contact_role] : null;
  const contact = [row.contact_name, role].filter(Boolean).join(" · ") || "هنوز کسی را نمی‌شناسیم";
  const unverified = (row.verification ?? "unverified") === "unverified";
  const nextLine = row.next_title ? `${row.next_due_at ? labelDue(row.next_due_at, now) : ""} · ${row.next_title.split(" · ")[0]}` : "کار بعدی ندارد";
  const actions: RecordAction[] = [];
  if (row.phone_norm && row.lat !== null && row.lng !== null) actions.push({
    id: "navigate", label: "مسیریابی", icon: "navigation", run: () => onNavigate(row),
  });
  if (onLogVisit && !row.closed_at) actions.push({
    id: "log-visit", label: "ثبت نتیجهٔ بازدید", icon: "clipboard", run: () => onLogVisit(row),
  });

  return (
    <article className={`crm-card${highlight ? " hl" : ""}${selected ? " crm-card--picked" : ""}`}>
      {onSelect ? (
        <button type="button" className={`touch selbox${selected ? " selbox--on" : ""}`} aria-pressed={!!selected} aria-label={`انتخاب: ${row.business_name}`} onClick={() => onSelect(row)}>
          <Icon name="check" size="md" />
        </button>
      ) : (
        <FavouriteHeart on={favourite} name={row.business_name} onToggle={() => onFavourite(row)} />
      )}
      <div className={`due${overdue ? " over" : ""}`}>{mode === "next" ? nextLine : [type, row.area_label].filter(Boolean).join(" · ")}</div>
      <p className="title">{mode === "next" ? (row.next_title?.split(" · ")[0] ?? row.business_name) : row.business_name}</p>
      <div className="meta">
        <span><span className={`dot ${row.temperature ?? "cold"}`} />{mode === "next" ? row.business_name : contact}</span>
        <span className="pills">
          {unverified ? <span className="pill warn">اطلاعات تأییدنشده</span> : null}
          {!row.phone_norm ? <span className="pill warn">بدون تلفن</span> : null}
          <StatusBadge tone={row.closed_at || row.sales_stage === "lost" ? "neutral" : "info"}>{stage}</StatusBadge>
        </span>
      </div>
      {mode === "business" && row.next_title ? <div className="due">{nextLine}</div> : null}
      <div className="acts">
        {row.phone_norm ? (
          <button data-tour="crm:call" type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={() => onCall(row)} aria-label={`تماس با ${formatPhone(row.phone_norm)}`}>
            <Icon name="phone" size="sm" /> تماس
          </button>
        ) : (
          <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={() => onNavigate(row)} disabled={row.lat === null}>
            <Icon name="navigation" size="sm" /> مسیریابی
          </button>
        )}
        <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => onOpen(row)}>
        <Icon name="edit" size="md" />
        مشاهده و ویرایش</button>
        <RecordActions title={row.business_name} actions={actions} />
      </div>
    </article>
  );
}
