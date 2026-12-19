"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { FieldInput } from "@/components/FieldInput";
import { ProgressBar } from "@heroui/react";
import SmartPicker from "@/components/mobile/SmartPicker";
import KeypadField from "@/components/mobile/KeypadField";
import { tehranTodayIso, faJalaliDate, faJalaliDateTime } from "@/lib/jalali";
import { useRunAfterMount } from "@/lib/useRunAfterMount";
import { friendlyError } from "@/lib/userMessage";
import { Icon } from "@/components/meridian/Icon";
import JalaliDateInput from "@/components/meridian/JalaliDateInput";
import { Fragment, useCallback, useMemo, useState } from "react";
import { labelCells } from "@/lib/tableCards";
import { faNum } from "@/lib/format";
import { BATCH_STATUS_LABEL, BATCH_TRANSITIONS, type BatchStatus } from "@/lib/batchStates";

interface Product {
  id: number;
  name: string;
  base_unit: string;
}

interface Batch {
  id: number;
  product_id: number;
  batch_code: string;
  supplier_batch_ref: string | null;
  expiry_date: string | null;
  status: BatchStatus;
  on_hand: number;
  qty_received_base: number;
}

interface TraceDelivery {
  order_no: string;
  customer_name: string;
  base_qty: number;
  delivered_at: string | null;
}

const MANUAL_MOVES: BatchStatus[] = ["active", "quarantined", "recalled"];

/** The column titles, which a phone card repeats in front of each value (lib/tableCards). */
const HEAD = ["کالا", "کد", "انقضا", "موجودی", "وضعیت", ""];
const BATCH_COLORS: Record<BatchStatus, string> = {
  active: "var(--success)",
  quarantined: "var(--warning)",
  recalled: "var(--danger)",
  expired: "var(--text-faint)",
  depleted: "var(--border-strong)",
};

export default function BatchesPanel({ products, canManageProducts = false }: { products: Product[]; canManageProducts?: boolean }) {
  const [batches, setBatches] = useState<Batch[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [traceFor, setTraceFor] = useState<number | null>(null);
  /* The batch whose «فراخوان» button has been pressed once: that row's buttons turn into the
     question (no dialog, nothing moves), and only «بله» sends. */
  const [recallArmed, setRecallArmed] = useState<number | null>(null);
  const [trace, setTrace] = useState<TraceDelivery[] | null>(null);
  const draft = useBusinessFormDraft("batch-entry.v1", "new", () => ({ form: {
    product_id: "",
    batch_code: "",
    supplier_batch_ref: "",
    produced_at: "",
    expiry_date: "",
    qty_received_base: "",
  } }));
  const [form, setForm] = draft.field("form");

  const productName = useMemo(() => {
    const m = new Map(products.map((p) => [p.id, p.name]));
    return (id: number) => m.get(id) ?? "—";
  }, [products]);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      const res = await fetch("/api/sales/batches", { cache: "no-store" });
      const body = await res.json();
      if (!res.ok || !Array.isArray(body?.batches)) throw new Error("Batches unavailable");
      setBatches(body.batches);
    } catch {
      setLoadFailed(true);
    }
  }, []);

  useRunAfterMount(load);

  const today = tehranTodayIso();

  async function create(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    const qty = Number(form.qty_received_base.replace(/[^\d.]/g, ""));
    if (!form.product_id || !(qty > 0)) {
      setError("کالا و مقدار دریافتی لازم است");
      return;
    }
    const revision = draft.revision();
    const res = await fetch("/api/sales/batches", {
      method: "POST",
      headers: { "Content-Type": "application/json", ...draft.requestHeaders(revision) },
      body: JSON.stringify({
        product_id: Number(form.product_id),
        batch_code: form.batch_code || null,
        supplier_batch_ref: form.supplier_batch_ref || null,
        produced_at: form.produced_at || null,
        expiry_date: form.expiry_date || null,
        qty_received_base: qty,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok) {
      setError(friendlyError(body?.error, "سری ساخت ثبت نشد؛ دوباره تلاش کنید"));
      return;
    }
    draft.clearSubmitted(revision, { form: { ...form, batch_code: "", supplier_batch_ref: "", qty_received_base: "" } });
    void load();
  }

  async function setStatus(id: number, to: BatchStatus) {
    // A recall raises a reminder for every customer who received the lot, and recalled is a dead end
    // (it can only go to depleted), so its button asks first (recallArmed); quarantine is reversible
    // and does not.
    setRecallArmed(null);
    const res = await fetch(`/api/sales/batches/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "status", to }),
    });
    if (res.ok) void load();
    else setError(friendlyError((await res.json().catch(() => null))?.error, "تغییر وضعیت سری ساخت انجام نشد؛ دوباره تلاش کنید"));
  }

  async function openTrace(id: number) {
    if (traceFor === id) {
      setTraceFor(null);
      setTrace(null);
      return;
    }
    setTraceFor(id);
    setTrace(null);
    const res = await fetch(`/api/sales/batches/${id}/trace`);
    const body = await res.json().catch(() => null);
    setTrace(res.ok ? body.deliveries : []);
  }

  return (
    <div dir="rtl" className="mx-auto flex max-w-4xl flex-col gap-6 p-4">
      <form onSubmit={create} className="grid grid-cols-2 gap-3 rounded-lg border border-border bg-surface p-4 md:grid-cols-3">
        <SmartPicker
          scope="batch-products"
          manage={canManageProducts ? { label: "افزودن یا مدیریت کالاها", href: "/sales/products" } : undefined}
          label="کالا"
          items={products.map((p) => ({ id: String(p.id), label: p.name }))}
          value={form.product_id}
          onChange={(id) => setForm((f) => ({ ...f, product_id: id }))}
        />
        <label className="flex flex-col gap-1 text-xs text-text-muted">کد سری ساخت<FieldInput className="w-full" placeholder="خودکار اگر خالی" value={form.batch_code} onChange={(e) => setForm((f) => ({ ...f, batch_code: e.target.value }))} /></label>
        <div className="flex flex-col gap-1 text-xs text-text-muted">مقدار دریافتی<KeypadField label="مقدار دریافتی" value={form.qty_received_base} onChange={(v) => setForm((f) => ({ ...f, qty_received_base: v }))} decimal /></div>
        <label className="flex flex-col gap-1 text-xs text-text-muted">مرجع سری ساخت تأمین‌کننده<FieldInput className="w-full" value={form.supplier_batch_ref} onChange={(e) => setForm((f) => ({ ...f, supplier_batch_ref: e.target.value }))} /></label>
        <label className="col-span-2 flex flex-col gap-1 text-xs text-text-muted md:col-span-1">
          تولید
          <JalaliDateInput className="jdate--fill" value={form.produced_at} onChange={(iso) => setForm((f) => ({ ...f, produced_at: iso }))} aria-label="تاریخ تولید" />
        </label>
        <label className="col-span-2 flex flex-col gap-1 text-xs text-text-muted md:col-span-1">
          انقضا
          <JalaliDateInput className="jdate--fill" value={form.expiry_date} onChange={(iso) => setForm((f) => ({ ...f, expiry_date: iso }))} aria-label="تاریخ انقضا" />
        </label>
        <button type="submit" className="touch gap-[var(--space-2)] rounded bg-accent px-4 py-2 text-sm text-white">
          <Icon name="plus" size="md" />
          ثبت سری ساخت
        </button>
        {error && <p className="col-span-full text-sm text-danger">{error}</p>}
      </form>

      {loadFailed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert">سری‌های ساخت بارگذاری نشدند.</p>
          <button type="button" onClick={() => void load()} className="btn ghost touch">
            <Icon name="refresh" size="sm" /> تلاش دوباره
          </button>
        </div>
      )}
      {batches === null && !loadFailed && <p role="status" className="text-sm text-text-muted">در حال بارگذاری…</p>}
      {batches?.length === 0 && !loadFailed && <p className="text-sm text-text-muted">هنوز سری ساخت ثبت نشده است.</p>}
      {batches && batches.length > 0 && (
        <>
        <BatchComposition batches={batches} />
        <table className="acct-cards acct-cards--tiles w-full text-sm">
          <thead className="text-text-faint">
            <tr>
              <th className="p-2 text-right">کالا</th>
              <th className="p-2 text-right">کد</th>
              <th className="p-2 text-right">انقضا</th>
              <th className="p-2 text-right">موجودی</th>
              <th className="p-2 text-right">وضعیت</th>
              <th className="p-2" />
            </tr>
          </thead>
          <tbody>
            {labelCells(batches.map((b) => {
              const overdue = b.expiry_date && b.expiry_date < today;
              return (
                <Fragment key={b.id}>
                  <tr className="border-b border-border last:border-0">
                    <td className="p-2">{productName(b.product_id)}</td>
                    <td className="p-2 font-mono text-xs">{b.batch_code}</td>
                    <td className={`p-2 ${overdue ? "text-danger" : ""}`}>
                      {b.expiry_date ? faJalaliDate(b.expiry_date) : "—"}
                    </td>
                    <td className={`p-2 text-left font-mono ${b.on_hand < 0 ? "text-danger" : ""}`}>
                      <span>{faNum(b.on_hand)}{b.qty_received_base > 0 && ` از ${faNum(b.qty_received_base)}`}</span>
                      {b.qty_received_base > 0 && (
                        <ProgressBar aria-label={`موجودی سری ${b.batch_code} نسبت به مقدار دریافت‌شده`}
                          value={Math.max(0, Math.min(100, b.on_hand * 100 / b.qty_received_base))}
                          aria-valuetext={`${faNum(b.on_hand)} از ${faNum(b.qty_received_base)}`} size="sm">
                          <ProgressBar.Track><ProgressBar.Fill /></ProgressBar.Track>
                        </ProgressBar>
                      )}
                    </td>
                    <td className="p-2">{BATCH_STATUS_LABEL[b.status]}</td>
                    <td className="p-2 text-left">
                      <div className="flex flex-wrap justify-start gap-1 md:justify-end">
                        {(BATCH_TRANSITIONS[b.status] ?? [])
                          .filter((t) => MANUAL_MOVES.includes(t))
                          .map((t) => (
                            <button key={t} onClick={() => (t === "recalled" ? setRecallArmed(b.id) : setStatus(b.id, t))} className="rounded border border-border px-2 py-0.5 touch text-xs hover:border-accent">
                              <Icon name="package" size="md" />
                              {BATCH_STATUS_LABEL[t]}
                            </button>
                          ))}
                        <button onClick={() => openTrace(b.id)} className="rounded border border-border px-2 py-0.5 touch text-xs hover:border-accent">
                          <Icon name="route" size="md" />
                          ردیابی
                        </button>
                      </div>
                    </td>
                  </tr>
                  {recallArmed === b.id && (
                    <tr className="border-b border-border bg-bg">
                      <td colSpan={6} className="p-3">
                        <div className="flex flex-col gap-2" role="group" aria-label="تأیید فراخوان">
                          <p className="m-0 text-sm text-danger">فراخوان این سری برای همهٔ مشتریانی که آن را گرفته‌اند یادآور ثبت می‌کند و برگشت‌پذیر نیست.</p>
                          <div className="flex flex-wrap gap-2">
                            <button onClick={() => setStatus(b.id, "recalled")} className="rounded border border-danger px-3 py-1 touch text-sm text-danger">
                              <Icon name="check" size="md" />
                              بله، فراخوان شود
                            </button>
                            <button onClick={() => setRecallArmed(null)} className="rounded border border-border px-3 py-1 touch text-sm hover:border-accent">
                              <Icon name="x" size="md" />
                              انصراف از فراخوان
                            </button>
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                  {traceFor === b.id && (
                    <tr className="bg-bg">
                      <td colSpan={6} className="p-2 text-xs">
                        {trace === null ? (
                          "…"
                        ) : trace.length === 0 ? (
                          "این سری ساخت هنوز به مشتری تحویل نشده است."
                        ) : (
                          <ul className="flex flex-col gap-1">
                            {trace.map((d, i) => (
                              <li key={i}>
                                {d.customer_name} — سفارش {d.order_no} — {faNum(d.base_qty)} واحد
                                {d.delivered_at ? ` — ${faJalaliDateTime(d.delivered_at)}` : ""}
                              </li>
                            ))}
                          </ul>
                        )}
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            }), HEAD)}
          </tbody>
        </table>
        </>
      )}
    </div>
  );
}

function BatchComposition({ batches }: { batches: Batch[] }) {
  const counts = { active: 0, quarantined: 0, recalled: 0, expired: 0, depleted: 0 };
  for (const batch of batches) counts[batch.status] += 1;
  const statuses = Object.keys(counts) as BatchStatus[];
  return (
    <figure className="card batch-composition">
      <figcaption><strong>وضعیت سری‌های ساخت</strong> · {faNum(batches.length)} سری</figcaption>
      <div className="batch-composition__track" aria-hidden="true">
        {statuses.filter((status) => counts[status] > 0).map((status) => (
          <span key={status} style={{ flexGrow: counts[status], background: BATCH_COLORS[status] }} />
        ))}
      </div>
      <dl className="batch-composition__legend">
        {statuses.map((status) => (
          <div key={status}>
            <dt><span aria-hidden="true" style={{ background: BATCH_COLORS[status] }} />{BATCH_STATUS_LABEL[status]}</dt>
            <dd>{faNum(counts[status])}</dd>
          </div>
        ))}
      </dl>
    </figure>
  );
}
