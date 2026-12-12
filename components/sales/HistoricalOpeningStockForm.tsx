"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import PersianDateField from "@/components/PersianDateField";
import KeypadField from "@/components/mobile/KeypadField";
import SmartPicker from "@/components/mobile/SmartPicker";
import { toNumber } from "@/lib/money";

type Item = { id: string; label: string };

export default function HistoricalOpeningStockForm({ products, facilities, batches }: { products: Item[]; facilities: Item[]; batches: (Item & { productId: number })[] }) {
  const router = useRouter();
  const [date, setDate] = useState("");
  const [productId, setProduct] = useState("");
  const [batchId, setBatch] = useState("");
  const [facilityId, setFacility] = useState("");
  const [quantity, setQuantity] = useState("");
  const [source, setSource] = useState("");
  const [retry, setRetry] = useState<{ key: string; body: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const body = JSON.stringify({ date, productId: Number(productId), batchId: batchId ? Number(batchId) : null, facilityId: Number(facilityId), quantity: toNumber(quantity), source });
    const key = retry?.body === body ? retry.key : crypto.randomUUID();
    setRetry({ key, body });
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/sales/stock/historical-opening", {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setMessage("موجودی آغازین ثبت شد");
      setQuantity("");
      setSource("");
      setRetry(null);
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ثبت انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">ثبت موجودی آغازین تاریخی</summary>
    <form onSubmit={save} className="grid gap-3">
      <p>برای اولین موجودی ثبت‌شدهٔ این کالا در این محل. مقدار فیزیکی را به واحد پایه وارد کنید. ارزش مالی از سند حسابداری جداگانه ثبت می‌شود.</p>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <SmartPicker scope="historical-opening-products" label="کالا" items={products} value={productId} onChange={value => { setProduct(value); setBatch(""); }} />
        <SmartPicker scope="historical-facility" label="محل موجودی" items={facilities} value={facilityId} onChange={setFacility} />
        <SmartPicker scope="historical-batches" label="سری ساخت" value={batchId} clearLabel="بدون سری ساخت"
          items={batches.filter(batch => batch.productId === Number(productId))} onChange={setBatch} />
        <PersianDateField value={date} onChange={setDate} ariaLabel="تاریخ موجودی آغازین" placeholder="تاریخ موجودی آغازین" required />
        <KeypadField label="مقدار آغازین (واحد پایه)" decimal value={quantity} onChange={setQuantity} />
        <label className="grid gap-1">منبع<input value={source} maxLength={500} required onChange={event => setSource(event.target.value)} /></label>
        <button className="btn primary touch self-end" type="submit">ثبت موجودی آغازین</button>
      </fieldset>
      <p role="status" className="m-0">{message}</p>
    </form>
  </details>;
}
