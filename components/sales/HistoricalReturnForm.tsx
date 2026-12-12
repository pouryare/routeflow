"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PersianDateField from "@/components/PersianDateField";

export default function HistoricalReturnForm({ orderId }: { orderId: number }) {
  const router = useRouter();
  const [date, setDate] = useState("");
  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<{ body: string; key: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const body = JSON.stringify({ date, source });
    const key = retry?.body === body ? retry.key : crypto.randomUUID();
    setRetry({ body, key });
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch(`/api/sales/orders/${orderId}/historical-return`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setStatus("برگشت ثبت شد");
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "ثبت برگشت انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">ثبت برگشت کامل تاریخی</summary>
    <form onSubmit={save} className="grid gap-3">
      <p className="m-0">همهٔ کالای تحویل‌شده به انبار و سری ساخت اولیه برمی‌گردد. وجه دریافت‌شده به اعتبار مشتری منتقل می‌شود.</p>
      <PersianDateField value={date} onChange={setDate} placeholder="تاریخ برگشت" ariaLabel="تاریخ برگشت" required />
      <label className="grid gap-1">منبع برگشت<input required value={source} onChange={event => setSource(event.target.value)} maxLength={500} /></label>
      <button type="submit" className="btn primary touch justify-self-start" disabled={busy || !date || !source.trim()}>ثبت برگشت کامل</button>
      <p role="status" className="m-0">{status}</p>
    </form>
  </details>;
}
