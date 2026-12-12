"use client";

import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import Link from "next/link";

type Outcome = {
  invoiceReference: string;
  invoiceToman: number;
  outstandingToman: number;
  taxToman: number;
  kg: number;
  orderId?: number;
};

export default function HistoricalSaleBatchForm() {
  const [sales, setSales] = useState<unknown[]>([]);
  const [name, setName] = useState("");
  const [preview, setPreview] = useState<Outcome[] | null>(null);
  const [posted, setPosted] = useState<Outcome[] | null>(null);
  const [key, setKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function load(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    setSales([]);
    setPreview(null);
    setPosted(null);
    setName("");
    setMessage("");
    try {
      if (file.size > 512 * 1024) throw new Error();
      const content: unknown = JSON.parse(await file.text());
      if (!Array.isArray(content) || content.length < 1 || content.length > 25) throw new Error();
      setSales(content);
      setKey(crypto.randomUUID());
      setName(file.name);
    } catch {
      setMessage("فایل JSON نامعتبر است یا بیش از ۲۵ فروش دارد");
    } finally {
      setBusy(false);
    }
  }

  async function submit(isPreview: boolean) {
    setBusy(true);
    setMessage("");
    if (isPreview) setPreview(null);
    try {
      const response = await fetch("/api/sales/historical-sales", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(isPreview ? {} : { "Idempotency-Key": key }) },
        body: JSON.stringify({ sales, preview: isPreview }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "ثبت دسته انجام نشد");
      if (isPreview) setPreview(result.outcomes);
      else setPosted(result.outcomes);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ارتباط برقرار نشد");
    } finally {
      setBusy(false);
    }
  }

  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">بررسی دستهٔ فروش تاریخی</summary>
    <div className="grid gap-3">
      <label className="grid gap-1">فایل JSON فروش‌های آماده (تا ۲۵ فروش)
        <input type="file" accept=".json,application/json" disabled={busy} onChange={event => {
          const file = event.target.files?.[0];
          event.target.value = "";
          void load(file);
        }} />
      </label>
      {name && <p className="m-0 break-all">{name} · {sales.length.toLocaleString("fa-IR")} فروش</p>}
      {sales.length > 0 && !posted && <button type="button" className="btn ghost touch justify-self-start" disabled={busy}
        onClick={() => void submit(true)}><Icon name="search" /> بررسی موجودی و مبالغ دسته</button>}
      {(posted ?? preview) && <ul className="grid gap-1">
        {(posted ?? preview)?.map((outcome, index) => <li key={index}>
          {outcome.orderId ? <Link href={`/sales/orders/${outcome.orderId}`}>{outcome.invoiceReference}</Link> : outcome.invoiceReference}
          {" · "}{outcome.invoiceToman.toLocaleString("fa-IR")} تومان
          {" · مالیات "}{outcome.taxToman.toLocaleString("fa-IR")}
          {" · مانده "}{outcome.outstandingToman.toLocaleString("fa-IR")}
          {" · "}{outcome.kg.toLocaleString("fa-IR")} کیلوگرم
        </li>)}
      </ul>}
      {preview && !posted && <button className="btn primary touch justify-self-start" disabled={busy} type="button"
        onClick={() => void submit(false)}><Icon name="check" /> ثبت تمام فروش‌های دسته</button>}
      <p role="status" className="m-0">{busy ? "در حال بررسی…" : posted ? "دسته ثبت شد" : message}</p>
    </div>
  </details>;
}
