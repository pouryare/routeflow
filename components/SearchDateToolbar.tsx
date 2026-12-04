"use client";

import { useState } from "react";
import { FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import PersianDateField from "@/components/PersianDateField";

export type SearchDates = { q: string; from: string; to: string };

export default function SearchDateToolbar({ label, placeholder, query, maxLength, onApply }: {
  label: string;
  placeholder: string;
  query: SearchDates;
  maxLength: number;
  onApply: (query: SearchDates) => void;
}) {
  const [draft, setDraft] = useState(query);
  const reversed = Boolean(draft.from && draft.to && draft.from > draft.to);
  return (
    <form role="search" aria-label={label} className="search-date-toolbar" onSubmit={(event) => {
      event.preventDefault();
      if (!reversed) onApply({ ...draft, q: draft.q.trim() });
    }}>
      <FieldInput aria-label={label} placeholder={placeholder} inputMode="search" maxLength={maxLength}
        value={draft.q} onChange={(event) => setDraft({ ...draft, q: event.target.value })} />
      <div className="search-date-toolbar__dates">
        <PersianDateField value={draft.from} ariaLabel="از تاریخ" placeholder="از تاریخ" onChange={(from) => setDraft({ ...draft, from })} />
        <PersianDateField value={draft.to} ariaLabel="تا تاریخ" placeholder="تا تاریخ" onChange={(to) => setDraft({ ...draft, to })} />
      </div>
      <button type="submit" className="btn solid touch" disabled={reversed}><Icon name="search" size="sm" /> اعمال جستجو</button>
      {reversed && <p className="search-date-toolbar__error" role="alert">تاریخ پایان باید هم‌زمان یا بعد از تاریخ آغاز باشد.</p>}
    </form>
  );
}
