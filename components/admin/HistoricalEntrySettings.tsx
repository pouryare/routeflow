"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import SectionHead from "@/components/meridian/SectionHead";
import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import ToggleSwitch from "@/components/ToggleSwitch";
import PersianDateField from "@/components/PersianDateField";
import { HISTORICAL_ENTRY_ROLES, type HistoricalEntryPolicy } from "@/lib/historicalEntry";
import { ROLE_LABEL } from "@/lib/roles";

export default function HistoricalEntrySettings({ initial }: { initial: HistoricalEntryPolicy }) {
  const draft = useBusinessFormDraft("historical-settings.v1", "company", () => ({
    policy: initial,
  }));
  const [policy, setPolicy] = draft.field("policy");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/historical-entry", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(policy),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      draft.clearSubmitted(revision, { policy });
      setMessage("تنظیمات ثبت تاریخی ذخیره شد");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ذخیره نشد");
    } finally {
      setBusy(false);
    }
  }

  return <form className="card mb-3 grid gap-3 p-3" onSubmit={save}>
    <SectionHead title="ثبت سوابق تاریخی شرکت" />
    <fieldset className="grid gap-3" disabled={busy}>
      <div className="flex items-center gap-2">
        <ToggleSwitch on={policy.enabled} onChange={() => setPolicy({ ...policy, enabled: !policy.enabled })} label="اجازهٔ ثبت تاریخی" disabled={busy} />
        <span>اجازهٔ ثبت تاریخی</span>
      </div>
      {policy.enabled && <>
        <fieldset className="flex flex-wrap gap-3">
          <legend>نقش‌های مجاز</legend>
          {HISTORICAL_ENTRY_ROLES.map(role => <label key={role} className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={policy.roles.includes(role)} onChange={(event) => {
              const roles = event.target.checked ? [...policy.roles, role] : policy.roles.filter(value => value !== role);
              setPolicy({ ...policy, roles });
            }} />
            {ROLE_LABEL[role]}
          </label>)}
        </fieldset>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>از تاریخ (اختیاری)<PersianDateField value={policy.from ?? ""} onChange={from => setPolicy({ ...policy, from: from || null })} ariaLabel="از تاریخ" /></div>
          <div>تا تاریخ (اختیاری)<PersianDateField value={policy.through ?? ""} onChange={through => setPolicy({ ...policy, through: through || null })} ariaLabel="تا تاریخ" /></div>
        </div>
      </>}
      <button className="btn primary touch justify-self-start" type="submit"><Icon name="save" /> ذخیرهٔ تنظیمات</button>
    </fieldset>
    <p role="status" className="m-0">{message}</p>
  </form>;
}
