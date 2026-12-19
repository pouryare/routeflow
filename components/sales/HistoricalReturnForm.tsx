"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import { useRouter } from "next/navigation";
import KeypadField from "@/components/mobile/KeypadField";
import { toNumber } from "@/lib/money";
import PersianDateField from "@/components/PersianDateField";

export default function HistoricalReturnForm({ orderId, lines }: { orderId: number; lines: { id: number; label: string; remaining: number }[] }) {
  const router = useRouter();
  const draft = useBusinessFormDraft("historical-return.v1", String(orderId), () => ({
    mode: (lines.length ? "full" : "refund") as "full" | "partial" | "refund", amount: "", tax: "", payment: "", picked: {} as Record<number, string>, date: "", source: "",
  }));
  const [mode, setMode] = draft.field("mode");
  const [amount, setAmount] = draft.field("amount");
  const [tax, setTax] = draft.field("tax");
  const [payment, setPayment] = draft.field("payment");
  const [picked, setPicked] = draft.field("picked");
  const [date, setDate] = draft.field("date");
  const [source, setSource] = draft.field("source");
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const payload = mode === "refund" ? { date, source, paymentId: toNumber(payment), amount: toNumber(amount) } :
      { date, source, selection: mode === "partial" ? {
        creditToman: toNumber(amount), taxToman: tax ? toNumber(tax) : 0,
        lines: lines.filter(line => picked[line.id] && toNumber(picked[line.id]) !== 0)
          .map(line => ({ lineId: line.id, packs: toNumber(picked[line.id]) })),
      } : undefined };
    const body = JSON.stringify(payload);
    const revision = draft.revision();
    const key = revision ?? crypto.randomUUID();
    setBusy(true);
    setStatus("");
    try {
      const response = await fetch(`/api/sales/orders/${orderId}/historical-${mode === "refund" ? "refund" : "return"}`, {
        method: "POST", headers: { "Content-Type": "application/json", "Idempotency-Key": key }, body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setStatus(mode === "refund" ? "استرداد ثبت شد" : "برگشت ثبت شد");
      draft.clearSubmitted(revision);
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
