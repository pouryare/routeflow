"use client";

import RecordActions, { type RecordAction } from "@/components/RecordActions";
import FavouriteHeart from "@/components/FavouriteHeart";
import StatusBadge from "@/components/StatusBadge";
import { Icon } from "@/components/meridian/Icon";
import type { BusinessRow } from "@/lib/repo/crm/businesses";
import { faJalaliDate, faJalaliDateTime } from "@/lib/jalali";
import { outcomeLabel } from "@/lib/tasks/labels";
import { labelDue } from "@/lib/crm/due";
import { formatPhone } from "@/lib/crm/phone";
import {
  BUSINESS_TYPES, BUSINESS_TYPE_LABEL, CONTACT_ROLES, CONTACT_ROLE_LABEL, SALES_STAGES, SALES_STAGE_LABEL, isOneOf,
} from "@/lib/crm/vocab";

/** "next" mode is the pocket card (the task is the headline) for the follow-up views;
 *  "business" mode leads with the business, for browsing. Two buttons only: Call, Open. */
export default function BusinessCard({ row, mode, highlight, favourite, onFavourite, selected, onSelect, onCall, onOpen, onNavigate, onLogVisit, workReason, onLogCall, onSchedule }: {
  row: BusinessRow; mode: "next" | "business"; highlight: boolean; favourite: boolean; onFavourite: (row: BusinessRow) => void;
  /** Set while the list is in «انتخاب» mode: the heart gives way to a tick box. */
  selected?: boolean; onSelect?: (row: BusinessRow) => void;
  onCall: (row: BusinessRow) => void; onOpen: (row: BusinessRow) => void; onNavigate: (row: BusinessRow) => void;
  workReason?: string; onLogCall?: (row: BusinessRow) => void;
  onSchedule?: (row: BusinessRow) => void;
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
  if (onSchedule && row.phone_norm) actions.push({
    id: "follow-up", label: "زمان‌بندی پیگیری", icon: "calendar", run: () => onSchedule(row),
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
      <div className={`due${overdue ? " over" : ""}`}>{workReason ?? (mode === "next" ? nextLine : [type, row.area_label].filter(Boolean).join(" · "))}</div>
      <p className="title">{onSelect ? row.business_name : (
        <button type="button" className="crm-card__name" aria-label={`باز کردن: ${row.business_name}`} onClick={() => onOpen(row)}><Icon name="eye" size="sm" />{row.business_name}</button>
      )}</p>
      <div className="meta">
        <span><span className={`dot ${row.temperature ?? "cold"}`} />{contact}</span>
        <span className="pills">
          {unverified ? <span className="pill warn">اطلاعات تأییدنشده</span> : null}
          {!row.phone_norm ? <span className="pill warn">بدون تلفن</span> : null}
          <StatusBadge tone={row.closed_at || row.sales_stage === "lost" ? "neutral" : "info"}>{stage}</StatusBadge>
        </span>
      </div>
      <div className="crm-card__history">
        <span>آخرین خرید: {row.last_order_at ? faJalaliDate(row.last_order_at) : "تاریخ ثبت نشده"}</span>
        <span>آخرین تماس: {row.last_call_at ? [faJalaliDateTime(row.last_call_at), row.last_call_outcome && outcomeLabel(row.last_call_outcome)].filter(Boolean).join(" · ") : "ثبت نشده"}</span>
        {mode === "business" && row.next_title && <span>{nextLine}</span>}
      </div>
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
        {row.phone_norm && onLogCall && <button type="button" className="touch btn ghost" onClick={() => onLogCall(row)}>
          <Icon name="clipboard" size="sm" /> ثبت نتیجهٔ تماس
        </button>}
        <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => onOpen(row)}>
        <Icon name="edit" size="md" />
        مشاهده و ویرایش</button>
        <RecordActions title={row.business_name} actions={actions} />
      </div>
    </article>
  );
}
