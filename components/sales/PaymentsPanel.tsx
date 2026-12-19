"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { placeHref } from "@/lib/entryPlace";
import Link from "next/link";
import BooksButton from "@/components/accounting/BooksButton";
import CardTable from "@/components/CardTable";
import { FieldInput } from "@/components/FieldInput";
import { tehranTodayIso, faJalaliDateTime } from "@/lib/jalali";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import FilterChips from "@/components/mobile/FilterChips";
import FilteredEmpty from "@/components/FilteredEmpty";
import SearchDateToolbar from "@/components/SearchDateToolbar";
import { PERIODS, PERIOD_LABEL, periodRange, type Period } from "@/lib/periods";
import { Icon } from "@/components/meridian/Icon";
import BusyIcon from "@/components/meridian/BusyIcon";
import { useDoneFlash } from "@/lib/useDoneFlash";
import SectionHead from "@/components/meridian/SectionHead";
import JalaliDateInput from "@/components/meridian/JalaliDateInput";
import { Fragment, useCallback, useMemo, useRef, useState } from "react";
import { idemKeeper } from "@/lib/idemKey";
import { faToman } from "@/lib/format";
import PaymentFlow from "@/components/flows/PaymentFlow";
import { autoOpenFlow, currentSearch } from "@/lib/flows/autoOpen";
import { isToman, toToman } from "@/lib/money";
import PaymentTotalsCards from "@/components/sales/PaymentTotalsCards";
import AllocationEditor from "@/components/sales/AllocationEditor";
import PaymentDetails from "@/components/sales/PaymentDetails";
import ListPager from "@/components/mobile/ListPager";
import { METHOD_LABEL, groupByMonth, paymentTotals, paymentsCsv, type AllocationDraft, type Customer, type OpenOrder, type Payment } from "@/lib/paymentsView";
import CustomerName from "@/components/CustomerName";
import SmartPicker from "@/components/mobile/SmartPicker";
import { ChipGroup } from "@/components/mobile/ChipGroup";

export default function PaymentsPanel({ customers, canSeeBooks = false, canAllocate = false, canRecordHistory = false }: { customers: Customer[]; canSeeBooks?: boolean; canAllocate?: boolean; canRecordHistory?: boolean }) {
  const [idem] = useState(idemKeeper);
  /* The server pages the list (25 rows) and sends the totals cards' sums, so the screen no longer
     downloads every receipt ever taken. */
  const [payments, setPayments] = useState<Payment[] | null>(null);
  const [totals, setTotals] = useState<ReturnType<typeof paymentTotals>>(() => paymentTotals([], "", ""));
  const [total, setTotal] = useState(0);
  const [pageCount, setPageCount] = useState(1);
  const [unfiltered, setUnfiltered] = useState(0);
  const paymentDraft = useBusinessFormDraft("receipt-entry.v1", "new", () => {
    const selected = typeof window === "undefined" ? "" : new URLSearchParams(window.location.search).get("customer_id") ?? "";
    return { customerId: /^\d+$/.test(selected) ? selected : "", amount: "", method: "CASH",
      historicalSource: "", receivedAt: tehranTodayIso(), reference: "", note: "" };
  });
  const [customerId, setCustomerId] = paymentDraft.field("customerId");
  const [amount, setAmount] = paymentDraft.field("amount");
  const [method, setMethod] = paymentDraft.field("method");
  const [historicalSource, setHistoricalSource] = paymentDraft.field("historicalSource");
  const [receivedAt, setReceivedAt] = paymentDraft.field("receivedAt");
  const [reference, setReference] = paymentDraft.field("reference");
  const [note, setNote] = paymentDraft.field("note");
  const historical = receivedAt < tehranTodayIso();
  const [error, setError] = useState<string | null>(null);
  const [listError, setListError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();
  /* The tap flow remounts per opening (the key) so each recording starts on its first
     question; `open` only slides the sheet in and out. */
  const [flow, setFlow] = useState(() => autoOpenFlow("new", currentSearch()));

  const customerName = useMemo(() => {
    const m = new Map(customers.map((c) => [c.id, c.business_name]));
    return (id: number) => m.get(id) ?? "—";
  }, [customers]);

  /* Filters, page and the allocation editor are separate pieces of state rather than one
     blob, so clearing one does not reset the others. */
  const [fMethod, setFMethod] = useState("");
  const [fQuery, setFQuery] = useState("");
  const [fFrom, setFFrom] = useState("");
  const [fTo, setFTo] = useState("");
  const [fVoided, setFVoided] = useState<"hide" | "only" | "all">("hide");
  const [period, setPeriod] = useState<Period | "">("");
  /* A period chip sets the same from/to the date fields used to; tapping the chosen one again clears it. */
  function choosePeriod(p: Period | "") {
    setPeriod(p);
    const r = p === "" ? { from: "", to: "" } : periodRange(p, tehranTodayIso());
    setFFrom(r.from);
    setFTo(r.to);
    setPage(1);
  }
  const [page, setPage] = useState(1);
  const [loadedKey, setLoadedKey] = useState("");
  const [failedKey, setFailedKey] = useState("");
  const listRequest = useRef(0);
  const filters = new URLSearchParams({ voided: fVoided });
  if (fMethod) filters.set("method", fMethod);
  if (fQuery) filters.set("q", fQuery);
  if (fFrom) filters.set("from", fFrom);
  if (fTo) filters.set("to", fTo);
  const filterQuery = filters.toString();
  const listKey = `${filterQuery}&page=${page}`;
  const listFailed = failedKey === listKey;
  const listPending = loadedKey !== listKey && !listFailed;
  const isFiltered = Boolean(fMethod || fFrom || fTo || fQuery || fVoided !== "hide");
  const [editing, setEditing] = useState<Payment | null>(null);
  const [detail, setDetail] = useState<Payment | null>(null);
  const [allocLoading, setAllocLoading] = useState<number | null>(null);
  const [allocSaving, setAllocSaving] = useState(false);
  const allocationRequest = useRef(0);
  const savingAllocation = useRef(false);
  const [draft, setDraft] = useState<AllocationDraft[]>([]);
  const [openOrders, setOpenOrders] = useState<OpenOrder[]>([]);
  const [allocError, setAllocError] = useState<string | null>(null);

  /* A voided payment's money is GONE, so it is counted nowhere in the totals. Counting it
     and calling the result "collected this month" is the most misleading number this screen
     could print. */
  /* Today / week / month, by method: summed on the server (app/api/payments) with the same
     paymentTotals, from the live receipts of the last week and this month. */

  /* Jalali month sections. A flat list of 400 receipts is unreadable; grouped by month it is
     a story. The grouping is derived at render, never stored. */
  const months = useMemo(() => groupByMonth(payments ?? []), [payments]);

  const exportCsv = useCallback(async () => {
    setListError(null);
    try {
      const response = await fetch(`/api/payments?${filterQuery}&export=1`);
      const body = await response.json().catch(() => null);
      if (!response.ok || !Array.isArray(body?.payments)) throw new Error("Export unavailable");
      const blob = new Blob([paymentsCsv(body.payments as Payment[], customerName)], { type: "text/csv;charset=utf-8;" });
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = "payments.csv";
      a.click();
      URL.revokeObjectURL(a.href);
    } catch {
      setListError("خروجی ساخته نشد؛ دوباره تلاش کنید.");
    }
  }, [customerName, filterQuery]);

  function closeAllocation() {
    if (savingAllocation.current) return;
    const id = editing?.id;
    setEditing(null);
    setDraft([]);
    setAllocError(null);
    if (id) document.getElementById(`payment-allocation-${id}`)?.focus();
  }

  async function openAllocation(paymentId: number) {
    if (!canAllocate || savingAllocation.current) return;
    const ticket = ++allocationRequest.current;
    setAllocError(null);
    setAllocLoading(paymentId);
    try {
      const res = await fetch(`/api/payments/${paymentId}`);
      const body = await res.json().catch(() => null);
      if (ticket !== allocationRequest.current) return;
      if (!res.ok || !body?.payment) {
        setAllocError(friendlyError(body?.error, "تخصیص‌ها بارگذاری نشد؛ دوباره تلاش کنید"));
        return;
      }
      setOpenOrders(body.openOrders ?? []);
      setDraft((body.allocations ?? []).map((row: AllocationDraft) => ({ order_id: row.order_id, amount_toman: Number(row.amount_toman) })));
      setEditing(body.payment);
    } catch {
      if (ticket === allocationRequest.current) setAllocError("تخصیص‌ها بارگذاری نشد؛ دوباره تلاش کنید");
    } finally {
      if (ticket === allocationRequest.current) setAllocLoading(null);
    }
  }

  async function saveAllocation() {
    if (!editing || savingAllocation.current || allocLoading !== null) return;
    savingAllocation.current = true;
    setAllocSaving(true);
    setAllocError(null);
    try {
      const res = await fetch(`/api/payments/${editing.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ allocations: draft.filter((d) => d.amount_toman > 0) }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body?.ok) {
        setAllocError(friendlyError(body?.error, "تخصیص ذخیره نشد؛ دوباره تلاش کنید"));
        return;
      }
      savingAllocation.current = false;
      closeAllocation();
      void load();
    } catch {
      setAllocError("تخصیص ذخیره نشد؛ دوباره تلاش کنید");
    } finally {
      savingAllocation.current = false;
      setAllocSaving(false);
    }
  }

  const load = useCallback(async () => {
    const ticket = ++listRequest.current;
    setFailedKey("");
    try {
      const res = await fetch(`/api/payments?${listKey}`, { cache: "no-store" });
      const body = await res.json();
      if (ticket !== listRequest.current) return;
      if (!res.ok || !Array.isArray(body?.payments)) throw new Error("Payments unavailable");
      const lastPage = Math.max(1, Math.ceil(body.total / body.pageSize));
      if (page > lastPage) { setPage(lastPage); return; }
      setPayments(body.payments);
      if (body.totals) setTotals(body.totals);
      setTotal(body.total);
      setUnfiltered(body.unfiltered ?? 0);
      setPageCount(lastPage);
      setLoadedKey(listKey);
    } catch {
      if (ticket === listRequest.current) setFailedKey(listKey);
    }
  }, [listKey, page, setPage]);

  useRunAfterMount(load);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    // toToman reads Persian and Arabic digits and refuses anything that is not a number; the
    // old strip-everything-but-digits rewrite turned "1000.5" into 10005 and "-5" into 5.
    const amt = toToman(amount);
    if (!customerId || amt === null || amt <= 0) {
      setError("مشتری و مبلغ لازم است");
      return;
    }
    if (/[.٫]/.test(amount)) {
      setError("مبلغ را به تومان و بدون اعشار وارد کنید");
      return;
    }
    if (!isToman(amt)) {
      setError("مبلغ بیش از حد مجاز است");
      return;
    }
    setBusy(true);
    const revision = paymentDraft.revision();
    const res = await fetch("/api/payments", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(revision ? { "Idempotency-Key": revision } : idem.headers()),
        ...(paymentDraft.scope ? { "x-routeflow-sync-scope": paymentDraft.scope } : {}),
      },
      body: JSON.stringify({
        customer_id: Number(customerId),
        amount_toman: amt,
        method,
        received_at: receivedAt,
        reference: reference || null,
        note: note || null,
        historical_source: historical ? historicalSource : undefined,
      }),
    });
    setBusy(false);
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(friendlyError(body?.error, "دریافت ثبت نشد؛ دوباره تلاش کنید"));
      return;
    }
    idem.renew();
    flash();
    paymentDraft.clearSubmitted(revision, {
      customerId, method, receivedAt, amount: "", historicalSource: "", reference: "", note: "",
    });
    void load();
  }

  /* Voiding is asked on the row, in an in-app form, not a browser prompt: the wording matters.
     This no longer "deletes" a receipt. It posts a reversing journal, so the receipt stays in
     the ledger forever with a red line through it. A user who believes they are deleting will
     be surprised by the audit trail later, and a user who does not understand the reversal may
     hesitate to use the feature at all. So the form says what is about to happen, in both
     halves: the money goes, and the row stays. */
  const [voiding, setVoiding] = useState<{ id: number; reason: string } | null>(null);

  async function voidPayment(id: number, reason: string) {
    setListError(null);
    const res = await fetch(`/api/payments/${id}?action=void`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reason }),
    });
    if (res.ok) {
      setVoiding(null);
      void load();
    } else setListError(friendlyError((await res.json().catch(() => null))?.error, "دریافت ابطال نشد؛ دوباره تلاش کنید"));
  }

  return (
    <div dir="rtl" className="mx-auto flex max-w-3xl flex-col gap-6 p-4" data-preline-demo>
      {/* On a phone the form is replaced by the tap flow; the full form stays from md up,
          where backdating a receipt or typing a note is comfortable. */}
      <button data-tour="open:payment"
        type="button"
        onClick={() => setFlow((f) => ({ key: f.key + 1, open: true }))}
        className="inline-flex items-center justify-center gap-[var(--space-2)] rounded bg-accent px-4 py-3 text-base font-medium text-accent-ink md:hidden"
      >
        <Icon name="plus" size="md" />
        ثبت دریافت جدید
      </button>

      <form onSubmit={submit} className="hidden flex-col gap-3 rounded-lg border border-border bg-surface p-4 md:flex">
        <label className="flex flex-col gap-1 text-sm">
          مشتری
          <SmartPicker
            scope="customers"
            label="مشتری"
            items={customers.map((c) => ({ id: String(c.id), label: `${c.business_name} (${c.customer_code})` }))}
            value={customerId}
            onChange={setCustomerId}
          />
        </label>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            مبلغ (تومان)
            <FieldInput
              className="text-left font-mono"
              inputMode="numeric"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            روش
            <ChipGroup
              wrap
              group={{ id: "method", label: "روش", mode: "single", neutral: "__none", value: method, onChange: (v) => { if (v !== "__none") setMethod(v as string); },
                options: Object.entries(METHOD_LABEL).filter(([k]) => k !== "LEFTOVER" && k !== "CREDIT_NOTE").map(([k, v]) => ({ id: k, label: v })) }}
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1 text-sm">
            تاریخ
            <JalaliDateInput value={receivedAt} onChange={setReceivedAt} isDisabled={date => !canRecordHistory && date < tehranTodayIso()} required aria-label="تاریخ دریافت" />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            شمارهٔ پیگیری / کارت‌خوان
            <FieldInput
              
              value={reference}
              onChange={(e) => setReference(e.target.value)}
            />
          </label>
        </div>

        <label className="flex flex-col gap-1 text-sm">
          یادداشت
          <FieldInput  value={note} onChange={(e) => setNote(e.target.value)} />
        </label>

        {historical && <label className="grid gap-1 text-sm">
          منبع دریافت تاریخی
          <input value={historicalSource} onChange={event => setHistoricalSource(event.target.value)} required maxLength={500} />
        </label>}
        <p className="text-xs text-text-muted">
          {historical ? "دریافت تاریخی ابتدا به حساب مشتری می‌نشیند. سپس آن را به فاکتور مربوط تخصیص دهید."
            : "مبلغ به‌صورت خودکار روی قدیمی‌ترین سفارش‌های تسویه‌نشده تخصیص می‌یابد؛ باقی‌مانده به حساب مشتری می‌نشیند."}
        </p>

        {error && <p className="text-sm text-danger" role="alert">{error}</p>}
        <button
          type="submit"
          disabled={busy}
          className="inline-flex items-center justify-center gap-[var(--space-2)] rounded bg-accent px-4 py-2 text-sm text-white disabled:opacity-50"
        >
          <BusyIcon busy={busy} done={done} name="check" />
          {busy ? "در حال ثبت…" : done ? "ثبت شد" : "ثبت دریافت"}
        </button>
      </form>

      <div className="flex flex-col gap-3">
        <h2 className="sechead__title">خلاصهٔ دریافتی‌ها</h2>
        {/* Voided receipts are excluded from every figure here: the money was given back,
            so counting it would be the most misleading number this screen could print. */}
<PaymentTotalsCards totals={totals} />
        <h2 className="sechead__title">دریافت‌ها</h2>
        <SearchDateToolbar key={JSON.stringify([fQuery, fFrom, fTo])} query={{ q: fQuery, from: fFrom, to: fTo }}
          label="جستجوی دریافت‌ها" placeholder="نام یا کد مشتری، شمارهٔ پیگیری" maxLength={100}
          onApply={(draft) => {
            setFQuery(draft.q);
            if (draft.from !== fFrom || draft.to !== fTo) setPeriod("");
            setFFrom(draft.from); setFTo(draft.to); setPage(1);
          }} />
        <details className="card p-2">
          <summary className="touch cursor-pointer gap-2"><Icon name="filter" size="sm" /> فیلترهای دریافت</summary>
        <FilterChips
          groups={[
            {
              id: "period",
              label: "بازه",
              mode: "single",
              options: PERIODS.filter((x) => x !== "all" && x !== "custom").map((x) => ({ id: x, label: PERIOD_LABEL[x] })),
              value: period,
              onChange: (v) => { choosePeriod(v as Period); },
            },
            {
              id: "method",
              label: "روش",
              mode: "single",
              options: Object.entries(METHOD_LABEL).map(([k, v]) => ({ id: k, label: v })),
              value: fMethod,
              onChange: (v) => { setFMethod(v as string); setPage(1); },
            },
            {
              id: "voided",
              label: "باطال‌شده‌ها",
              mode: "single",
              neutral: "hide",
              options: [{ id: "only", label: "فقط باطال‌شده‌ها" }, { id: "all", label: "همه با باطال‌شده‌ها" }],
              value: fVoided,
              sheet: true,
              onChange: (v) => { setFVoided(v as "hide" | "only" | "all"); setPage(1); },
            },
          ]}
        />
        </details>
        {listError && <p className="text-sm text-danger" role="alert">{listError}</p>}
        <div className="flex flex-wrap items-end gap-2 text-sm">
          <button type="button" disabled={listPending || listFailed || total === 0} className="btn ghost touch"
            onClick={() => void exportCsv()}>
            <Icon name="download" size="sm" />
            خروجی CSV
          </button>
          {isFiltered && <button type="button" className="btn ghost touch" onClick={() => {
            choosePeriod(""); setFMethod(""); setFVoided("hide"); setFQuery("");
          }}><Icon name="x" size="sm" /> پاک کردن فیلترها</button>}
          <span className="ms-auto text-xs text-text-muted">
            {!listPending && !listFailed && `${total.toLocaleString("fa-IR")} ردیف`}
          </span>
        </div>

        {listFailed ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="alert">دریافت‌ها بارگذاری نشدند.</p>
            <button type="button" className="btn ghost touch" onClick={() => void load()}><Icon name="refresh" size="sm" /> تلاش دوباره</button>
          </div>
        ) : listPending || payments === null ? (
          <p role="status" className="text-sm text-text-muted">در حال بارگذاری…</p>
        ) : total === 0 ? (
          isFiltered ? <FilteredEmpty
            title="دریافتی با این فیلترها یافت نشد."
            hidden={unfiltered}
            onClear={() => { choosePeriod(""); setFMethod(""); setFVoided("hide"); setFQuery(""); }}
          /> : <p role="status" className="text-sm text-text-muted">هنوز دریافتی ثبت نشده است.</p>
        ) : (
          <>
            {months.map(([key, rows]) => (
              <section key={key} className="flex flex-col gap-1">
                <SectionHead title={key} as="h3" />
                <CardTable className="w-full text-sm">
                  <thead className="text-text-faint">
                    <tr>
                      <th className="p-2 text-right">مشتری</th>
                      <th className="p-2 text-right">مبلغ</th>
                      <th className="p-2 text-right">روش</th>
                      <th className="p-2 text-right">تاریخ</th>
                      <th className="p-2" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((p) => (
                      <Fragment key={p.id}>
                      <tr className="border-b border-border last:border-0">
                        <td className="p-2"><CustomerName id={p.customer_id} name={customerName(p.customer_id)} /></td>
                        <td
                          className={`p-2 text-left font-mono ${p.voided_at ? "line-through opacity-50" : ""}`}
                        >
                          {faToman(p.amount_toman)}
                          {p.voided_at ? (
                            <span className="ms-2 text-xs text-danger">
                              ابطال‌شده{p.void_reason ? ` — ${p.void_reason}` : ""}
                            </span>
                          ) : null}
                        </td>
                        <td className="p-2">{METHOD_LABEL[p.method] ?? p.method}</td>
                        <td className="p-2">
                          {faJalaliDateTime(p.received_at)}
                          {p.place ? (
                            <Link href={placeHref(p.place)} aria-label="جای ثبت روی نقشه" title="جای ثبت روی نقشه"
                              className="ms-1 inline-flex min-h-11 min-w-11 items-center justify-center align-middle text-text-muted hover:text-accent">
                              <Icon name="map-pin" size="sm" />
                            </Link>
                          ) : null}
                        </td>
                        <td className="p-2 text-left">
                          <button type="button" className="btn ghost touch" aria-haspopup="dialog"
                            onClick={() => setDetail(p)} aria-label={`جزئیات دریافت ${faToman(p.amount_toman)}`}>
                            <Icon name="eye" size="sm" /> جزئیات
                          </button>
                          {/* B3: a voided payment still has its books (the receipt and its reversal). */}
                          {canSeeBooks && p.voided_at ? <BooksButton doc="payment" id={p.id} /> : null}
                          {p.voided_at ? null : (
                            <span className="flex items-center justify-end gap-2">
                              <button
                                type="button"
                                className="inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent max-md:min-h-11 max-md:min-w-11 max-md:justify-center"
                                onClick={() => setVoiding({ id: p.id, reason: "" })}
                              >
                                <Icon name="undo" size="sm" />
                                ابطال + ثبت معکوس
                              </button>
                              {canAllocate && <button type="button" id={`payment-allocation-${p.id}`}
                                className="touch inline-flex items-center gap-1 text-xs text-text-muted hover:text-accent"
                                disabled={allocSaving || allocLoading !== null || (editing !== null && editing.id !== p.id)}
                                aria-expanded={editing?.id === p.id}
                                onClick={() => editing?.id === p.id ? closeAllocation() : void openAllocation(p.id)}
                              >
                                <Icon name="link" size="sm" />
                                {allocLoading === p.id ? "در حال خواندن تخصیص…" : "تخصیص"}
                              </button>}
                              {canSeeBooks ? <BooksButton doc="payment" id={p.id} /> : null}
                            </span>
                          )}
                        </td>
                      </tr>
                      {voiding?.id === p.id && (
                        <tr className="border-b border-border last:border-0">
                          <td colSpan={5} className="p-2">
                            <div className="flex flex-col gap-2 rounded border border-border p-2">
                              <p className="m-0 text-xs text-text-muted">
                                این کار دریافت را حذف نمی‌کند: یک سند معکوس در دفتر ثبت می‌شود و ردیف اصلی خط‌خورده باقی می‌ماند.
                              </p>
                              <label className="flex flex-col gap-1 text-xs text-text-muted">دلیل ابطال دریافت<FieldInput
                                className="w-full"
                                placeholder="دلیل ابطال را بنویسید"
                                value={voiding.reason}
                                onChange={(e) => setVoiding({ ...voiding, reason: e.target.value })}
                              /></label>
                              <div className="flex flex-wrap gap-2">
                                <button
                                  type="button"
                                  disabled={!voiding.reason.trim()}
                                  onClick={() => void voidPayment(p.id, voiding.reason.trim())}
                                  className="rounded border border-danger px-3 py-1 text-xs text-danger disabled:opacity-50"
                                >
                                  <Icon name="undo" size="sm" />
                                  ابطال دریافت و ثبت سند معکوس
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setVoiding(null)}
                                  className="rounded border border-border px-3 py-1 text-xs"
                                >
                                  <Icon name="x" size="sm" />
                                  انصراف از ابطال
                                </button>
                              </div>
                            </div>
                          </td>
                        </tr>
                      )}
                      </Fragment>
                    ))}
                  </tbody>
                </CardTable>
              </section>
            ))}

            <ListPager page={page} pageCount={pageCount} onPage={setPage} />
          </>
        )}

        {!editing && allocError && <p role="alert" className="text-sm text-crit">{allocError}</p>}
        {editing && <AllocationEditor key={editing.id} payment={editing} draft={draft} setDraft={setDraft}
          openOrders={openOrders} error={allocError} saving={allocSaving || allocLoading !== null}
          onSave={() => void saveAllocation()} onCancel={closeAllocation} /> }
      </div>
      {detail && <PaymentDetails key={detail.id} paymentId={detail.id} customer={customerName(detail.customer_id)}
        canAllocate={canAllocate} onClose={() => setDetail(null)} />}
      {flow.key > 0 && (
        <PaymentFlow
          key={flow.key}
          open={flow.open}
          customers={customers}
          customerId={customerId ? Number(customerId) : undefined}
          onRecorded={() => void load()}
          onClose={() => setFlow((f) => ({ ...f, open: false }))}
          onReopen={() => setFlow((f) => ({ ...f, open: true }))}
        />
      )}
    </div>
  );
}
