"use client";

import { useCallback, useState, type FormEvent } from "react";
import { FieldInput } from "@/components/FieldInput";
import { Icon } from "@/components/meridian/Icon";
import SectionHead from "@/components/meridian/SectionHead";
import PersianDateField from "@/components/PersianDateField";
import KeypadField from "@/components/mobile/KeypadField";
import SmartPicker from "@/components/mobile/SmartPicker";
import { faNum } from "@/lib/format";
import { faJalaliDateTime } from "@/lib/jalali";
import { openingEntry } from "@/lib/launch/inputs";
import type { launchWorkspace } from "@/lib/repo/launchWorkspace";
import { toNumber } from "@/lib/money";
import { useBusinessFormDraft } from "@/lib/useFormDraft";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import LaunchWorkbook from "./LaunchWorkbook";

const ENDPOINT = "/api/work/launch";
type Workspace = Awaited<ReturnType<typeof launchWorkspace>>;
type Book = Extract<Workspace, { setup: NonNullable<Workspace["setup"]> }>;
type Save = (payload: object) => Promise<boolean>;

const balanceKinds = [
  { id: "unknown", label: "بررسی نشده" }, { id: "settled", label: "تسویه" },
  { id: "debt", label: "بدهی مشتری" }, { id: "credit", label: "پیش‌پرداخت یا بستانکاری مشتری" },
];
const currencies = [{ id: "toman", label: "تومان" }, { id: "rial", label: "ریال" }];

function OpeningForm({ book, stock, save }: { book: Book; stock: boolean; save: Save }) {
  const draft = useBusinessFormDraft("opening-entry.v1", `${book.setup.id}:${stock ? "stock" : "customer"}`, () => ({
    customer: "", facility: "", product: "", kind: "", amount: "", currency: "toman", method: "units", packaging: "", countedAt: "", note: "",
  }));
  const [customer,setCustomer] = draft.field("customer");
  const [facility,setFacility] = draft.field("facility");
  const [product,setProduct] = draft.field("product");
  const [kind,setKind] = draft.field("kind");
  const [amount,setAmount] = draft.field("amount");
  const [currency,setCurrency] = draft.field("currency");
  const [method,setMethod] = draft.field("method");
  const [packaging,setPackaging] = draft.field("packaging");
  const [countedAt,setCountedAt] = draft.field("countedAt");
  const [note,setNote] = draft.field("note");
  const [message,setMessage] = useState("");
  const withAmount = stock || kind === "credit" || kind === "debt";

  async function submit(event: FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    const id = revision ?? crypto.randomUUID();
    const body = { action: book.setup.activatedAt ? "active-entry" : "entry", setupId: book.setup.id, id, kind: stock ? "stock" : kind, customerId: Number(customer),
      facilityId: Number(facility), productId: Number(product), method, packagingId: Number(packaging), countedAt, note,
      amount: withAmount ? amount : undefined, currency };
    if (!openingEntry(body)) { setMessage("مقدار، تاریخ و موارد انتخابی را بررسی کنید"); return; }
    setMessage("");
    if (await save(body)) draft.clearSubmitted(revision);
  }

  return <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
    {stock ? <>
      <SmartPicker scope="launch-facility" label="محل شمارش" value={facility} onChange={id => { setFacility(id); setAmount(""); }}
        items={book.facilities} />
      <SmartPicker scope="launch-product" label="کالا" value={product} onChange={id => { setProduct(id); setAmount(""); setPackaging(""); }}
        items={book.products.filter(row => book.setup.activatedAt || book.setup.products.includes(Number(row.id)))} />
      <SmartPicker scope="launch-measure" label="واحد شمارش" value={method} onChange={id => { setMethod(id); setAmount(""); }}
        items={[{ id: "units", label: "واحد پایه" },{ id: "kg", label: "کیلوگرم" },{ id: "packages", label: "بسته‌بندی" }]} />
      {method === "packages" && <SmartPicker scope="launch-packaging" label="بسته‌بندی" value={packaging}
        onChange={setPackaging} items={book.packaging.filter(row => row.productId === product)} />}
    </> : <>
      <SmartPicker scope="launch-customer" label="مشتری" value={customer} onChange={setCustomer} items={book.customers} />
      <SmartPicker scope="launch-balance" label="وضعیت مانده" value={kind} onChange={setKind} items={balanceKinds} />
      {withAmount && <SmartPicker scope="launch-money" label="واحد پول" value={currency} onChange={setCurrency} items={currencies} />}
    </>}
    {withAmount && <KeypadField label={stock ? "مقدار شمارش" : "مبلغ آغاز دوره"} value={amount} decimal={stock && method !== "packages"}
      onChange={value => { setAmount(value); if (stock) setCountedAt(new Date().toISOString()); }} />}
    <FieldInput aria-label="توضیح" placeholder="توضیح یا منبع رقم" value={note} maxLength={1000} onChange={event => setNote(event.target.value)} />
    <button className="btn primary touch justify-self-start" type="submit"><Icon name="save" /> {book.setup.activatedAt ? "ثبت مانده آغاز دوره" : "ذخیره در پیش‌نویس دوره"}</button>
    {message && <p role="status" className="m-0">{message}</p>}
  </form>;
}

function Selection({ book, kind, save }: { book: Book; kind: "customers" | "products"; save: Save }) {
  const selected = book.setup[kind] ?? [];
  const draft = useBusinessFormDraft(`launch-verified-${kind}.v1`, book.setup.id, () => ({ ids: selected.map(String) }));
  const [ids,setIds] = draft.field("ids");
  const customer = kind === "customers";
  async function submit(event: FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    if (await save({ action: kind, setupId: book.setup.id, ids: ids.map(Number) })) draft.clearSubmitted(revision,{ ids });
  }
  return <form onSubmit={submit} className="grid gap-2">
    <SmartPicker scope={`launch-verified-${kind}`} label={customer ? "مشتریان بررسی‌شده" : "کالاهای دوره جدید"}
      items={book[kind]} value="" multiple={ids}
      onChange={id => setIds(previous => previous.includes(id) ? previous.filter(value => value !== id) : [...previous,id])} />
    <span>{faNum(ids.length)} انتخاب شده</span>
    <button className="btn ghost touch justify-self-start" type="submit"><Icon name="check" />
      {customer && !ids.length ? "تأیید شروع بدون مشتری قبلی" : "ذخیره فهرست"}
    </button>
  </form>;
}

function Assignment({ book, save }: { book: Book; save: Save }) {
  const draft = useBusinessFormDraft("launch-assignment.v1",book.setup.id,() => ({ target: "customer", targetId: "", assignee: "" }));
  const [target,setTarget] = draft.field("target");
  const [targetId,setTargetId] = draft.field("targetId");
  const [assignee,setAssignee] = draft.field("assignee");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    if (await save({ action:"assign",setupId:book.setup.id,target,targetId:Number(targetId),assignee:assignee ? Number(assignee) : null })) {
      draft.clearSubmitted(revision);
    }
  }
  return <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
    <SmartPicker scope="launch-assignment-kind" label="نوع کار" value={target} onChange={id => { setTarget(id); setTargetId(""); }}
      items={[{ id:"customer", label:"مانده مشتری" },{ id:"facility", label:"موجودی انبار" }]} />
    <SmartPicker scope="launch-assignment-target" label="مشتری یا انبار" items={target === "customer" ? book.customers : book.facilities}
      value={targetId} onChange={setTargetId} />
    <SmartPicker scope="launch-assignee" label="همکار مسئول" items={book.staff} value={assignee} onChange={setAssignee} clearLabel="بدون مسئول" />
    <button type="submit" className="btn ghost touch" disabled={!targetId}><Icon name="save" /> ذخیره واگذاری</button>
  </form>;
}

function CashOpening({book,save}: {book:Book;save:Save}) {
  const [key,setKey] = useState("");
  const [amount,setAmount] = useState("");
  return <form className="grid gap-2" onSubmit={async event => {
    event.preventDefault();
    const value = toNumber(amount);
    if (value!==null && await save({action:"cash-opening",setupId:book.setup.id,key,amount:value})) {
      setKey(""); setAmount("");
    }
  }}>
    <SmartPicker scope="launch-cash" label="صندوق یا حساب بانکی" items={book.cash} value={key}
      onChange={id => {setKey(id);setAmount(String(book.cash.find(row => row.id===id)?.amount ?? 0));}} />
    <FieldInput aria-label="مانده به تومان" inputMode="decimal" value={amount} onChange={event => setAmount(event.target.value)} />
    <button type="submit" className="btn primary touch" disabled={!key || !amount}><Icon name="save" /> ثبت مانده صندوق یا بانک</button>
  </form>;
}

function EarlierPeriod({book,save}: {book:Book;save:Save}) {
  const [day,setDay] = useState("");
  const extension = book.extension;
  if (extension) return <div className="grid gap-2">
    <p>بازسازی از {faJalaliDateTime(extension.from)} تا آغاز {faJalaliDateTime(extension.through)} در جریان است.
      مانده آغاز دوره را اصلاح و گردش‌های گذشته را ثبت کنید.</p>
    {extension.differences.length > 0 ? <ul className="grid gap-1 max-h-80 overflow-auto">
      {extension.differences.map(item => {
        const [facility,product] = item.id.split(":");
        const label = item.kind === "cash" ? book.cash.find(row => row.id===item.id)?.label : item.kind === "customer" ? book.customers.find(row => row.id===item.id)?.label
          : [book.facilities.find(row => row.id===facility)?.label, book.products.find(row => row.id===product)?.label].filter(Boolean).join(" · ");
        return <li key={item.kind+item.id}>{label || item.id} · انتظار {faNum(item.expected)} · محاسبه {faNum(item.actual)}</li>;
      })}
    </ul> : <p>مانده‌ها و موجودی با آغاز دوره بعد تطبیق دارند.</p>}
    <button type="button" className="btn primary touch" disabled={extension.differences.length>0}
      onClick={() => void save({action:"complete-extension",setupId:book.setup.id})}><Icon name="check" /> تأیید تطبیق دوره</button>
  </div>;
  return <form className="grid gap-2" onSubmit={async event => {
    event.preventDefault();
    if (await save({action:"extend",setupId:book.setup.id,day})) setDay("");
  }}>
    <p>مانده‌های فعلی به تاریخ جدید منتقل می‌شوند. پس از اصلاح مانده و ورود گردش‌ها، اختلاف با شروع قبلی را تطبیق دهید.</p>
    <PersianDateField ariaLabel="تاریخ آغاز قدیمی‌تر" placeholder="تاریخ آغاز قدیمی‌تر" value={day} onChange={setDay} />
    <button type="submit" className="btn primary touch" disabled={!day}><Icon name="plus" /> گسترش دوره به گذشته</button>
  </form>;
}

function Correction({ book, save }: { book: Book; save: Save }) {
  const draft = useBusinessFormDraft("opening-correction.v1",book.setup.id,() => ({ entry:"", value:"", reason:"" }));
  const [entry,setEntry] = draft.field("entry");
  const [value,setValue] = draft.field("value");
  const [reason,setReason] = draft.field("reason");
  async function submit(event: FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    const corrected = toNumber(value);
    if (!revision || !entry || corrected === null || reason.trim().length < 3) return;
    if (await save({ action:"correct",setupId:book.setup.id,id:revision,openingId:entry,value:corrected,reason })) {
      draft.clearSubmitted(revision);
    }
  }
  return <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
    <SmartPicker scope="launch-correction-target" label="ردیف اول دوره" items={book.entries} value={entry} onChange={setEntry} />
    <FieldInput inputMode="decimal" aria-label="مقدار صحیح اول دوره" value={value} onChange={e => setValue(e.target.value)}
      placeholder="واحد پایه یا تومان · بستانکاری منفی" />
    <FieldInput aria-label="دلیل اصلاح" placeholder="دلیل اصلاح" value={reason} maxLength={1000} onChange={e => setReason(e.target.value)} />
    <button type="submit" className="btn primary touch" disabled={!entry || !value || reason.trim().length < 3}><Icon name="edit" /> ثبت اصلاح</button>
  </form>;
}

function Archive({ book }: { book: Book }) {
  const [kind,setKind] = useState("");
  const [query,setQuery] = useState("");
  const [rows,setRows] = useState<{ id:string; data:Record<string,unknown> }[]>([]);
  const [next,setNext] = useState<string | null>(null);
  const [message,setMessage] = useState("");
  async function load(after = "") {
    setMessage("");
    const p = new URLSearchParams({ setupId:book.setup.id,archiveKind:kind,query,after });
    const response = await fetch(`${ENDPOINT}?${p}`,{ cache:"no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (!response?.ok || !result?.ok) { setMessage("بایگانی دریافت نشد"); return; }
    setRows(result.rows);
    setNext(result.next ?? null);
    if (!result.rows.length) setMessage("رکوردی پیدا نشد");
  }
  return <div className="grid gap-2">
    <SmartPicker scope="launch-archive" label="نوع سابقه" items={book.archive.map(row => ({ id:row.id,label:`${row.id} · ${faNum(row.count)}` }))}
      value={kind} onChange={id => { setKind(id); setRows([]); setNext(null); }} />
    <FieldInput aria-label="جستجو در بایگانی" placeholder="نام، شناسه یا متن" value={query} maxLength={120}
      onChange={e => { setQuery(e.target.value); setNext(null); }} />
    <button type="button" className="btn ghost touch justify-self-start" disabled={!kind} onClick={() => void load()}><Icon name="search" /> جستجو</button>
    {message && <p role="status">{message}</p>}
    {rows.map(row => <details key={row.id}><summary className="min-h-11">رکورد {row.id}</summary>
      <pre className="max-h-72 overflow-auto text-xs" dir="ltr">{JSON.stringify(row.data,null,2)}</pre>
    </details>)}
    {next && <button type="button" className="btn ghost touch" onClick={() => void load(next)}><Icon name="arrow-left" /> صفحه بعد</button>}
  </div>;
}

export default function LaunchCenter({ owner = false, staging = false }: { owner?: boolean; staging?: boolean }) {
  const [data,setData] = useState<Workspace | null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [rehearsed,setRehearsed] = useState<number | null>(null);
  const draft = useBusinessFormDraft("launch-start.v1","new",() => ({ day:"" }));
  const [day,setDay] = draft.field("day");
  const load = useCallback(async () => {
    const response = await fetch(ENDPOINT,{ cache:"no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (response?.ok && result?.ok) setData(result);
    else if (owner) setMessage("اطلاعات شروع دوره دریافت نشد");
  },[owner]);
  useRunAfterMount(load);

  async function save(body: object) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(ENDPOINT,{ method:"POST",headers:{ "Content-Type":"application/json" },body:JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) { setMessage(friendlyError(result?.error,"ثبت انجام نشد")); return false; }
      if (result.result) setMessage(`بایگانی ${faNum(result.result.archiveRecords)} رکورد · موجودی ${faNum(result.result.stockRows)} · مانده ${faNum(result.result.customerRows)}`);
      else setMessage("ذخیره شد");
      await load();
      return true;
    } catch { setMessage("ثبت انجام نشد"); return false; }
    finally { setBusy(false); }
  }

  const book = data?.setup ? data as Book : null;
  if (!owner && (!book || book.setup.activatedAt || (!book.customers.length && !book.facilities.length))) return null;
  const setup = book?.setup;
  return <section className="card mb-4 grid gap-3 p-4">
    <SectionHead title={owner ? "مرکز شروع دوره عملیاتی" : "شمارش و مانده‌های واگذارشده"} />
    <fieldset disabled={busy} className="grid gap-4">
      {owner && data && !setup && <form className="grid gap-2 sm:grid-cols-2" onSubmit={async e => {
        e.preventDefault();
        const revision = draft.revision();
        if (await save({ action:"start",day })) draft.clearSubmitted(revision);
      }}>
        <PersianDateField ariaLabel="روز شروع دوره" placeholder="روز شروع دوره" value={day} onChange={setDay} />
        <button type="submit" className="btn primary touch" disabled={!day}><Icon name="plus" /> ایجاد پیش‌نویس دوره</button>
      </form>}
      {book && setup && <>
        <p className="m-0">شروع {faJalaliDateTime(new Date(setup.cutoverAt).toISOString())} · نسخه {faNum(setup.revision)}</p>
        {!setup.activatedAt ? <>
          {owner && <>
            <Selection key={`${setup.id}:customers`} book={book} kind="customers" save={save} />
            <Selection key={`${setup.id}:products`} book={book} kind="products" save={save} />
            <details><summary className="min-h-11">واگذاری ورود مانده و شمارش</summary>
              <Assignment book={book} save={save} />
              <ul>{book.assignments.map(row => <li key={row.id}>{row.label} · {row.assignee}</li>)}</ul>
            </details>
            <LaunchWorkbook setupId={setup.id} onStaged={load} />
          </>}
          {book.customers.length > 0 && <details><summary className="min-h-11">ثبت مانده مشتری</summary><OpeningForm book={book} stock={false} save={save} /></details>}
          {book.facilities.length > 0 && <details><summary className="min-h-11">ثبت شمارش فیزیکی</summary><OpeningForm book={book} stock save={save} /></details>}
          {owner && <div className="flex flex-wrap gap-2">
            {setup.approvedAt
              ? <p>نسخه فعلی تأیید شده است</p>
              : <button type="button" className="btn primary touch" onClick={() => void save({ action:"approve",setupId:setup.id,revision:setup.revision })}><Icon name="check" /> تأیید نسخه فعلی</button>}
            {setup.approvedAt && staging && <button type="button" className="btn ghost touch" onClick={async () => {
              if (await save({ action:"rehearse",setupId:setup.id,revision:setup.revision })) setRehearsed(setup.revision);
            }}><Icon name="refresh" /> تمرین برگشت‌پذیر در آزمایشگاه</button>}
            {setup.approvedAt && staging && rehearsed === setup.revision && <button type="button" className="btn primary touch" onClick={() =>
              void save({ action:"activate",setupId:setup.id,revision:setup.revision,confirmSetupId:setup.id })}><Icon name="check" /> فعال‌سازی دوره آزمایشی</button>}
          </div>}
        </> : owner && <>
          <details open={!!book.extension}><summary className="min-h-11">گسترش دوره به گذشته و تطبیق</summary><EarlierPeriod book={book} save={save} /></details>
          <details><summary className="min-h-11">مانده صندوق و بانک</summary><CashOpening book={book} save={save} /></details>
          <details><summary className="min-h-11">ثبت مانده مشتری جدید</summary><OpeningForm book={book} stock={false} save={save} /></details>
          <details><summary className="min-h-11">ثبت موجودی آغازین کالای جدید</summary><OpeningForm book={book} stock save={save} /></details>
          <details><summary className="min-h-11">اصلاح مانده و موجودی آغاز دوره</summary><Correction book={book} save={save} /></details>
          <details><summary className="min-h-11">بایگانی فقط‌خواندنی دوره قبلی</summary><Archive book={book} /></details>
        </>}
        <details><summary className="min-h-11">ردیف‌های ثبت‌شده · {faNum(book.entries.length)}</summary>
          <ul className="grid max-h-80 gap-2 overflow-auto">{book.entries.map(row => <li key={row.id}>
            {row.label} · {row.value === null ? "بررسی نشده" : faNum(row.value,{ maximumFractionDigits:6 })}
            {row.corrected !== null && <> · اصلاح‌شده {faNum(row.corrected,{ maximumFractionDigits:6 })}</>}
            {row.note && <> · {row.note}</>}
          </li>)}</ul>
        </details>
      </>}
    </fieldset>
    {message && <p role="status" className="m-0">{message}</p>}
  </section>;
}
