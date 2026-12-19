"use client";

import { Icon } from "@/components/meridian/Icon";

import { useBusinessFormDraft } from "@/lib/useFormDraft";
import { useState } from "react";
import { useRouter } from "next/navigation";
import PersianDateField from "@/components/PersianDateField";
import KeypadField from "@/components/mobile/KeypadField";
import SmartPicker from "@/components/mobile/SmartPicker";
import { toNumber } from "@/lib/money";

type Item = { id: string; label: string };

export default function HistoricalOpeningStockForm({ products, facilities, batches }: { products: Item[]; facilities: Item[]; batches: (Item & { productId: number })[] }) {
  const router = useRouter();
  const draft = useBusinessFormDraft("historical-stock.v1", "new", () => ({
    kind: "opening", destination: "", date: "", productId: "", batchId: "", facilityId: "", remove: false, quantity: "", source: "",
  }));
  const [kind, setKind] = draft.field("kind");
  const [destination, setDestination] = draft.field("destination");
  const [date, setDate] = draft.field("date");
  const [productId, setProduct] = draft.field("productId");
  const [batchId, setBatch] = draft.field("batchId");
  const [facilityId, setFacility] = draft.field("facilityId");
  const [remove, setRemove] = draft.field("remove");
  const [quantity, setQuantity] = draft.field("quantity");
  const [source, setSource] = draft.field("source");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(event: React.FormEvent) {
    event.preventDefault();
    const body = JSON.stringify({ date, kind, destinationId: kind === "transfer" ? Number(destination) : null, productId: Number(productId), batchId: batchId ? Number(batchId) : null, facilityId: Number(facilityId), quantity: kind === "adjustment" && remove && toNumber(quantity) !== null ? -Number(toNumber(quantity)) : toNumber(quantity), source });
    const revision = draft.revision();
    const key = revision ?? crypto.randomUUID();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(`/api/sales/stock/historical-${kind === "opening" ? "opening" : "movement"}`, {
        method: "POST",
        headers: { "Content-Type": "application/json", "Idempotency-Key": key },
        body,
      });
      if (!response.ok) throw new Error((await response.json()).error);
      setMessage("موجودی تاریخی ثبت شد");
      draft.clearSubmitted(revision, { kind, destination, date, productId, batchId, facilityId, remove, quantity: "", source: "" });
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ثبت انجام نشد");
    } finally {
      setBusy(false);
    }
  }

  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">ثبت موجودی و حرکت تاریخی انبار</summary>
    <form onSubmit={save} className="grid gap-3">
      <p>مقدار فیزیکی را به واحد پایه وارد کنید. ارزش مالی از سند حسابداری جداگانه ثبت می‌شود.</p>
      <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2">
        <SmartPicker scope="historical-movement-kind" label="نوع حرکت" value={kind} onChange={setKind} items={[
          { id: "opening", label: "موجودی آغازین" }, { id: "adjustment", label: "اصلاح با مقدار مثبت یا منفی" },
          { id: "count", label: "شمارش واقعی" }, { id: "sample", label: "خروج نمونه" },
          { id: "writeoff", label: "ضایعات یا انقضا" }, { id: "transfer", label: "انتقال بین محل‌ها" },
        ]} />
        <SmartPicker scope="historical-opening-products" label="کالا" items={products} value={productId} onChange={value => { setProduct(value); setBatch(""); }} />
        <SmartPicker scope="historical-facility" label="محل موجودی" items={facilities} value={facilityId} onChange={setFacility} />
        <SmartPicker scope="historical-batches" label="سری ساخت" value={batchId} clearLabel="بدون سری ساخت"
          items={batches.filter(batch => batch.productId === Number(productId))} onChange={setBatch} />
        {kind === "transfer" && <SmartPicker scope="historical-destination" label="محل مقصد"
          items={facilities.filter(site => site.id !== facilityId)} value={destination} onChange={setDestination} />}
        <PersianDateField value={date} onChange={setDate} ariaLabel="تاریخ موجودی آغازین" placeholder="تاریخ موجودی آغازین" required />
        {kind === "adjustment" && <label className="flex min-h-11 items-center gap-2">
          <input type="checkbox" checked={remove} onChange={event => setRemove(event.target.checked)} /> کاهش موجودی
        </label>}
        <KeypadField label="مقدار (واحد پایه)" decimal value={quantity} onChange={setQuantity} />
        <label className="grid gap-1">منبع<input value={source} maxLength={500} required onChange={event => setSource(event.target.value)} /></label>
        <button className="btn primary touch self-end" type="submit"><Icon name="check" /> ثبت موجودی تاریخی</button>
      </fieldset>
      <p role="status" className="m-0">{message}</p>
    </form>
  </details>;
}
