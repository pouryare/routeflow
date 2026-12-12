"use client";

import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PersianDateField from "@/components/PersianDateField";
import SmartPicker from "@/components/mobile/SmartPicker";
import { HISTORICAL_STAFF_KINDS } from "@/lib/historicalStaff";
import { faJalaliDate } from "@/lib/jalali";
import type { historicalStaffFor } from "@/lib/repo/historicalStaff";

export default function HistoricalStaffPanel({ userId, rows, canWrite }: {
  userId: number; rows: Awaited<ReturnType<typeof historicalStaffFor>>; canWrite: boolean;
}) {
  const router = useRouter();
  const [kind, setKind] = useState("employment");
  const [from, setFrom] = useState("");
  const [through, setThrough] = useState("");
  const [detail, setDetail] = useState("");
  const [source, setSource] = useState("");
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState("");
  const [retry, setRetry] = useState<{ body: string; key: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const body = JSON.stringify({ kind, from, through: through || null, detail, source });
    const key = retry?.body === body ? retry.key : crypto.randomUUID();
    setRetry({ body, key });
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch(`/api/admin/users/${userId}/historical-staff`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setStatus("سابقه ثبت شد");
      setDetail("");
      setSource("");
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "سابقه ثبت نشد");
    } finally {
      setBusy(false);
    }
  }

  if (!canWrite && rows.length === 0) return null;
  return <section className="card grid gap-3 p-3">
    <h2>سوابق تاریخی همکاری</h2>
    <ul className="grid gap-2">
      {rows.map(row => <li key={row.id}>
        <strong>{HISTORICAL_STAFF_KINDS[row.kind]} · {faJalaliDate(row.effective_from)}</strong>
        {row.effective_through && <> تا {faJalaliDate(row.effective_through)}</>}
        <div className="break-words">{row.detail} · {row.source}</div>
      </li>)}
    </ul>
    {canWrite && <details>
      <summary className="min-h-11 cursor-pointer">ثبت سابقهٔ تاریخی</summary>
      <form onSubmit={save} className="grid gap-3">
        <p>این سابقه در پروندهٔ همکار ثبت می‌شود و دسترسی‌های فعلی حساب را تغییر نمی‌دهد.</p>
        <SmartPicker scope="historical-staff-kind" label="نوع سابقه" value={kind} onChange={setKind}
          items={Object.entries(HISTORICAL_STAFF_KINDS).map(([id, label]) => ({ id, label }))} />
        <PersianDateField value={from} onChange={setFrom} required ariaLabel="تاریخ شروع" placeholder="تاریخ شروع" />
        <PersianDateField value={through} onChange={setThrough} ariaLabel="تاریخ پایان" placeholder="تاریخ پایان (اختیاری)" />
        <label className="grid gap-1">شرح<textarea value={detail} onChange={event => setDetail(event.target.value)} maxLength={1000} required /></label>
        <label className="grid gap-1">منبع<input value={source} onChange={event => setSource(event.target.value)} maxLength={500} required /></label>
        <button className="btn primary touch justify-self-start" disabled={busy || !from} type="submit"><Icon name="check" /> ثبت سابقه</button>
        <p role="status" className="m-0">{status}</p>
      </form>
    </details>}
  </section>;
}
