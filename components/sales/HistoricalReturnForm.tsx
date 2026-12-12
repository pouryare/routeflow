"use client";

import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import { useRouter } from "next/navigation";
import KeypadField from "@/components/mobile/KeypadField";
import { toNumber } from "@/lib/money";
import PersianDateField from "@/components/PersianDateField";

export default function HistoricalReturnForm({ orderId, lines }: { orderId: number; lines: { id: number; label: string; remaining: number }[] }) {
  const router = useRouter();
  const [mode, setMode] = useState<"full" | "partial" | "refund">(lines.length ? "full" : "refund");
  const [amount, setAmount] = useState("");
  const [tax, setTax] = useState("");
  const [payment, setPayment] = useState("");
  const [picked, setPicked] = useState<Record<number, string>>({});
  const [date, setDate] = useState("");
  const [source, setSource] = useState("");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<{ body: string; key: string } | null>(null);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const payload = mode === "refund" ? { date, source, paymentId: toNumber(payment), amount: toNumber(amount) } :
      { date, source, selection: mode === "partial" ? {
        creditToman: toNumber(amount), taxToman: tax ? toNumber(tax) : 0,
        lines: lines.filter(line => picked[line.id] && toNumber(picked[line.id]) !== 0)
          .map(line => ({ lineId: line.id, packs: toNumber(picked[line.id]) })),
      } : undefined };
    const body = JSON.stringify(payload);
    const key = retry?.body === body ? retry.key : crypto.randomUUID();
    setRetry({ body, key });
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch(`/api/sales/orders/${orderId}/historical-${mode === "refund" ? "refund" : "return"}`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setStatus(mode === "refund" ? "استرداد ثبت شد" : "برگشت ثبت شد");
      setPicked({});
      setSource("");
      router.refresh();
    } catch (error) {
      setStatus(error instanceof Error ? error.message : "ثبت برگشت انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">برگشت یا استرداد تاریخی</summary>
    <form onSubmit={save} className="grid gap-3">
      <fieldset className="flex flex-wrap gap-3">
        <legend>نوع ثبت</legend>
        {([{ id: "full", label: "برگشت همهٔ باقی‌مانده" }, { id: "partial", label: "برگشت بخشی از کالا" },
          { id: "refund", label: "استرداد نقدی از اعتبار مشتری" }] as const).map(option => <label className="flex min-h-11 items-center gap-2" key={option.id}>
          <input type="radio" checked={mode === option.id} disabled={!lines.length && option.id !== "refund"}
            onChange={() => { setMode(option.id); setAmount(""); setTax(""); }} />{option.label}
        </label>)}
      </fieldset>
      {mode === "partial" && <>
        {lines.map(line => <KeypadField key={line.id} label={`${line.label} · باقی‌مانده ${line.remaining.toLocaleString("fa-IR")} بسته`} decimal
          value={picked[line.id] ?? ""} onChange={value => setPicked(current => ({ ...current, [line.id]: value }))} />)}
        <KeypadField label="مبلغ برگشت با مالیات" unit="تومان" value={amount} onChange={setAmount} />
        <KeypadField label="مالیات برگشت" unit="تومان" value={tax} onChange={setTax} />
      </>}
      {mode === "refund" && <>
        <KeypadField label="شمارهٔ داخلی رسید دریافت" value={payment} onChange={setPayment} />
        <KeypadField label="مبلغ استرداد نقدی" unit="تومان" value={amount} onChange={setAmount} />
      </>}
      <PersianDateField value={date} onChange={setDate} placeholder="تاریخ برگشت" ariaLabel="تاریخ برگشت" required />
      <label className="grid gap-1">منبع برگشت<input required value={source} onChange={event => setSource(event.target.value)} maxLength={500} /></label>
      <button type="submit" className="btn primary touch justify-self-start" disabled={busy || !date || !source.trim() || (!lines.length && mode !== "refund")}><Icon name="check" /> {mode === "refund" ? "ثبت استرداد نقدی" : "ثبت برگشت کالا"}</button>
      <p role="status" className="m-0">{status}</p>
    </form>
  </details>;
}
