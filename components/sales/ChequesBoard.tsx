"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import BooksButton from "@/components/accounting/BooksButton";
import { FieldInput } from "@/components/FieldInput";
import { chequeBulk, toggleId } from "@/lib/selection";
import { useDragSelect } from "@/lib/useDragSelect";
import DecisionDeck from "@/components/mobile/DecisionDeck";
import { CHEQUE_CHOICES, chequeRequest, chequesDue } from "@/lib/decisions";
import { addDaysIso } from "@/lib/flows/dates";
import SwipeRow from "@/components/mobile/SwipeRow";
import { useUndoableAction } from "@/components/tapflow/useUndoableAction";
import { isToman, toToman } from "@/lib/money";
import { tehranTodayIso, faJalaliDate } from "@/lib/jalali";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import JalaliDateInput from "@/components/meridian/JalaliDateInput";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState } from "react";
import { idemKeeper } from "@/lib/idemKey";
import { chequeAgenda } from "@/lib/chequeAgenda";
import CustomerName from "@/components/CustomerName";
import SectionHead from "@/components/meridian/SectionHead";
import { faNum, faToman } from "@/lib/format";
import PaymentFlow from "@/components/flows/PaymentFlow";
import { CHEQUE_STATUS_LABEL, CHEQUE_TRANSITIONS, type ChequeStatus } from "@/lib/chequeStates";
import SmartPicker from "@/components/mobile/SmartPicker";
import DepositBankSheet from "@/components/sales/DepositBankSheet";

interface Customer {
  id: number;
  business_name: string;
  customer_code: string;
}

interface Cheque {
  id: number;
  customer_id: number;
  amount_toman: number;
  cheque_no: string;
  bank_name: string | null;
  due_date: string;
  status: ChequeStatus;
}

const COLUMNS: ChequeStatus[] = ["in_hand", "deposited", "bounced"];

export default function ChequesBoard({ customers, canSeeBooks = false, canRecordHistory = false }: { customers: Customer[]; canSeeBooks?: boolean; canRecordHistory?: boolean }) {
  const router = useRouter();
  const [idem] = useState(idemKeeper);
  const [cheques, setCheques] = useState<Cheque[] | null>(null);
  const [effectiveOn, setEffectiveOn] = useState("");
  const [source, setSource] = useState("");
  const [error, setError] = useState<string | null>(null);
  /* Phone entry is the tap flow, remounted per opening; the form below stays from md up. */
  const [flow, setFlow] = useState({ key: 0, open: false });
  const localDraft = useBusinessFormDraft("cheque-entry.v1","new",() => ({ form:{
    customer_id: "",
    amount_toman: "",
    cheque_no: "",
    bank_name: "",
    due_date: tehranTodayIso(),
    received_at: tehranTodayIso(),
  } }));
  const [form,setForm] = localDraft.field("form");

  const customerName = useMemo(() => {
    const m = new Map(customers.map((c) => [c.id, c.business_name]));
    return (id: number) => m.get(id) ?? "—";
  }, [customers]);

  const load = useCallback(async () => {
    const res = await fetch("/api/cheques");
    const body = await res.json().catch(() => null);
    setCheques(res.ok ? body.cheques : []);
  }, []);

  useRunAfterMount(load);

  const today = tehranTodayIso();

  async function record(e: React.FormEvent) {
    const revision = localDraft.revision();
    e.preventDefault();
    setError(null);
    const amt = toToman(form.amount_toman);
    if (/[.٫]/.test(form.amount_toman)) {
      setError("مبلغ را به تومان و بدون اعشار وارد کنید");
      return;
    }
    if (amt !== null && !isToman(amt)) {
      setError("مبلغ بیش از حد مجاز است");
      return;
    }
    if (!form.customer_id || amt === null || amt <= 0 || !form.cheque_no) {
      setError("مشتری، مبلغ و شمارهٔ چک لازم است");
      return;
    }
    const res = await fetch("/api/cheques", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(revision ? { "Idempotency-Key":revision } : idem.headers()),
        ...(localDraft.scope ? { "x-routeflow-sync-scope":localDraft.scope } : {}) },
      body: JSON.stringify({
        customer_id: Number(form.customer_id),
        amount_toman: amt,
        cheque_no: form.cheque_no,
        bank_name: form.bank_name || null,
        due_date: form.due_date,
        received_at: form.received_at,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(friendlyError(body?.error, "چک ثبت نشد؛ دوباره تلاش کنید"));
      return;
    }
    idem.renew();
    localDraft.clearSubmitted(revision,{ form:{ ...form,amount_toman:"",cheque_no:"",bank_name:"" } });
    void load();
  }

  /** The replacement cheque being entered on one card. It is a form on the card, not a
   *  browser prompt: a prompt cannot show the Shamsi date picker, so it asked for an ISO date
   *  to be typed by hand. */
  const [replacing, setReplacing] = useState<{ id: number; cheque_no: string; due_date: string } | null>(null);

  async function advance(id: number, to: ChequeStatus, replacement?: { cheque_no: string; due_date: string }) {
    if (to === "replaced" && !replacement) {
      setReplacing({ id, cheque_no: "", due_date: today });
      return;
    }
    const res = await fetch(`/api/cheques/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "advance", to, replacement,
        effective_on: canRecordHistory && effectiveOn ? effectiveOn : undefined, source }),
    });
    if (res.ok) {
      setReplacing(null);
      setEffectiveOn("");
      setSource("");
      void load();
    } else setError(friendlyError((await res.json().catch(() => null))?.error, "تغییر وضعیت چک انجام نشد؛ دوباره تلاش کنید"));
  }

  /* A swipe moves a cheque one step and ends in the 5 s undo (the buttons below keep the plain,
     immediate path). Only the two moves a collector makes all day are swipes: start is the good
     outcome, end is the bounce; anything with a form (replacing) stays a button. */
  const undoable = useUndoableAction();
  const SWIPE: Partial<Record<ChequeStatus, { start: ChequeStatus; end: ChequeStatus }>> = {
    in_hand: { start: "deposited", end: "bounced" },
    deposited: { start: "cleared", end: "bounced" },
  };
  const swipeAction = (c: Cheque, to: ChequeStatus, icon: "check" | "x", tone: "good" | "bad") => ({
    label: CHEQUE_STATUS_LABEL[to],
    icon,
    tone,
    run: () =>
      undoable.run({
        message: `چک ${c.cheque_no} · «${CHEQUE_STATUS_LABEL[to]}» شد`,
        send: async () => {
          const res = await fetch(`/api/cheques/${c.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "advance", to }),
          });
          return res.ok ? { ok: true } : { ok: false, error: ((await res.json().catch(() => null)) as { error?: string } | null)?.error };
        },
        failure: "تغییر وضعیت چک انجام نشد؛ دوباره تلاش کنید",
        onDone: () => void load(),
      }),
  });

  /* «تصمیم‌گیری سریع»: the cheques due within a week as a deck, one verdict per card. The deck
     gets a snapshot taken when it opens, so it does not reshuffle as verdicts refresh the board. */
  const [deck, setDeck] = useState<{ key: number; open: boolean; items: Cheque[] }>({ key: 0, open: false, items: [] });
  const openDeck = () =>
    setDeck((d) => ({ key: d.key + 1, open: true, items: chequesDue(cheques ?? [], addDaysIso(today, 7)) }));
  const decideCheque = (c: Cheque, to: string) =>
    undoable.run({
      message: `چک ${c.cheque_no} · «${CHEQUE_STATUS_LABEL[to as ChequeStatus]}» شد`,
      send: async () => {
        const res = await fetch(`/api/cheques/${c.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(chequeRequest(to)),
        });
        return res.ok ? { ok: true } : { ok: false, error: ((await res.json().catch(() => null)) as { error?: string } | null)?.error };
      },
      failure: "تغییر وضعیت چک انجام نشد؛ دوباره تلاش کنید",
      onDone: () => void load(),
    });

  /* Selection mode: a long press on a card (or «انتخاب چند چک») starts it; a tap then toggles a card
     and the bar moves all the picked cheques one step in a single undoable action. */
  const [picked, setPicked] = useState<Set<number> | null>(null);
  // Once picking, a finger can slide down the tick boxes to pick (or drop) many at once.
  const tick = useDragSelect(picked ?? new Set(), setPicked);
  const [bankSheet, setBankSheet] = useState(false);
  const bulk = (to: ChequeStatus, bankAccountId: number | null = null) => {
    const { ids, skipped } = chequeBulk(cheques ?? [], picked ?? new Set(), to);
    if (ids.length === 0) {
      setError("هیچ‌کدام از چک‌های انتخاب‌شده به این وضعیت نمی‌روند");
      return;
    }
    let slip: number | null = null;
    undoable.run({
      message: `${faNum(ids.length)} چک «${CHEQUE_STATUS_LABEL[to]}» شد${skipped ? ` · ${faNum(skipped)} مورد انجام نشد` : ""}`,
      send: async () => {
        if (to === "deposited") {
          // D2: all together under one numbered slip.
          const res = await fetch("/api/cheques/deposit", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids, bankAccountId }) });
          const j = (await res.json().catch(() => null)) as { error?: string; slip?: number } | null;
          if (!res.ok) return { ok: false, error: j?.error };
          slip = j?.slip ?? null;
          return { ok: true };
        }
        for (const id of ids) {
          const res = await fetch(`/api/cheques/${id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ action: "advance", to }),
          });
          if (!res.ok) return { ok: false, error: ((await res.json().catch(() => null)) as { error?: string } | null)?.error };
        }
        return { ok: true };
      },
      failure: "تغییر وضعیت چک‌ها کامل انجام نشد؛ دوباره تلاش کنید",
      onDone: () => {
        setPicked(null);
        void load();
        if (slip) router.push(`/finance/cheques/slips/${slip}`);
      },
    });
  };

  const byStatus = (s: ChequeStatus) => (cheques ?? []).filter((c) => c.status === s);

  return (
    <div dir="rtl" className="mx-auto flex max-w-5xl flex-col gap-6 p-4">
      <h1 className="text-lg font-bold text-text">چک‌ها</h1>

      <button data-tour="open:cheque"
        type="button"
        onClick={() => setFlow((f) => ({ key: f.key + 1, open: true }))}
        className="inline-flex items-center justify-center gap-[var(--space-2)] rounded bg-accent px-4 py-3 text-base font-medium text-accent-ink md:hidden"
      >
        <Icon name="plus" size="md" />
        ثبت چک جدید
      </button>

      <button
        type="button"
        onClick={openDeck}
        className="inline-flex items-center justify-center gap-[var(--space-2)] rounded border border-border px-4 py-3 text-base text-text md:hidden"
      >
        <Icon name="check" size="md" />
        تصمیم‌گیری سریع چک‌های نزدیک
      </button>
      {deck.key > 0 && (
        <DecisionDeck
          key={deck.key}
          open={deck.open}
          title="چک‌های نزدیک به سررسید"
          items={deck.items}
          keyOf={(c) => c.id}
          choices={CHEQUE_CHOICES}
          onDecide={decideCheque}
          onClose={() => setDeck((d) => ({ ...d, open: false }))}
          render={(c) => (
            <>
              <strong>{customerName(c.customer_id)}</strong>
              <span>{faToman(c.amount_toman)}</span>
              <span className="text-text-muted">
                چک {c.cheque_no}{c.bank_name ? ` · ${c.bank_name}` : ""} · سررسید {faJalaliDate(c.due_date)}
                {c.due_date < today ? " (گذشته)" : ""}
              </span>
            </>
          )}
        />
      )}

      {picked === null ? (
        <button
          type="button"
          onClick={() => setPicked(new Set())}
          className="inline-flex items-center justify-center gap-[var(--space-2)] rounded border border-border px-4 py-3 text-base text-text md:hidden"
        >
          <Icon name="check" size="md" />
          انتخاب چند چک
        </button>
      ) : (
        <div className="sticky top-0 z-10 flex flex-wrap items-center gap-2 rounded border border-accent bg-surface p-2" role="status">
          <span className="text-sm">{faNum(picked.size)} چک انتخاب شد</span>
          <button type="button" disabled={picked.size === 0} onClick={() => setBankSheet(true)} className="touch rounded border border-border px-3 text-sm disabled:opacity-40">
            <Icon name="check" size="sm" />
            به بانک سپرده شد
          </button>
          <button type="button" disabled={picked.size === 0} onClick={() => bulk("bounced")} className="touch rounded border border-border px-3 text-sm text-crit disabled:opacity-40">
            <Icon name="x" size="sm" />
            برگشت خورد
          </button>
          <button type="button" onClick={() => setPicked(null)} className="touch rounded px-3 text-sm text-text-muted">
            <Icon name="x" size="sm" />
            پایان انتخاب
          </button>
        </div>
      )}

      {bankSheet ? (
        <DepositBankSheet
          count={picked?.size ?? 0}
          onClose={() => setBankSheet(false)}
          onPick={(bank) => {
            setBankSheet(false);
            bulk("deposited", bank);
          }}
        />
      ) : null}

      <form onSubmit={record} className="hidden gap-3 rounded-lg border border-border bg-surface p-4 md:grid md:grid-cols-3">
        <SmartPicker
          scope="customers"
          label="مشتری"
          items={customers.map((c) => ({ id: String(c.id), label: c.business_name }))}
          value={form.customer_id}
          onChange={(id) => setForm((f) => ({ ...f, customer_id: id }))}
        />
        <label className="flex flex-col gap-1 text-xs text-text-muted">مبلغ (تومان)<FieldInput
          className="text-left font-mono w-full"
         
          inputMode="numeric"
          value={form.amount_toman}
          onChange={(e) => setForm((f) => ({ ...f, amount_toman: e.target.value }))}
        /></label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">شمارهٔ چک<FieldInput
          className="w-full"
         
          value={form.cheque_no}
          onChange={(e) => setForm((f) => ({ ...f, cheque_no: e.target.value }))}
        /></label>
        <label className="flex flex-col gap-1 text-xs text-text-muted">بانک<FieldInput
          className="w-full"
         
          value={form.bank_name}
          onChange={(e) => setForm((f) => ({ ...f, bank_name: e.target.value }))}
        /></label>
        <label className="col-span-2 flex items-center gap-2 text-xs text-text-muted md:col-span-1">
          سررسید
          <JalaliDateInput value={form.due_date} onChange={(iso) => setForm((f) => ({ ...f, due_date: iso }))} aria-label="تاریخ سررسید" />
        </label>
        {canRecordHistory && <JalaliDateInput value={form.received_at}
          onChange={iso => setForm(current => ({ ...current, received_at: iso }))}
          aria-label="تاریخ دریافت چک" placeholder="تاریخ دریافت چک" />}
        <button type="submit" className="col-span-2 inline-flex items-center justify-center gap-[var(--space-2)] rounded bg-accent px-4 py-2 text-sm text-white md:col-span-1">
          <Icon name="check" size="md" />
          ثبت چک
        </button>
        {error && <p className="col-span-full text-sm text-danger">{error}</p>}
      </form>

      {canRecordHistory && <section className="grid gap-2 rounded-lg border border-border bg-surface p-3">
        <SectionHead title="تاریخ تغییر وضعیت تاریخی چک" as="h3" />
        <JalaliDateInput value={effectiveOn} onChange={setEffectiveOn} aria-label="تاریخ تغییر وضعیت چک"
          placeholder="برای تغییر وضعیت تاریخی تاریخ گذشته را انتخاب کنید" />
        {effectiveOn && <label className="grid gap-1">منبع تغییر وضعیت
          <FieldInput value={source} maxLength={500} onChange={event => setSource(event.target.value)} />
        </label>}
      </section>}

      {/* T8: cheques in hand by the day they fall due, with the sum for each day */}
      {chequeAgenda(cheques ?? []).length > 0 ? (
        <section aria-label="سررسید چک‌ها" className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3" data-tour="cheque-agenda">
          <SectionHead title="سررسید چک‌های در دست" as="h3" />
          <ul className="m-0 flex list-none flex-col gap-2 p-0">
            {chequeAgenda(cheques ?? []).map((d) => (
              <li key={d.date} className="flex flex-col gap-1 border-b border-border pb-2 last:border-0 last:pb-0">
                <div className="flex justify-between text-sm">
                  <strong>{faJalaliDate(d.date)}{d.date < today ? " (گذشته)" : d.date === today ? " (امروز)" : ""}</strong>
                  <span className="tnum">{faToman(d.totalToman)}</span>
                </div>
                {d.items.map((c) => (
                  <div key={c.id} className="flex justify-between gap-2 text-xs text-text-muted">
                    <CustomerName id={c.customer_id} name={customerName(c.customer_id)} />
                    <span className="tnum">{faToman(c.amount_toman)}</span>
                  </div>
                ))}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="grid gap-4 md:grid-cols-3">
        {COLUMNS.map((col) => (
          <div key={col} className="flex flex-col gap-2 rounded-lg border border-border bg-surface p-3">
            <h2 className="sechead__title">
              {CHEQUE_STATUS_LABEL[col]} ({byStatus(col).length})
            </h2>
            {byStatus(col).map((c) => {
              const overdue = col === "in_hand" && c.due_date < today;
              return (
                <div key={c.id} className="overflow-hidden rounded border border-border bg-bg text-sm">
                  <SwipeRow
                    ownButtons={false}
                    onLongPress={() => setPicked((p) => toggleId(p ?? new Set(), c.id))}
                    start={!picked && SWIPE[c.status] ? swipeAction(c, SWIPE[c.status]!.start, "check", "good") : undefined}
                    end={!picked && SWIPE[c.status] ? swipeAction(c, SWIPE[c.status]!.end, "x", "bad") : undefined}
                  >
                  <div className="p-2" onClick={picked ? () => setPicked(toggleId(picked, c.id)) : undefined}>
                  {picked && (
                    <button
                      type="button"
                      aria-pressed={picked.has(c.id)}
                      className="picktick mb-1 inline-flex min-h-11 items-center gap-1 text-xs text-accent"
                      {...tick(c.id)}
                    >
                      <Icon name={picked.has(c.id) ? "check" : "plus"} size="sm" />
                      {picked.has(c.id) ? "انتخاب شده" : "برای انتخاب لمس کنید یا بکشید"}
                    </button>
                  )}
                  <div className="flex justify-between">
                    <span>{customerName(c.customer_id)}</span>
                    <span className="font-mono">{faToman(c.amount_toman)}</span>
                  </div>
                  <div className="text-xs text-text-faint">
                    چک {c.cheque_no} · سررسید {faJalaliDate(c.due_date)}
                    {overdue && <span className="mr-1 text-danger"> (گذشته)</span>}
                  </div>
                  <div className="mt-1 flex flex-wrap gap-1">
                    {CHEQUE_TRANSITIONS[c.status].map((to) => (
                      <button
                        key={to}
                        onClick={() => advance(c.id, to)}
                        className="rounded border border-border px-2 py-0.5 touch text-xs hover:border-accent"
                      >
                        <Icon name="wallet" size="md" />
                        {`تغییر وضعیت به «${CHEQUE_STATUS_LABEL[to]}»`}
                      </button>
                    ))}
                    {canSeeBooks ? <BooksButton doc="cheque" id={c.id} /> : null}
                  </div>
                  </div>
                  </SwipeRow>
                  {replacing?.id === c.id && (
                    <div className="m-2 flex flex-col gap-2 rounded border border-border p-2">
                      <label className="flex flex-col gap-1 text-xs text-text-muted">شمارهٔ چک جایگزین<FieldInput
                        className="text-left font-mono w-full"
                       
                        value={replacing.cheque_no}
                        onChange={(e) => setReplacing({ ...replacing, cheque_no: e.target.value })}
                      /></label>
                      <label className="flex items-center gap-1 text-xs text-text-muted">
                        سررسید چک جایگزین
                        <JalaliDateInput
                          value={replacing.due_date}
                          onChange={(iso) => setReplacing({ ...replacing, due_date: iso })}
                          aria-label="سررسید چک جایگزین"
                        />
                      </label>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={!replacing.cheque_no.trim() || !replacing.due_date}
                          onClick={() => void advance(c.id, "replaced", { cheque_no: replacing.cheque_no.trim(), due_date: replacing.due_date })}
                          className="rounded bg-accent px-3 py-1 text-xs text-white disabled:opacity-50"
                        >
                          <Icon name="check" size="sm" />
                          ثبت چک جایگزین
                        </button>
                        <button
                          type="button"
                          onClick={() => setReplacing(null)}
                          className="rounded border border-border px-3 py-1 text-xs"
                        >
                          <Icon name="x" size="sm" />
                          انصراف از جایگزینی چک
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      {flow.key > 0 && (
        <PaymentFlow
          key={flow.key}
          open={flow.open}
          customers={customers}
          method="CHEQUE"
          onRecorded={() => void load()}
          onClose={() => setFlow((f) => ({ ...f, open: false }))}
          onReopen={() => setFlow((f) => ({ ...f, open: true }))}
        />
      )}
    </div>
  );
}
