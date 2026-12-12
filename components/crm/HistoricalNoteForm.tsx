"use client";

import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import SmartPicker from "@/components/mobile/SmartPicker";
import { HISTORICAL_CUSTOMER_ACTIVITY } from "@/lib/historicalEntry";
import PersianDateField from "@/components/PersianDateField";

export default function HistoricalNoteForm({ customerId, onSaved }: { customerId: number; onSaved: () => void }) {
  const [kind, setKind] = useState("note");
  const [date, setDate] = useState("");
  const [note, setNote] = useState("");
  const [source, setSource] = useState("");
  const [observed, setObserved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retry, setRetry] = useState<{ payload: string; requestId: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const fields = { date, note, source, kind, dateBasis: observed ? "observed" : "occurred" };
    const payload = JSON.stringify(fields);
    const requestId = retry?.payload === payload ? retry.requestId : crypto.randomUUID();
    setRetry({ payload, requestId });
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/crm/businesses/${customerId}/timeline`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...fields, requestId }),
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setNote("");
      setSource("");
      setRetry(null);
      setMessage("یادداشت تاریخی ثبت شد");
      onSaved();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ثبت نشد");
    } finally {
      setBusy(false);
    }
  }

  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">ثبت فعالیت تاریخی</summary>
    <form onSubmit={save} className="grid gap-3">
      <fieldset disabled={busy} className="grid gap-3">
        <SmartPicker scope="historical-customer-activity" label="نوع فعالیت" value={kind} onChange={setKind}
          items={Object.entries(HISTORICAL_CUSTOMER_ACTIVITY).map(([id,label]) => ({ id, label }))} />
        <div>{observed ? "تاریخ مشاهده" : "تاریخ رویداد"}
          <PersianDateField value={date} onChange={setDate} required ariaLabel={observed ? "تاریخ مشاهده" : "تاریخ رویداد"} />
        </div>
        <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={observed} onChange={event => setObserved(event.target.checked)} />
          فقط تاریخ مشاهده مشخص است
        </label>
        <label className="grid gap-1">یادداشت<textarea required maxLength={2000} value={note} onChange={event => setNote(event.target.value)} /></label>
        <label className="grid gap-1">منبع<input required maxLength={500} value={source} onChange={event => setSource(event.target.value)} /></label>
        <button className="btn primary touch justify-self-start" type="submit"><Icon name="check" /> ثبت یادداشت تاریخی</button>
      </fieldset>
      <p role="status" className="m-0">{message}</p>
    </form>
  </details>;
}
