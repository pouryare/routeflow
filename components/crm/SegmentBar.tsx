"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import BottomSheet from "@/components/mobile/BottomSheet";
import { FieldInput } from "@/components/FieldInput";
import { GoButton } from "@/components/tapflow/Answer";
import { Icon } from "@/components/meridian/Icon";
import { allOf, condLabel, parseTyped } from "@/lib/filterSpec";
import { CUSTOMER_FILTER_MENU } from "@/lib/customerFilterMenu";
import type { CrmView } from "@/lib/repo/crm/businesses";
import { friendlyError } from "@/lib/userMessage";

const CHIP = "inline-flex min-h-[44px] items-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-[length:var(--text-sm)]";

/** A17 + FB36 under the customers search: the typed filters as chips («شهر:تهران روز_از_خرید>30»), the company's saved segments to tap, and a way to save the typed filter as a segment. */
export interface CrmSegmentOption { id: number; name: string; crmView?: CrmView; crmSearch?: string }
const QUICK_FILTERS = [
  { label: "مسئول: خودم", token: "مسئول:من" },
  { label: "بیش از ۳۰ روز از خرید", token: "روز_از_خرید>30" },
  { label: "بدون تلفن", token: "تلفن:خالی" },
];

export default function SegmentBar({ q, view, viewLabel, onQuery, segments, segmentId, onSegment, canSave, canShare }: {
  q: string; view: CrmView; viewLabel: string; onQuery: (value: string) => void;
  segments: CrmSegmentOption[]; segmentId: number | null; onSegment: (segment: CrmSegmentOption | null) => void; canSave: boolean; canShare: boolean;
}) {
  const router = useRouter();
  const { conds: typed, rest } = parseTyped(q, CUSTOMER_FILTER_MENU);
  const tokens = q.trim().split(/\s+/).filter(Boolean);
  const [open, setOpen] = useState(false);
  const [share, setShare] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  async function save() {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/crm/segments", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, spec: allOf(typed), view, search: rest, query: q, personal: !share }) }).catch(() => null);
    const j = ((await res?.json().catch(() => ({}))) ?? {}) as { error?: string };
    setBusy(false);
    if (res?.ok) { setOpen(false); setName(""); router.refresh(); } else setError(friendlyError(j.error, "ذخیره نشد؛ دوباره تلاش کنید"));
  }
  return (
    <div className="flex flex-wrap items-center gap-[var(--space-2)]" dir="rtl" data-tour="crm:segments">
      {QUICK_FILTERS.map(({ token, label }) => <button type="button" key={token} className={CHIP}
        aria-pressed={tokens.includes(token)} onClick={() => onQuery((tokens.includes(token)
          ? tokens.filter((part) => part !== token) : [...tokens, token]).join(" "))}><Icon name="filter" size="sm" /> {label}</button>)}
      {typed.map((c, i) => <span key={i} className={CHIP}><Icon name="filter" size="sm" />{condLabel(c, CUSTOMER_FILTER_MENU)}</span>)}
      {canSave && segmentId === null ? <button type="button" className={CHIP} onClick={() => setOpen(true)}><Icon name="save" size="sm" />ذخیره به‌عنوان بخش</button> : null}
      {segments.map((s) => (
        <button key={s.id} type="button" aria-pressed={segmentId === s.id} className={CHIP} onClick={() => onSegment(segmentId === s.id ? null : s)}>
          <Icon name={segmentId === s.id ? "check" : "users"} size="sm" />{s.name}{s.id < 0 ? " · شخصی" : ""}
        </button>
      ))}
      {open ? (
        <BottomSheet open title="ذخیرهٔ بخش مشتریان" onClose={() => setOpen(false)} closeLabel="بستن">
          <div className="flex flex-col gap-[var(--space-3)]" dir="rtl">
            <p className="m-0 text-[length:var(--text-sm)]">{[viewLabel, rest, ...typed.map((c) => condLabel(c, CUSTOMER_FILTER_MENU))].filter(Boolean).join(" · ")}</p>
            <FieldInput value={name} onChange={(e) => setName(e.target.value)} aria-label="نام بخش" placeholder="نام بخش، مثلاً «تهرانی‌های ساکت»" />
            {canShare && <button type="button" className={CHIP} aria-pressed={share} onClick={() => setShare((value) => !value)}>
              <Icon name={share ? "building" : "user"} size="sm" />
              {share ? "برای شرکت ذخیره می‌شود" : "برای من ذخیره می‌شود"}
            </button>}
            {error ? <p className="m-0 text-[length:var(--text-sm)]" style={{ color: "var(--danger)" }}>{error}</p> : null}
            <GoButton icon="save" isDisabled={busy || name.trim() === ""} onPress={() => void save()}>ذخیره</GoButton>
          </div>
        </BottomSheet>
      ) : null}
    </div>
  );
}
