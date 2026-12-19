"use client";

import { Icon } from "@/components/meridian/Icon";

import { useCallback,useState,type FormEvent } from "react";
import { FieldInput } from "@/components/FieldInput";
import SectionHead from "@/components/meridian/SectionHead";
import PersianDateField from "@/components/PersianDateField";
import KeypadField from "@/components/mobile/KeypadField";
import SmartPicker from "@/components/mobile/SmartPicker";
import { faNum,faToman } from "@/lib/format";
import { faJalaliDate,tehranTodayIso } from "@/lib/jalali";
import { historyEvidence,observation,type IssueState,type Metric } from "@/lib/launch/reconciliation";
import { useBusinessFormDraft } from "@/lib/useFormDraft";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import type { launchWorkspace } from "@/lib/repo/launchWorkspace";
import type { launchComparisonRows,launchInvestigationDetails } from "@/lib/repo/launchReconciliation";
import type { launchReminderPreferences } from "@/lib/repo/launchReminders";
import type { launchHistory } from "@/lib/repo/launchHistory";

const ENDPOINT = "/api/work/launch/reconciliation";
const METRICS:Record<Metric,string> = { sales:"فروش تحویل‌شده",receipts:"دریافت ها",deliveries:"توقف تحویل‌شده",stock:"موجودی" };
const STATUSES:Record<IssueState,string> = { open:"باز",investigating:"در دست بررسی",waiting:"در انتظار مدرک",corrected:"اصلاح شد",accepted:"تأیید شد" };
const CURRENCIES = [{ id:"toman",label:"تومان" },{ id:"rial",label:"ریال" }];
const metricChoices = Object.entries(METRICS).map(([id,label]) => ({ id,label }));
type Row = Awaited<ReturnType<typeof launchComparisonRows>>[number];
type History = Awaited<ReturnType<typeof launchHistory>>;
type Preferences = Awaited<ReturnType<typeof launchReminderPreferences>>;
type Book = Extract<Awaited<ReturnType<typeof launchWorkspace>>,{ setup: NonNullable<Awaited<ReturnType<typeof launchWorkspace>>["setup"]> }>;
type Save = (body:object) => Promise<boolean>;
type Data = { active:boolean;setupId:string;rows:Row[];figures:Record<string,number> | null;weekly:Record<string,number> | null;
  prefs:Preferences | null;history:History | null;book:Book | null };

function format(metric:Metric,value:number) {
  return metric === "sales" || metric === "receipts" ? faToman(value) : faNum(value,{ maximumFractionDigits:6 });
}

function ComparisonForm({ data,owner,save }: { data:Data;owner:boolean;save:Save }) {
  const draft = useBusinessFormDraft("launch-reconcile.v1",data.setupId,() => ({ metric:owner?"receipts":"stock",period:"day",
    day:tehranTodayIso(),amount:"",currency:"toman",source:"",facility:"",product:"",countedAt:"" }));
  const [metric,setMetric] = draft.field("metric");
  const [period,setPeriod] = draft.field("period");
  const [day,setDay] = draft.field("day");
  const [amount,setAmount] = draft.field("amount");
  const [currency,setCurrency] = draft.field("currency");
  const [source,setSource] = draft.field("source");
  const [facility,setFacility] = draft.field("facility");
  const [product,setProduct] = draft.field("product");
  const [countedAt,setCountedAt] = draft.field("countedAt");
  const [error,setError] = useState("");
  const stock = metric === "stock";
  const money = metric === "receipts" || metric === "sales";
  async function submit(event:FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    if (!revision) return;
    const body = { action:"comparison",id:revision,metric,period,day,amount,currency,source,
      facilityId:Number(facility),productId:Number(product),countedAt };
    if (!observation(body)) { setError("روز، رقم و منبع را بررسی کنید"); return; }
    setError("");
    if (await save(body)) draft.clearSubmitted(revision);
  }
  return <form onSubmit={submit} className="grid gap-3 sm:grid-cols-2">
    {owner && <SmartPicker scope="comparison-metric" label="نوع رقم" value={metric} items={metricChoices}
      onChange={id => { setMetric(id); setAmount(""); }} />}
    {stock ? <>
      <SmartPicker scope="comparison-facility" label="انبار شمارش" value={facility} onChange={setFacility} items={data.book?.facilities ?? []} />
      <SmartPicker scope="comparison-product" label="کالا" value={product} onChange={setProduct} items={data.book?.products ?? []} />
    </> : <>
      <SmartPicker scope="comparison-period" label="بازه تطبیق" value={period} onChange={setPeriod}
        items={[{ id:"day",label:"روز" },{ id:"week",label:"از شنبه تا روز انتخاب‌شده" }]} />
      <PersianDateField ariaLabel="روز تطبیق" placeholder="روز تطبیق" value={day} onChange={setDay} />
    </>}
    {money && <SmartPicker scope="comparison-currency" label="واحد پول" value={currency} onChange={setCurrency} items={CURRENCIES} />}
    <KeypadField label={stock ? "شمارش به واحد پایه" : "رقم دفتر موازی"} value={amount} decimal={stock}
      onChange={value => { setAmount(value); if (stock) { setDay(tehranTodayIso()); setCountedAt(new Date().toISOString()); } }} />
    <FieldInput aria-label="منبع رقم" placeholder="منبع رقم یا گزارش شمارش" value={source} maxLength={1000} onChange={e => setSource(e.target.value)} />
    <button type="submit" className="btn primary touch justify-self-start" disabled={!amount || !source.trim()}><Icon name="save" /> ثبت تطبیق</button>
    {error && <p role="status">{error}</p>}
  </form>;
}

function Issue({ row,owner,book,save }: { row:Row;owner:boolean;book:Book | null;save:Save }) {
  const draft = useBusinessFormDraft("launch-issue.v1",row.id,() => ({ status:row.status,assignee:row.assignee ?? "",note:"",evidence:"" }));
  const [status,setStatus] = draft.field("status");
  const [assignee,setAssignee] = draft.field("assignee");
  const [note,setNote] = draft.field("note");
  const [evidence,setEvidence] = draft.field("evidence");
  const [details,setDetails] = useState<Awaited<ReturnType<typeof launchInvestigationDetails>> | null>(null);
  const [error,setError] = useState("");
  const choices = Object.entries(STATUSES).filter(([id]) => owner || id === "waiting" || id === "investigating").map(([id,label]) => ({ id,label }));
  async function load() {
    const response = await fetch(`${ENDPOINT}?issue=${row.id}`,{ cache:"no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (response?.ok && result?.ok) { setDetails(result); setError(""); }
    else setError("سوابق بررسی دریافت نشد");
  }
  async function submit(event:FormEvent) {
    event.preventDefault();
    const id = draft.revision();
    if (!id || note.trim().length < 3) return;
    if (await save({ action:"investigate",id,issue:row.id,status,note,evidence,
      ...(owner ? { assignee:assignee ? Number(assignee) : null } : {}) })) {
      draft.clearSubmitted(id,{ status,assignee,note:"",evidence:"" });
      await load();
    }
  }
  return <details className="rounded-lg border border-border p-3">
    <summary className="min-h-11 cursor-pointer">
      {row.label || METRICS[row.metric]} · {faJalaliDate(row.day)} · {format(row.metric,row.difference)} · {STATUSES[row.status]}
    </summary>
    <p>دفتر {format(row.metric,row.observed)} · روت‌فلو {format(row.metric,row.expected)} · {row.source}</p>
    <button type="button" className="btn ghost touch" onClick={() => void load()}><Icon name="list" /> سوابق و گردش‌های احتمالی</button>
    {error && <p role="alert">{error}</p>}
    {details && <>
      <ul>{details.history.map(event => <li key={event.id}>{event.actor} · {STATUSES[event.status]} · {event.note} {event.evidence}</li>)}</ul>
      {details.suggestions.length > 0 && <ul>{details.suggestions.map((candidate,index) => {
        const row = candidate as { id:number;label:string;amount:number;reference:string | null };
        return <li key={index}>{faNum(row.id)} · {row.label} · {faNum(row.amount)} {row.reference}</li>;
      })}</ul>}
    </>}
    {(owner || !["accepted","corrected"].includes(row.status)) && <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
      <SmartPicker scope="launch-investigation-status" label="وضعیت بررسی" value={status} items={choices}
        onChange={id => setStatus(id as IssueState)} />
      {owner && <SmartPicker scope="launch-investigation-assignee" label="همکار مسئول" value={assignee}
        items={book?.staff ?? []} onChange={setAssignee} clearLabel="بدون مسئول" />}
      <FieldInput aria-label="شرح بررسی" placeholder="شرح بررسی" value={note} maxLength={1000} onChange={e => setNote(e.target.value)} />
      <FieldInput aria-label="مدرک" placeholder="شماره یا محل مدرک" value={evidence} maxLength={2000} onChange={e => setEvidence(e.target.value)} />
      <button type="submit" className="btn primary touch" disabled={note.trim().length < 3}><Icon name="save" /> ثبت گزارش بررسی</button>
    </form>}
  </details>;
}

function ReviewEvidence({ id,save }: { id:string;save:Save }) {
  const draft = useBusinessFormDraft("launch-evidence-decision.v1",id,() => ({ note:"" }));
  const [note,setNote] = draft.field("note");
  async function review(status:"accepted"|"rejected") {
    const revision = draft.revision();
    if (await save({ action:"review_history",id,status,note })) draft.clearSubmitted(revision);
  }
  return <div className="grid gap-2 sm:grid-cols-2">
    <FieldInput aria-label="دلیل تصمیم" placeholder="دلیل تصمیم" value={note} maxLength={1000} onChange={e => setNote(e.target.value)} />
    <div className="flex gap-2">
      <button type="button" className="btn primary touch" disabled={note.trim().length < 3} onClick={() => void review("accepted")}><Icon name="check" /> تأیید مدرک</button>
      <button type="button" className="btn ghost touch" disabled={note.trim().length < 3} onClick={() => void review("rejected")}><Icon name="x" /> رد مدرک</button>
    </div>
  </div>;
}

function HistoryWorkspace({ data,save }: { data:Data;save:Save }) {
  const draft = useBusinessFormDraft("launch-history.v1",data.setupId,() => ({ kind:"invoice",day:"",amount:"",currency:"toman",
    customer:"",facility:"",product:"",reference:"",evidence:"" }));
  const [kind,setKind] = draft.field("kind");
  const [day,setDay] = draft.field("day");
  const [amount,setAmount] = draft.field("amount");
  const [currency,setCurrency] = draft.field("currency");
  const [customer,setCustomer] = draft.field("customer");
  const [facility,setFacility] = draft.field("facility");
  const [product,setProduct] = draft.field("product");
  const [reference,setReference] = draft.field("reference");
  const [evidence,setEvidence] = draft.field("evidence");
  const [error,setError] = useState("");
  async function submit(event:FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    const body = { id:revision,action:"history",kind,day,amount,currency,customerId:Number(customer),
      facilityId:Number(facility),productId:Number(product),reference,evidence };
    if (!historyEvidence(body)) { setError("نوع، مبالغ و منبع مدرک را بررسی کنید"); return; }
    setError("");
    if (await save(body)) draft.clearSubmitted(revision);
  }
  return <div className="grid gap-3">
    <p>مدارک پیش از شروع دوره برای مقایسه نگهداری می‌شوند و روی مانده، سفارش و موجودی امروز اثر نمی‌گذارند.</p>
    <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
      <SmartPicker scope="launch-history-kind" label="نوع مدرک" value={kind} onChange={setKind}
        items={[{ id:"invoice",label:"فاکتور" },{ id:"receipt",label:"دریافت" },{ id:"credit",label:"برگشت یا بستانکاری" },{ id:"stock",label:"گردش انبار" }]} />
      <PersianDateField ariaLabel="تاریخ مدرک" placeholder="تاریخ مدرک" value={day} onChange={setDay} />
      {kind === "stock" ? <>
        <SmartPicker scope="launch-history-stock-facility" label="انبار" value={facility} onChange={setFacility} items={data.book?.facilities ?? []} />
        <SmartPicker scope="launch-history-stock-product" label="کالا" value={product} onChange={setProduct} items={data.history?.products ?? []} />
      </> : <>
        <SmartPicker scope="launch-history-customer" label="مشتری دوره یا بایگانی" value={customer} onChange={setCustomer}
          items={data.history?.customers ?? []} />
        <SmartPicker scope="launch-history-currency" label="واحد پول" value={currency} onChange={setCurrency} items={CURRENCIES} />
      </>}
      <FieldInput aria-label="مقدار مدرک" placeholder={kind === "stock" ? "ورود مثبت، خروج منفی" : "مبلغ مدرک"} inputMode="decimal"
        value={amount} onChange={e => setAmount(e.target.value)} />
      <FieldInput aria-label="شناسه منبع" placeholder="شماره فاکتور، رسید یا پیام" value={reference} maxLength={200} onChange={e => setReference(e.target.value)} />
      <FieldInput aria-label="شرح و محل مدرک" placeholder="شرح و محل مدرک" value={evidence} maxLength={2000} onChange={e => setEvidence(e.target.value)} />
      <button type="submit" className="btn primary touch" disabled={!amount || !reference || !day || !evidence}><Icon name="save" /> ذخیره برای بررسی</button>
      {error && <p role="status">{error}</p>}
    </form>
    <ul>{data.history?.comparison.map(row => <li key={`${row.customer}:${row.facility}:${row.product}`}>
      {row.label} · مدارک تأییدشده {faNum(row.amount,{ maximumFractionDigits:6 })} · {row.opening === null
        ? "آغاز دوره نامشخص"
        : `آغاز دوره ${faNum(row.opening,{ maximumFractionDigits:6 })} · اختلاف ${faNum(row.amount-row.opening,{ maximumFractionDigits:6 })}`}
    </li>)}</ul>
    {data.history?.records.map(record => <details key={record.id}>
      <summary className="min-h-11">{record.label} · {faJalaliDate(record.day)} · {record.reference} · {faNum(record.amount,{ maximumFractionDigits:6 })}</summary>
      <p>{record.evidence}</p>
      {record.status === "pending" ? <ReviewEvidence id={record.id} save={save} /> : <p>{record.decision}</p>}
    </details>)}
  </div>;
}

function ReminderForm({ data,save }: { data:Data;save:Save }) {
  const initial = data.prefs;
  const draft = useBusinessFormDraft("launch-reminders.v1",data.setupId,() => ({ dailyTime:initial?.dailyTime ?? "",
    weeklyTime:initial?.weeklyTime ?? "", weeklyDay:initial?.weeklyDay?.toString() ?? "",push:Boolean(initial?.push) }));
  const [dailyTime,setDailyTime] = draft.field("dailyTime");
  const [weeklyTime,setWeeklyTime] = draft.field("weeklyTime");
  const [weeklyDay,setWeeklyDay] = draft.field("weeklyDay");
  const [push,setPush] = draft.field("push");
  async function submit(event:FormEvent) {
    event.preventDefault();
    const revision = draft.revision();
    if (await save({ action:"preferences",dailyTime:dailyTime || null,weeklyTime:weeklyTime || null,
      weeklyDay:weeklyDay === "" ? null : Number(weeklyDay),push })) draft.clearSubmitted(revision,{ dailyTime,weeklyTime,weeklyDay,push });
  }
  return <form onSubmit={submit} className="grid gap-2 sm:grid-cols-2">
    <label className="grid gap-1">ساعت روزانه تهران<FieldInput dir="ltr" aria-label="ساعت روزانه" placeholder="18:00"
      value={dailyTime} maxLength={5} onChange={e => setDailyTime(e.target.value)} /></label>
    <SmartPicker scope="launch-weekly-reminder" label="روز یادآوری هفتگی" value={weeklyDay} onChange={setWeeklyDay} clearLabel="بدون یادآوری هفتگی"
      items={["یکشنبه","دوشنبه","سه‌شنبه","چهارشنبه","پنج‌شنبه","جمعه","شنبه"].map((label,index) => ({ id:String(index),label }))} />
    <label className="grid gap-1">ساعت هفتگی تهران<FieldInput dir="ltr" aria-label="ساعت هفتگی" placeholder="17:00"
      value={weeklyTime} maxLength={5} onChange={e => setWeeklyTime(e.target.value)} /></label>
    <label className="flex min-h-11 gap-2"><input type="checkbox" checked={push} onChange={e => setPush(e.target.checked)} /> اعلان مرورگر</label>
    <button type="submit" className="btn primary touch"><Icon name="save" /> ذخیره یادآوری‌ها</button>
  </form>;
}

export default function LaunchReconciliation({ owner = false }: { owner?:boolean }) {
  const [data,setData] = useState<Data | null>(null);
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const load = useCallback(async () => {
    const response = await fetch(ENDPOINT,{ cache:"no-store" }).catch(() => null);
    const result = await response?.json().catch(() => null);
    if (response?.ok && result?.ok) setData(result);
    else if (owner) setMessage("ارقام تطبیق دریافت نشد");
  },[owner]);
  useRunAfterMount(load);
  async function save(body:object) {
    if (busy) return false;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch(ENDPOINT,{ method:"POST",headers:{ "Content-Type":"application/json" },body:JSON.stringify(body) });
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.ok) { setMessage(friendlyError(result?.error,"ثبت انجام نشد")); return false; }
      setMessage("ثبت شد");
      await load();
      return true;
    } catch { setMessage("ثبت انجام نشد"); return false; }
    finally { setBusy(false); }
  }
  if (!data?.active || (!owner && !data.rows.length && !data.book?.facilities.length)) return null;
  return <section className="card mb-4 grid gap-3 p-4">
    <SectionHead title={owner ? "تطبیق روزانه و هفتگی" : "بررسی مغایرت و شمارش‌های واگذارشده"} />
    <fieldset disabled={busy} className="grid gap-3">
      {owner && data.figures && data.weekly && <dl className="grid gap-2 sm:grid-cols-3">
        {metricChoices.filter(row => row.id !== "stock").map(row => <div key={row.id} className="rounded-lg border border-border p-2">
          <dt className="font-semibold">{row.label}</dt>
          <dd>امروز {format(row.id as Metric,data.figures?.[row.id] ?? 0)}</dd>
          <dd>این هفته {format(row.id as Metric,data.weekly?.[row.id] ?? 0)}</dd>
        </div>)}
      </dl>}
      {(owner || !!data.book?.facilities.length) && <details><summary className="min-h-11">ثبت رقم تطبیق یا شمارش</summary>
        <ComparisonForm data={data} owner={owner} save={save} />
      </details>}
      {data.rows.filter(row => row.difference !== 0).map(row => <Issue key={row.id} row={row} owner={owner} book={data.book} save={save} />)}
      {owner && <>
        <details><summary className="min-h-11">مدارک تاریخی پیش از شروع دوره</summary><HistoryWorkspace data={data} save={save} /></details>
        <details><summary className="min-h-11">زمان و کانال یادآوری تطبیق</summary><ReminderForm data={data} save={save} /></details>
      </>}
    </fieldset>
    {message && <p role="status">{message}</p>}
  </section>;
}
