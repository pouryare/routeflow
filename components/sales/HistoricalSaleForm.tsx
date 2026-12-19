"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { Icon } from "@/components/meridian/Icon";

import { useState } from "react";
import Link from "next/link";
import PersianDateField from "@/components/PersianDateField";
import KeypadField from "@/components/mobile/KeypadField";
import SmartPicker from "@/components/mobile/SmartPicker";
import type { historicalSaleOptions } from "@/lib/repo/historicalSales";
import { toNumber } from "@/lib/money";

type Item = { id: string; label: string };
type Line = { key: number; packaging: string; packs: string; delivered: string; batch: string; units: string; kg: string; price: string; cost: string };
const blankLine = (key: number): Line => ({ key, packaging: "", packs: "", delivered: "", batch: "", units: "", kg: "", price: "", cost: "" });
type Preview = { revenueToman: number; invoiceToman: number; taxToman: number; outstandingToman: number; costToman: number | null; kg: number; orderId?: number };

export default function HistoricalSaleForm({ customers, staff, facilities, packagings, batches }: {
  customers: Item[];
} & Awaited<ReturnType<typeof historicalSaleOptions>>) {
  const draft = useBusinessFormDraft("historical-sale.v1", "new", () => ({
    customer: "", facility: "", seller: "", driver: "", orderDate: "", deliveryDate: "", invoiceReference: "", source: "", tax: "", discount: "", lines: [blankLine(0)], paid: false, paymentDate: "", amount: "", method: "CARD_TO_CARD", reference: "",
  }));
  const [customer, setCustomer] = draft.field("customer");
  const [facility, setFacility] = draft.field("facility");
  const [seller, setSeller] = draft.field("seller");
  const [driver, setDriver] = draft.field("driver");
  const [orderDate, setOrderDate] = draft.field("orderDate");
  const [deliveryDate, setDeliveryDate] = draft.field("deliveryDate");
  const [invoiceReference, setInvoice] = draft.field("invoiceReference");
  const [source, setSource] = draft.field("source");
  const [tax, setTax] = draft.field("tax");
  const [discount, setDiscount] = draft.field("discount");
  const [lines, setLines] = draft.field("lines");
  const [paid, setPaid] = draft.field("paid");
  const [paymentDate, setPaymentDate] = draft.field("paymentDate");
  const [amount, setAmount] = draft.field("amount");
  const [method, setMethod] = draft.field("method");
  const [reference, setReference] = draft.field("reference");
  const [checked, setChecked] = useState<{ fingerprint: string; result: Preview } | null>(null);
  const [saved, setSaved] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const sale = {
    customerId: Number(customer), facilityId: Number(facility),
    salespersonId: seller ? Number(seller) : null, driverId: driver ? Number(driver) : null,
    orderDate, deliveryDate, invoiceReference, source, discountToman: discount ? toNumber(discount) : 0,
    taxToman: tax ? toNumber(tax) : undefined,
    lines: lines.map(line => ({
      productId: packagings.find(pack => pack.id === line.packaging)?.productId,
      packagingId: Number(line.packaging), packs: toNumber(line.packs),
      deliveredPacks: line.delivered ? toNumber(line.delivered) : undefined,
      batchId: line.batch ? Number(line.batch) : null, unitsPerPack: toNumber(line.units),
      kgPerUnit: toNumber(line.kg), priceToman: toNumber(line.price), costToman: toNumber(line.cost),
    })),
    payment: paid ? { date: paymentDate, amountToman: toNumber(amount), method, reference } : null,
  };
  const fingerprint = JSON.stringify(sale);
  const preview = checked?.fingerprint === fingerprint ? checked.result : null;

  async function submit(isPreview: boolean) {
    const revision = draft.revision();
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/sales/historical-sales", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(!isPreview ? { "Idempotency-Key": revision ?? crypto.randomUUID() } : {}) },
        body: JSON.stringify({ sale, preview: isPreview }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "ثبت فروش تاریخی انجام نشد");
      if (isPreview) setChecked({ fingerprint, result: data });
      else { draft.clearSubmitted(revision); setSaved(data.orderId); }
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "ارتباط برقرار نشد");
    } finally {
      setBusy(false);
    }
  }

  function downloadDraft() {
    const url = URL.createObjectURL(new Blob([JSON.stringify([sale], null, 2)], { type: "application/json" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "routeflow-historical-sale-draft.json";
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setMessage("پیش‌نویس دانلود شد. برای بررسی و ثبت، فایل را در بخش دستهٔ فروش تاریخی باز کنید.");
  }

  function updateLine(key: number, field: keyof Omit<Line, "key">, value: string) {
    setLines(current => current.map(line => line.key === key ? { ...line, ...(field === "packaging" ? { batch: "" } : {}), [field]: value } : line));
  }

  const fmt = (value: number) => value.toLocaleString("fa-IR");
  return <details className="card mb-3 p-3">
    <summary className="min-h-11 cursor-pointer">ثبت فروش و تحویل تاریخی</summary>
    {saved ? <div className="grid gap-2">
      <Link href={`/sales/orders/${saved}`}>مشاهدهٔ سفارش ثبت‌شده</Link>
      <button type="button" className="btn ghost touch justify-self-start" onClick={() => {
        setSaved(null); setChecked(null);
      }}><Icon name="plus" /> ثبت فروش دیگری</button>
    </div> : <form onSubmit={event => { event.preventDefault(); void submit(true); }} className="grid gap-3"
      ref={form => { if (form) form.inert = busy; }}>
      <p className="m-0">مبالغ واقعی فاکتور را به تومان وارد کنید. موجودی در پایان روز تحویل کسر می‌شود.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <SmartPicker scope="customers" label="مشتری" items={customers} value={customer} onChange={setCustomer} />
        <SmartPicker scope="historical-facility" label="محل خروج کالا" items={facilities} value={facility} onChange={setFacility} />
        <SmartPicker scope="historical-seller" label="فروشنده" items={staff} value={seller} onChange={setSeller} clearLabel="نامشخص" />
        <SmartPicker scope="historical-driver" label="تحویل‌دهنده" items={staff} value={driver} onChange={setDriver} clearLabel="نامشخص" />
        <PersianDateField ariaLabel="تاریخ سفارش" placeholder="تاریخ سفارش" value={orderDate} onChange={setOrderDate} required />
        <PersianDateField ariaLabel="تاریخ تحویل" placeholder="تاریخ تحویل" value={deliveryDate} onChange={setDeliveryDate} required />
        <label className="grid gap-1">شمارهٔ فاکتور یا شناسهٔ مدرک<input value={invoiceReference} maxLength={100} required onChange={event => setInvoice(event.target.value)} /></label>
        <label className="grid gap-1">منبع اطلاعات<input value={source} maxLength={500} required onChange={event => setSource(event.target.value)} /></label>
      </div>
      {lines.map(line => <fieldset className="grid gap-2 rounded border p-2 sm:grid-cols-2" key={line.key}>
        <legend>قلم فاکتور</legend>
        <SmartPicker scope="historical-packaging" label="کالا و بسته‌بندی" items={packagings} value={line.packaging} onChange={value => updateLine(line.key, "packaging", value)} />
        <KeypadField label="تعداد بستهٔ سفارش" decimal value={line.packs} onChange={value => updateLine(line.key, "packs", value)} />
        <KeypadField label="تعداد بستهٔ تحویل‌شده (خالی یعنی کامل)" decimal value={line.delivered} onChange={value => updateLine(line.key, "delivered", value)} />
        <SmartPicker scope="historical-batches" label="سری ساخت" value={line.batch} clearLabel="بدون سری ساخت"
          items={batches.filter(batch => batch.productId === packagings.find(pack => pack.id === line.packaging)?.productId)}
          onChange={value => updateLine(line.key, "batch", value)} />
        <KeypadField label="تعداد واحد پایه در هر بسته" decimal value={line.units} onChange={value => updateLine(line.key, "units", value)} />
        <KeypadField label="وزن هر واحد پایه" decimal unit="کیلوگرم" value={line.kg} onChange={value => updateLine(line.key, "kg", value)} />
        <KeypadField label="قیمت هر بسته" unit="تومان" value={line.price} onChange={value => updateLine(line.key, "price", value)} />
        <KeypadField label="بهای هر بسته (اختیاری)" unit="تومان" value={line.cost} onChange={value => updateLine(line.key, "cost", value)} />
        {lines.length > 1 && <button type="button" className="btn ghost touch" onClick={() => setLines(lines.filter(item => item.key !== line.key))}><Icon name="trash" /> حذف قلم</button>}
      </fieldset>)}
      <button type="button" className="btn ghost touch justify-self-start" disabled={lines.length >= 50} onClick={() => {
        setLines(current => [...current, blankLine(Math.max(-1, ...current.map(line => line.key)) + 1)]);
      }}><Icon name="plus" /> افزودن قلم</button>
      <KeypadField label="تخفیف کل" unit="تومان" value={discount} onChange={setDiscount} />
      <KeypadField label="مالیات منظورشده در مبلغ فاکتور (اختیاری)" unit="تومان" value={tax} onChange={setTax} />
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={paid} onChange={event => setPaid(event.target.checked)} /> رسید دریافت وجه دارم
      </label>
      {paid && <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend>دریافت وجه</legend>
        <PersianDateField ariaLabel="تاریخ دریافت" placeholder="تاریخ دریافت" value={paymentDate} onChange={setPaymentDate} required />
        <KeypadField label="مبلغ دریافت" unit="تومان" value={amount} onChange={setAmount} />
        <SmartPicker scope="historical-payment-method" label="روش دریافت" items={[{ id: "CARD_TO_CARD", label: "کارت به کارت" }, { id: "CASH", label: "نقد" }]} value={method} onChange={setMethod} />
        <label className="grid gap-1">شناسهٔ رسید<input value={reference} required maxLength={100} onChange={event => setReference(event.target.value)} /></label>
      </fieldset>}
      <p role="status" className="m-0">{message || (busy ? "در حال بررسی…" : "")}</p>
      {preview && <div className="rounded border p-3" aria-live="polite">
        <p>جمع فاکتور {fmt(preview.invoiceToman)} تومان · فروش خالص {fmt(preview.revenueToman)} تومان · مالیات {fmt(preview.taxToman)} تومان</p>
        <p>ماندهٔ این فاکتور {fmt(preview.outstandingToman)} تومان · خروج {fmt(preview.kg)} کیلوگرم</p>
        <p>بهای کالا {preview.costToman === null ? "نامشخص" : `${fmt(preview.costToman)} تومان`}</p>
        <button type="button" disabled={busy} className="btn primary touch" onClick={() => void submit(false)}><Icon name="check" /> ثبت فروش تاریخی</button>
      </div>}
      <button type="button" className="btn ghost touch justify-self-start" disabled={busy} onClick={downloadDraft}><Icon name="download" /> دانلود پیش‌نویس آفلاین</button>
      <button type="submit" disabled={busy} className="btn ghost touch justify-self-start"><Icon name="search" /> بررسی اثر ثبت</button>
    </form>}
  </details>;
}
