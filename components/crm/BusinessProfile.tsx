"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";
import { FieldInput } from "@/components/FieldInput";
import { ChipGroup } from "@/components/mobile/FilterChips";
import { useRef, useState } from "react";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import Link from "next/link";
import Image from "next/image";
import type { Profile, ContactRow } from "@/lib/repo/crm/profile";
import type { TimelineItem } from "@/lib/crm/timeline";
import HistoricalNoteForm from "@/components/crm/HistoricalNoteForm";
import ActivityTimeline from "@/components/ActivityTimeline";
import PhotoGallery from "@/components/PhotoGallery";
import AddReminder from "@/components/AddReminder";
import AfterCallFlow from "./AfterCallFlow";
import { faJalaliDate } from "@/lib/jalali";
import { BUSINESS_TYPES, BUSINESS_TYPE_LABEL, CONTACT_ROLES, CONTACT_ROLE_LABEL, isOneOf } from "@/lib/crm/vocab";
import { SIZE_BAND_LABEL, SUPPLY_CHANNEL_LABEL, VISIT_WINDOW_LABEL } from "@/lib/crm/intel";
import TapFlow from "@/components/tapflow/TapFlow";
import BottomSheet from "@/components/mobile/BottomSheet";
import CheckField from "@/components/CheckField";
import { EMPTY_CONTEXT, type FlowContext, type FlowState } from "@/lib/crm/flows/types";
import { intelFlow } from "@/lib/crm/flows/intel";
import { startFlow } from "@/lib/crm/flows/machine";
import { isWorkingHours } from "@/lib/crm/hours";
import { normPhone, sanitizePhoneInput } from "@/lib/crm/phone";
import { phoneHint } from "@/lib/fieldShape";
import FieldShapeHint from "@/components/FieldShapeHint";
import { useToast } from "@/components/ToastProvider";
import CustomerBento from "@/components/meridian/CustomerBento";
import PaymentTermsSheet from "@/components/PaymentTermsSheet";
import TaxIdSheet from "@/components/TaxIdSheet";
import PaymentPromises from "@/components/PaymentPromises";
import CustomerHold from "@/components/CustomerHold";
import CustomerInstructions from "@/components/CustomerInstructions";
import RecordChat from "@/components/RecordChat";
import CustomFieldsCard from "@/components/CustomFieldsCard";
import CreditLimitSheet from "@/components/CreditLimitSheet";
import { faToman } from "@/lib/format";
import { termLabel, isTermKind } from "@/lib/paymentTerms";
import CustomerName from "@/components/CustomerName";
import CustomerPriceHistory from "@/components/PriceHistoryList";
import BusinessDetails from "./BusinessDetails";
import CustomerOpenItems from "./CustomerOpenItems";
import HoursPicker from "./HoursPicker";
import type { FlowConfig } from "@/lib/crm/flows/types";
import { createdSourceLabel } from "@/lib/createdSource";

const hoursFlowConfig: FlowConfig = {
  id: "edit_hours", start: () => "hours", skipStep: "skip", budget: { common: 4, longest: 4 },
  steps: {
    hours: { id: "hours", kind: "hours", q: "ساعت کاری", sub: "برنامهٔ تازه جایگزین ساعت‌های قبلی می‌شود", options: [{ id: "ok", label: "ثبت ساعت‌ها", tone: "rec", next: "confirm" }, { id: "skip", label: "پاک کردن ساعت‌ها", next: "clear" }] },
    clear: { id: "clear", kind: "choice", q: "ساعت‌های ثبت‌شده پاک شود؟", options: [{ id: "ok", label: "بله، پاک شود", tone: "bad", next: "confirm" }] },
    confirm: { id: "confirm", kind: "choice", q: "ثبت شود؟", options: [{ id: "ok", label: "ثبت ساعت کاری", tone: "rec", save: true }] },
    skip: { id: "skip", kind: "choice", q: "برنامهٔ تازه‌ای نمی‌دانید؟", options: [{ id: "ok", label: "بدون تغییر بازگرد", next: "confirm" }] },
  },
};
const HISTORY_FILTERS = [
  { label: "همهٔ رویدادها", value: "" }, { label: "تماس‌ها", value: "activity=call" },
  { label: "یادداشت‌ها", value: "activity=note" }, { label: "بازدیدها", value: "activity=visit" },
  { label: "سفارش‌ها", value: "kind=order" }, { label: "دریافت‌ها", value: "kind=payment" },
];
type History = { items: TimelineItem[]; nextBefore: string | null };
type Edit = { kind: "business"; field: string; value: string } | { kind: "contact"; contact: ContactRow | null } | { kind: "verify" } | { kind: "tags" };
const TOUCH = { minHeight: 44, minWidth: 44 };
const FIELDS = [{ key: "business_name", label: "نام کسب‌وکار" }, { key: "phone", label: "تلفن" }, { key: "address", label: "آدرس" }, { key: "area_label", label: "محله" }, { key: "business_type", label: "نوع کسب‌وکار" }, { key: "instagram", label: "اینستاگرام" }, { key: "website", label: "وب‌سایت" }];
const usesNames = (profile: Profile): string[] => {
  try { const ids = JSON.parse(profile.business.uses_products_json ?? "[]") as unknown; return Array.isArray(ids) ? profile.products.filter(p => ids.includes(p.id)).map(p => p.name) : []; } catch { return []; }
};
/** `canOrder` is lib/roles canSell for the viewer, decided by the page that has the session: a
 *  rep manager reads profiles but the order API refuses their sale, so they get no order button. */
export default function BusinessProfile({ initial, initialTimeline, canOrder, canManagePhotos = false, canRecordHistory = false }: {
  initial: Profile; initialTimeline: History; canOrder: boolean; canManagePhotos?: boolean; canRecordHistory?: boolean;
}) {
  const [profile, setProfile] = useState(initial), [history, setHistory] = useState(initialTimeline);
  const [edit, setEdit] = useState<Edit | null>(null), [error, setError] = useState<string | null>(null);
  const [historyFilter, setHistoryFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [visit, setVisit] = useState({ key: 0, open: false });
  const [termsOpen, setTermsOpen] = useState(false);
  const [taxOpen, setTaxOpen] = useState(false);
  const [limitOpen, setLimitOpen] = useState(false);
  const [intel, setIntel] = useState<{ ctx: FlowContext; st: FlowState } | null>(null);
  const [hours, setHours] = useState<{ ctx: FlowContext; st: FlowState } | null>(null);
  const lock = useRef(false), toast = useToast();
  const base = `/api/crm/businesses/${profile.business.id}`;
  async function reload() {
    const next = await readProfile(base, historyFilter);
    setProfile(next.profile); setHistory(next.history);
  }
  async function save(path: string, method: string, body?: unknown) {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    try {
      const r = await fetch(base + path, { method, headers: { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(friendlyError(j.error, "تغییر ثبت نشد؛ دوباره تلاش کنید"));
      setEdit(null); toast("ثبت شد", "success");
      try { await reload(); } catch { setError("تغییر ثبت شد، اما اطلاعات تازه خوانده نشد."); }
      return true;
    } catch (e) { setError(e instanceof Error ? e.message : "اتصال برقرار نشد. اینترنت را بررسی کنید و دوباره تلاش کنید."); }
    finally { lock.current = false; setBusy(false); }
    return false;
  }
  async function patch(body: Record<string, unknown>) {
    if (lock.current) throw new Error("ثبت دیگری در جریان است؛ دوباره تلاش کنید");
    lock.current = true; setBusy(true);
    try {
      const r = await fetch(base, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok || !j.ok) throw new Error(friendlyError(j.error, "تغییر ثبت نشد؛ دوباره تلاش کنید"));
      try { await reload(); } catch { setError("تغییر ثبت شد، اما اطلاعات تازه خوانده نشد؛ بارگذاری دوباره را بزنید"); }
      toast("ثبت شد", "success");
    } finally { lock.current = false; setBusy(false); }
  }
  function openHours() {
    const ctx: FlowContext = { ...EMPTY_CONTEXT };
    setHours({ ctx, st: startFlow(hoursFlowConfig, ctx) });
  }
  const loadHistory = (filter: string, before?: string) => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setError(null);
    void readHistory(base, filter, before).then((next) => {
      setHistory(h => ({ items: before ? [...h.items, ...next.items] : next.items, nextBefore: next.nextBefore }));
      setHistoryFilter(filter);
    }).catch(() => setError("تاریخچه خوانده نشد؛ دوباره تلاش کنید"))
      .finally(() => { lock.current = false; setBusy(false); });
  };
  return <main dir="rtl" data-preline-demo style={{ padding: "24px 16px 96px", display: "grid", gap: 18, maxWidth: 900, margin: "auto" }}>
    <div className="profile-topbar">
      <Link href="/crm" className="btn ghost" style={TOUCH}><Icon name="arrow-right" size="md" />بازگشت به فهرست</Link>
      {canOrder && <Link className="btn solid" style={TOUCH} href={`/sales/orders/new?customer=${profile.business.id}`}><Icon name="plus" size="md" />ثبت سفارش تازه</Link>}
    </div>
    <h1>{profile.business.business_name}</h1>
    {createdSourceLabel(profile.business.created_source) && <p className="m-0 -mt-3 text-sm text-text-muted">ثبت‌شده از راه: {createdSourceLabel(profile.business.created_source)}</p>}
    {error && <div role="alert">{error} <button className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} disabled={busy} onClick={() => { setError(null); void reload().catch(e => setError(e.message)); }}>
    <Icon name="refresh" size="md" />
    بارگذاری دوباره</button></div>}
    {(profile.business.verification ?? "unverified") === "unverified" && <section className="tile"><strong>اطلاعات تأییدنشده</strong><p>نام و راه تماس را در تماس یا بازدید بررسی کنید.</p>{profile.canWrite && <button className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" style={TOUCH} onClick={() => setEdit({ kind: "verify" })}>
    <Icon name="check" size="md" />
    تأیید اطلاعات</button>}</section>}
    {profile.onboarding?.isNew && profile.onboarding.missing.length > 0 && <section className="tile" aria-label="آماده‌سازی مشتری تازه"><h2>آماده‌سازی مشتری تازه</h2>
      <p>پیش از نخستین تحویل این‌ها را کامل کنید. سفارش بدون آن‌ها هم ثبت می‌شود.</p>
      <ul style={{ listStyle: "none", padding: 0, margin: 0, display: "grid", gap: 6 }}>
        {profile.onboarding.items.map(i => <li key={i.key} style={{ display: "flex", gap: 8, alignItems: "center", color: i.done ? "var(--muted)" : "var(--warning)" }}>
          <Icon name={i.done ? "check" : "warn"} size="sm" />{i.label}{i.done ? " · ثبت شده" : " · ثبت نشده"}</li>)}
      </ul>
    </section>}
    <BusinessDetails business={profile.business} canWrite={profile.canWrite} disabled={busy} onPatch={patch} onHours={openHours} />
    <section className="tile"><h2>شناخت پیش از بازدید</h2>
      <div style={{ display: "grid", gap: 6 }}>
        <span>اندازه · {isOneOf(["small", "medium", "large", "takeaway", "unknown"], profile.business.size_band ?? undefined) ? SIZE_BAND_LABEL[profile.business.size_band as "small"] : "ثبت نشده"}</span>
        <span>منبع خرید · {isOneOf(["factory", "distributor", "wholesale", "retail", "unknown"], profile.business.supply_channel ?? undefined) ? SUPPLY_CHANNEL_LABEL[profile.business.supply_channel as "factory"] : "ثبت نشده"}</span>
        <span>مصرف فعلی · {usesNames(profile).join("، ") || "ثبت نشده"}</span>
        <span>زمان بازدید · {isOneOf(["morning", "afternoon", "evening", "any", "unknown"], profile.business.visit_window ?? undefined) ? VISIT_WINDOW_LABEL[profile.business.visit_window as "morning"] : "ثبت نشده"}</span>
        <span>یادداشت · {profile.business.visit_note || "ثبت نشده"}</span>
        {profile.referrer && <span>معرف · <CustomerName id={profile.referrer.id} name={profile.referrer.name} /></span>}
        {(profile.referred?.length ?? 0) > 0 && <span>معرفی کرده · {profile.referred!.map((r, i) => <span key={r.id}>{i > 0 && "، "}<CustomerName id={r.id} name={r.name} /></span>)}</span>}
      </div>
      {profile.canWrite && <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} disabled={busy} onClick={() => {
        const ctx: FlowContext = { ...EMPTY_CONTEXT, products: profile.products, vars: { name: profile.business.business_name } };
        setIntel({ ctx, st: startFlow(intelFlow, ctx) });
      }}>
      <Icon name="check" size="md" />
      ثبت شناخت</button>}
    </section>
    <section className="tile"><h2>برچسب‌ها</h2>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>{profile.tags.length ? profile.tags.map(t => <span key={t} className="pill">{t}</span>) : <p>برچسبی ثبت نشده است.</p>}</div>
      {profile.canWrite && <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} disabled={busy} onClick={() => setEdit({ kind: "tags" })}>
      <Icon name="edit" size="md" />
      ویرایش برچسب‌ها</button>}
    </section>
    <section className="tile"><h2>مخاطبان</h2>{!profile.contacts.length && <p>هنوز مخاطبی ثبت نشده است.</p>}
      {profile.contacts.map(c => <div key={c.id} style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 8 }}>
        <span style={{ flex: 1 }}>{c.name || "بدون نام"} · {isOneOf(CONTACT_ROLES, c.role) ? CONTACT_ROLE_LABEL[c.role] : "سایر"}{c.is_primary ? " · مخاطب اصلی" : ""}<br />{c.phone_norm ? `0${c.phone_norm}` : "بدون تلفن"}</span>
        {profile.canWrite && <button className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} onClick={() => setEdit({ kind: "contact", contact: c })}>
        <Icon name="edit" size="md" />
        ویرایش مخاطب</button>}
      </div>)}
      {profile.canWrite && <button className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" style={TOUCH} onClick={() => setEdit({ kind: "contact", contact: null })}>
      <Icon name="plus" size="md" />
      افزودن مخاطب</button>}
    </section><CustomerBento data={profile.summary} />
    {profile.openingBalanceUnverified && <p role="status" className="card p-3">ماندهٔ آغاز دورهٔ این مشتری هنوز بررسی نشده است.</p>}
    {profile.open && <CustomerOpenItems data={profile.open} />}
    <CustomerPriceHistory customerId={profile.business.id} />
    <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}><Link className="btn ghost" style={TOUCH} href={`/sales/orders?customer=${profile.business.id}`}><Icon name="receipt" size="md" />همهٔ سفارش‌ها</Link>{profile.canSetTerms && <button type="button" className="btn ghost" style={TOUCH} data-tour="payment-terms" onClick={() => setTermsOpen(true)}><Icon name="calendar" size="md" />شرایط پرداخت: {termLabel(isTermKind(profile.business.payment_terms_kind) ? profile.business.payment_terms_kind : "days", profile.business.payment_terms_days)}</button>}{profile.canSetTerms && <button type="button" className="btn ghost" style={TOUCH} data-tour="credit-limit" onClick={() => setLimitOpen(true)}><Icon name="receipt" size="md" />سقف اعتبار: {profile.business.credit_limit_toman === null ? "بدون سقف" : faToman(profile.business.credit_limit_toman)}</button>}{profile.canSetTerms && <button type="button" className="btn ghost" style={TOUCH} data-tour="customer-tax-id" onClick={() => setTaxOpen(true)}><Icon name="receipt" size="md" />کد اقتصادی: {profile.business.tax_id ?? "ثبت نشده"}</button>}</div><PaymentPromises customerId={profile.business.id} name={profile.business.business_name} risk={profile.risk} promises={profile.promises} canPromise={profile.canPromise} onChanged={() => void reload().catch(() => undefined)} />{profile.canInstruct && <CustomerInstructions customerId={profile.business.id} name={profile.business.business_name} text={profile.deliveryInstructions} codeRequired={profile.deliveryCodeRequired} onChanged={() => void reload().catch(() => undefined)} />}{profile.canPromise && <CustomerHold customerId={profile.business.id} name={profile.business.business_name} hold={profile.hold} canRelease={profile.holdCanRelease} onChanged={() => void reload().catch(() => undefined)} />}{profile.canChat && <RecordChat type="customer" id={profile.business.id} name={profile.business.business_name} />}{profile.customFields.length > 0 && <CustomFieldsCard customerId={profile.business.id} fields={profile.customFields} canEdit={profile.canPromise} onChanged={() => void reload().catch(() => undefined)} />}{taxOpen && <TaxIdSheet open onClose={() => setTaxOpen(false)} customerId={profile.business.id} name={profile.business.business_name} taxId={profile.business.tax_id} onDone={() => void reload().catch(() => undefined)} />}{limitOpen && <CreditLimitSheet open onClose={() => setLimitOpen(false)} customerId={profile.business.id} name={profile.business.business_name} limit={profile.business.credit_limit_toman} isOwner={profile.isOwner} onDone={() => void reload().catch(() => undefined)} />}{termsOpen && <PaymentTermsSheet open onClose={() => setTermsOpen(false)} customerId={profile.business.id} name={profile.business.business_name} kind={profile.business.payment_terms_kind} days={profile.business.payment_terms_days} onDone={() => void reload().catch(() => undefined)} />}
    <CustomerHistory canRecordHistory={canRecordHistory} history={history} customerId={profile.business.id} canWrite={profile.canWrite}
      canManagePhotos={canManagePhotos} busy={busy} onVisit={() => setVisit((state) => ({ key: state.key + 1, open: true }))}
      onChanged={() => void reload().catch((error) => setError(error.message))} onMore={() => history.nextBefore && void loadHistory(historyFilter, history.nextBefore)}
      filter={historyFilter} onFilter={(next) => void loadHistory(next)} />
    {visit.key > 0 && <AfterCallFlow key={visit.key} customerId={profile.business.id} entry="talked_now" open={visit.open}
      onHide={() => setVisit((state) => ({ ...state, open: false }))}
      onReopen={() => setVisit((state) => ({ ...state, open: true }))}
      onFinished={() => { setVisit((state) => ({ ...state, open: false })); void reload().catch((error) => setError(error.message)); }} />}
    {edit && <ProfileEditor key={JSON.stringify(edit)} edit={edit} busy={busy} onClose={() => setEdit(null)} onSave={save} profile={profile} />}
    {intel && <TapFlow open title="شناخت پیش از بازدید" subtitle={profile.business.business_name} config={intelFlow} ctx={intel.ctx} state={intel.st}
      onState={st => setIntel(i => i && { ...i, st })} onClose={() => setIntel(null)}
      onSaved={st => {
        void (async () => {
          try {
            const r = await fetch(`${base}/intel`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ answers: st.answers, client_uuid: crypto.randomUUID() }) });
            const j = await r.json();
            if (!r.ok || !j.ok) throw new Error(friendlyError(j.error, "تغییر ثبت نشد؛ دوباره تلاش کنید"));
            toast("شناخت ثبت شد", "success"); setIntel(null); await reload();
          } catch (e) { setError(e instanceof Error ? e.message : "اتصال برقرار نشد. اینترنت را بررسی کنید و دوباره تلاش کنید."); setIntel(null); }
        })();
      }} />}
    {hours && <TapFlow open title="ویرایش ساعت کاری" subtitle={profile.business.business_name} config={hoursFlowConfig} ctx={hours.ctx} state={hours.st}
      onState={st => setHours(h => h && { ...h, st })} onClose={() => setHours(null)}
      renderCustom={api => <HoursPicker api={{ ...api, submit: (option, value) => option === "skip" ? setHours(null) : api.submit(option, value) }} />}
      onSaved={st => {
        void (async () => {
          try {
            const raw = st.values.hours;
            const parsed: unknown = raw ? JSON.parse(raw) : null;
            if (raw && !isWorkingHours(parsed)) throw new Error("ساعت کاری نامعتبر است");
            await patch({ working_hours: parsed });
            setHours(null); toast("ساعت کاری ثبت شد", "success");
          } catch (e) { setError(e instanceof Error ? e.message : "اتصال برقرار نشد. اینترنت را بررسی کنید و دوباره تلاش کنید."); setHours(null); }
        })();
      }} />}
  </main>;
}
async function readHistory(base: string, filter: string, before?: string): Promise<History> {
  const query = new URLSearchParams(filter);
  if (before) query.set("before", before);
  const response = await fetch(`${base}/timeline?${query}`);
  const data = await response.json();
  if (!response.ok || !data.ok) throw new Error("تاریخچه خوانده نشد");
  return { items: data.items, nextBefore: data.nextBefore };
}

async function readProfile(base: string, filter: string): Promise<{ profile: Profile; history: History }> {
  const [p, t] = await Promise.all([fetch(base), fetch(`${base}/timeline?${filter}`)]);
  if (!p.ok || !t.ok) throw new Error("اطلاعات تازه خوانده نشد؛ دوباره تلاش کنید");
  const [pj, tj] = await Promise.all([p.json(), t.json()]);
  if (!pj.ok || !tj.ok) throw new Error("اطلاعات تازه خوانده نشد");
  return { profile: pj.profile, history: { items: tj.items, nextBefore: tj.nextBefore } };
}

function CustomerHistory({ history, customerId, canWrite, canManagePhotos, canRecordHistory, busy, onVisit, onChanged, onMore, filter, onFilter }: {
  history: History; customerId: number; canWrite: boolean; canManagePhotos: boolean; canRecordHistory: boolean; busy: boolean;
  filter: string; onFilter: (value: string) => void; onVisit: () => void; onChanged: () => void; onMore: () => void;
}) {
  const [milestoneIndex, setMilestoneIndex] = useState(0);
  const milestones = history.items.filter((item) => item.kind === "order" || item.kind === "activity").slice(0, 12);
  const milestone = milestones[milestoneIndex];
  return <>
    <section className="tile">
      <h2>تاریخچه</h2>
      <div className="flex flex-wrap gap-2" role="group" aria-label="فیلتر تاریخچه" data-tour="crm:timeline-filter">
        {HISTORY_FILTERS.map((choice) => <button type="button" key={choice.value} className="touch btn ghost"
          aria-pressed={choice.value === filter} disabled={busy} onClick={() => onFilter(choice.value)}><Icon name="filter" size="sm" /> {choice.label}</button>)}
      </div>
      {canWrite && <button type="button" className="btn ghost touch" onClick={onVisit}>
        <Icon name="clipboard" size="sm" /> ثبت نتیجهٔ بازدید
      </button>}
      {milestone && milestones.length > 1 && <section className="card my-2 grid gap-2 p-3" aria-label="رویدادهای مهم مشتری">
        <div role="status"><strong>{milestone.title}</strong> · <time dateTime={milestone.at}>{milestone.dateBasis === "observed" ? "تاریخ رویداد نامشخص" : faJalaliDate(milestone.at)}</time></div>
        {milestone.sub && <p className="m-0 break-words text-sm text-text-muted">{milestone.sub}</p>}
        <div className="flex flex-wrap gap-2">
          <button type="button" className="btn ghost touch" disabled={milestoneIndex === 0}
            onClick={() => setMilestoneIndex((index) => index - 1)}><Icon name="chevron-right" size="sm" /> تازه‌تر</button>
          <button type="button" className="btn ghost touch" disabled={milestoneIndex + 1 >= milestones.length}
            onClick={() => setMilestoneIndex((index) => index + 1)}><Icon name="chevron-left" size="sm" /> قدیمی‌تر</button>
        </div>
      </section>}
      <ActivityTimeline label="تاریخچهٔ مشتری" entries={history.items.map((item) => ({
        id: `${item.kind}-${item.id}`,
        at: item.at,
        timeLabel: item.dateBasis === "observed" ? "تاریخ مشاهده" : undefined,
        title: item.href ? <Link href={item.href}>{item.title}</Link> : item.title,
        actor: item.who,
        detail: item.source ? <div className="grid gap-1">
          {item.sub && <span>{item.sub}</span>}<span>منبع: {item.source}</span>
          {item.dateBasis === "observed" && <span>تاریخ رویداد نامشخص است</span>}
          {item.recordedAt && <span>ثبت در برنامه: {faJalaliDate(item.recordedAt)}</span>}
        </div> : item.sub,
        attachment: item.photos?.length ? <div className="flex flex-wrap gap-2">{item.photos.map((photo) => (
          <a key={photo.id} href={`/api/photos/${photo.id}/file`} aria-label={`دیدن ${photo.caption || "تصویر بازدید"}`} className="grid gap-1">
            <Image unoptimized width={128} height={96} className="h-24 w-32 rounded-lg object-cover" src={`/api/photos/${photo.id}/file?size=thumb`} alt="" />
            {photo.caption && <span className="max-w-32 break-words">{photo.caption}</span>}
          </a>
        ))}</div> : undefined,
        icon: item.kind === "order" || item.kind === "payment" ? "receipt" : "clock",
      }))} />
      {canWrite && canRecordHistory && <HistoricalNoteForm customerId={customerId} onSaved={onChanged} />}
      {canWrite && <AddReminder entityType="customer" entityId={customerId}
        onAdded={onChanged} />}
      {history.nextBefore && <button className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} disabled={busy} onClick={onMore}>
      <Icon name="clock" size="md" />
      رویدادهای قدیمی‌تر</button>}
    </section>
    <PhotoGallery entityType="customer" entityId={customerId} editable={canManagePhotos && canWrite} grid
      visits={history.items.filter((item) => item.kind === "activity" && item.activityType === "visit").map((item) => ({ id: item.id, label: `${faJalaliDate(item.at)} · ${item.title}` }))}
      onPhotosChanged={onChanged} />
  </>;
}

function ProfileEditor({ edit, busy, onClose, onSave, profile }: { edit: Edit; busy: boolean; onClose: () => void; onSave: (path: string, method: string, body?: unknown) => Promise<boolean | undefined>; profile: Profile }) {
  const c = edit.kind === "contact" ? edit.contact : null;
  const target = edit.kind === "business" ? edit.field : edit.kind === "contact" ? `contact:${c?.id ?? "new"}` : edit.kind;
  const draft = useBusinessFormDraft("crm-profile-editor.v1", `${profile.business.id}:${target}`, () => ({
    value: edit.kind === "business" ? edit.value : "", tags: profile.tags.join("، "),
    name: c?.name ?? "", phone: c?.phone_norm ? `0${c.phone_norm}` : "", role: c?.role ?? "OTHER", primary: !!c?.is_primary,
  }));
  const [value, setValue] = draft.field("value");
  const [tags, setTags] = draft.field("tags");
  const [name, setName] = draft.field("name");
  const [phone, setPhone] = draft.field("phone");
  const [role, setRole] = draft.field("role");
  const [primary, setPrimary] = draft.field("primary");
  const [touched, setTouched] = useState(false), [archive, setArchive] = useState(false);
  const isPhone = edit.kind === "contact" || (edit.kind === "business" && edit.field === "phone");
  const currentPhone = edit.kind === "contact" ? phone : value;
  const bad = isPhone && !!currentPhone.trim() && !normPhone(currentPhone);
  const title = edit.kind === "verify" ? "نام و راه تماس این کسب‌وکار را بررسی کردید؟" : edit.kind === "tags" ? "برچسب‌ها (با ویرگول جدا کنید)" : edit.kind === "contact" ? "اطلاعات مخاطب" : FIELDS.find(f => f.key === edit.field)?.label;
  const dirty = edit.kind === "business" ? value !== edit.value
    : edit.kind === "tags" ? tags !== profile.tags.join("، ")
    : edit.kind === "contact" ? name !== (c?.name ?? "") || phone !== (c?.phone_norm ? `0${c.phone_norm}` : "") || role !== (c?.role ?? "OTHER") || primary !== !!c?.is_primary
    : false;
  async function commit(path: string, method: string, body?: unknown) {
    const revision = draft.revision();
    if (await onSave(path, method, body)) draft.clearSubmitted(revision);
  }
  return <BottomSheet open title={title} onClose={() => { if (!busy) onClose(); }} closeLabel="بستن ویرایش" bodyClassName="profile-edit-sheet" dirty={dirty && draft.status === "unavailable"}>
    <form onSubmit={e => { e.preventDefault(); if (bad || busy) return;
      if (edit.kind === "verify") void commit("/verify", "POST", { confirmed: true });
      else if (edit.kind === "tags") void commit("/tags", "PUT", { tags: tags.split(/[,،]/).map(t => t.trim()).filter(Boolean) });
      else if (edit.kind === "business") void commit("", "PATCH", { [edit.field]: value || null });
      else void commit(c ? `/contacts/${c.id}` : "/contacts", c ? "PATCH" : "POST", { name: name || null, phone: phone || null, role, is_primary: primary });
    }} style={{ display: "grid", gap: 12 }}>
      {edit.kind === "tags" && <FieldInput autoFocus  aria-label="برچسب‌ها" value={tags} onChange={e => setTags(e.target.value)} placeholder="با ویرگول جدا کنید" />}
      {edit.kind === "business" && (edit.field === "business_type" ? <ChipGroup wrap group={{ id: "business_type", label: "نوع کسب‌وکار", mode: "single", value, onChange: v => setValue(v as string), options: BUSINESS_TYPES.map(t => ({ id: t, label: BUSINESS_TYPE_LABEL[t] })) }} /> : <FieldInput autoFocus  aria-label={title} value={value} required={edit.field === "business_name"} inputMode={isPhone ? "tel" : "text"} dir={isPhone ? "ltr" : "rtl"} aria-invalid={touched && bad} onBlur={() => setTouched(true)} onChange={e => setValue(isPhone ? sanitizePhoneInput(e.target.value) : e.target.value)} />)}
      {edit.kind === "contact" && <><label>نام<FieldInput  value={name} onChange={e => setName(e.target.value)} /></label><label>تلفن<FieldInput  dir="ltr" inputMode="tel" value={phone} aria-invalid={touched && bad} onBlur={() => setTouched(true)} onChange={e => setPhone(sanitizePhoneInput(e.target.value))} /><FieldShapeHint hint={phoneHint(phone)} /></label><div><span>سمت</span><ChipGroup wrap group={{ id: "contact_role", label: "سمت", mode: "single", neutral: "__none", value: role, onChange: v => { if (v && v !== "__none") setRole(v as string); }, options: CONTACT_ROLES.map(r => ({ id: r, label: CONTACT_ROLE_LABEL[r] })) }} /></div><CheckField checked={primary} onChange={setPrimary}>مخاطب اصلی</CheckField></>}
      {touched && bad && <p role="alert">شماره تلفن معتبر نیست</p>}
      <button type="submit" className="sheet-save inline-flex items-center justify-center gap-[var(--space-2)] btn solid" style={TOUCH} disabled={busy || bad}>
      <Icon name={edit.kind === "verify" ? "check" : "save"} size="md" />
      {busy ? "در حال ثبت…" : edit.kind === "verify" ? "بله، اطلاعات درست است" : "ذخیرهٔ تغییر"}</button>
      <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} disabled={busy} onClick={onClose}>
      <Icon name="x" size="md" />
      انصراف از ویرایش</button>
      {c && <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" style={TOUCH} disabled={busy} onClick={() => archive ? void commit(`/contacts/${c.id}`, "DELETE") : setArchive(true)}>
      <Icon name="archive" size="md" />
      {archive ? "بله، مخاطب بایگانی شود" : "بایگانی مخاطب"}</button>}
    </form></BottomSheet>;
}

