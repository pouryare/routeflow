"use client";

import { useBusinessFormDraft } from "@/lib/useFormDraft";

import { FieldInput } from "@/components/FieldInput";
import { useEffect, useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { useToast } from "@/components/ToastProvider";
import { friendlyError } from "@/lib/userMessage";
import { useRouter } from "next/navigation";
import Link from "next/link";
import JalaliDatePicker from "@/components/JalaliDatePicker";
import { faToman, faNum } from "@/lib/format";
import { faJalaliDate } from "@/lib/jalali";
import { roundToman, toNumber } from "@/lib/money";
import { MAX_PACKS_PER_LINE, parsePacks } from "@/lib/orderLimits";
import { Icon } from "@/components/meridian/Icon";
import { upliftPercentFor, upliftedPrice } from "@/lib/smallUplift";
import { cartonNudge } from "@/lib/cartonNudge";
import { BELOW_MIN_REASONS, belowMin } from "@/lib/minOrder";
import BusyIcon from "@/components/meridian/BusyIcon";
import { useDoneFlash } from "@/lib/useDoneFlash";
import { celebrate } from "@/lib/celebrate";
import { flyTo } from "@/lib/flyTo";
import SmartPicker from "@/components/mobile/SmartPicker";
import KeypadField from "@/components/mobile/KeypadField";
import DayChips from "@/components/mobile/DayChips";
import { ChipGroup } from "@/components/mobile/ChipGroup";
import { ORDER_CHANNELS } from "@/lib/orderChannel";
import {
  resolveRequestedDay,
  requestedDayLabel,
  UNCOMMITTED_LABEL,
  type RequestedKind,
} from "@/lib/requestedDay";
import { tehranTodayIso } from "@/lib/jalali";
import { customerProductIds } from "@/lib/customerProducts";
import { duplicateOf, type OpenOrderBrief } from "@/lib/duplicateOrder";
import { ONBOARDING_LABEL, type Onboarding } from "@/lib/onboarding";
import DiscountSection from "@/components/sales/DiscountSection";
import { emptyDraft, summarize, toRequestBody, type DiscountDraft, type Payer } from "@/lib/discountDraft";

interface Customer {
  id: number;
  customer_code: string;
  business_name: string;
  phone: string | null;
  debt: number;
  credit_limit_toman: number | null;
}

const WAIVE_REASONS = ["قیمت توافقی با مشتری", "مشتری قدیمی و مهم", "مدیر موافق بود"] as const;

interface Packaging {
  id: number;
  name: string;
  qty_per_pack: number;
  price_toman: number | null;
  small_packs?: number | null;
  small_uplift_percent?: number | null;
}

interface Product {
  id: number;
  name: string;
  base_unit: string;
  kg_per_base_unit: number;
  sell_off?: number;
  incoming?: { qty: number; expected: string | null } | null;
  packagings: Packaging[];
}

interface Draft {
  key: number;
  product_id: number;
  packaging_id: number;
  packs: number;
  /** F121: promised against goods on a purchase order that has not arrived. */
  preorder?: boolean;
}

const FIELD =
  "w-full rounded-[var(--radius-md)] border border-[var(--border)] bg-[var(--surface)] px-[var(--space-3)] py-[var(--space-2)] text-[length:var(--text-base)] text-[var(--foreground)] outline-none transition-colors duration-[var(--dur-base)] focus:border-[var(--accent)]";
/** F69: the notes drivers are asked for most; a tap adds the phrase to the note. */
const NOTE_PICKS = ["قبل از ظهر تحویل شود", "هنگام رسیدن تماس بگیرید", "پول نقد دم در"];
const LABEL = "mb-[var(--space-1)] block text-[length:var(--text-xs)] text-[var(--muted)]";

/** Recording an order, phone first.
 *
 *  The shape follows how it actually happens: pick the shop, then add lines one at a
 *  time, watching the total. Everything that can be decided on the server is -- the
 *  order number, the price, the weight -- so this screen only has to collect what a
 *  person knows: who, what, how many.
 *
 *  It saves as a draft. Confirming is a second, deliberate action on the order's own
 *  page, because confirmed is the point after which the numbers stop being editable.
 */
export default function OrderForm({
  customers,
  products,
  sellers,
  payers = [],
  canDiscountFreely = false,
  initialCustomerId = null,
  minOrderToman = 0,
  cartonNudgePercent = 0,
  canWaiveUplift = false,
}: {
  customers: Customer[];
  products: Product[];
  sellers: { id: number; display_name: string }[];
  /** Whose commission a discount can be charged to (lib/discountDraft.ts). */
  payers?: Payer[];
  /** The owner's own discount applies at once; everyone else's waits for approval. */
  canDiscountFreely?: boolean;
  /** Arrives from the map's customer panel. Already validated against this caller's
   *  own customer list by the page, so it is safe to select without re-checking. */
  initialCustomerId?: number | null;
  /** F64: the company minimum for an order (0 = off). */
  minOrderToman?: number;
  /** F114: how close below a bigger pack the form says what completes it (0 = off). */
  cartonNudgePercent?: number;
  /** F65: a manager may waive the small-quantity uplift for one order, with a reason. */
  canWaiveUplift?: boolean;
}) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [done, flash] = useDoneFlash();
  const [error, setError] = useState<string | null>(null);

  const orderDraft = useBusinessFormDraft("order-entry.v1", String(initialCustomerId ?? "new"), () => ({
    customerId: initialCustomerId, belowReason: "", waiveUplift: "", orderDate: tehranTodayIso(),
    requestedMode: "soonest" as RequestedKind, requestedDate: "", sellerId: "", notes: "", channel: "",
    discount: emptyDraft() as DiscountDraft, lines: [] as Draft[], pickProduct: "", pickPackaging: "", packs: "1",
  }));
  const [customerId, setCustomerId] = orderDraft.field("customerId");
  const [belowReason, setBelowReason] = orderDraft.field("belowReason");
  const [waiveUplift, setWaiveUplift] = orderDraft.field("waiveUplift");
  const [orderDate, setOrderDate] = orderDraft.field("orderDate");
  /* Phase 1 (mixed-route planning): the day the customer ASKED for, which is a different
   * question from the day the slip was typed. Defaults to «soonest» — uncommitted — because
   * that is the honest state for a slip nobody has yet agreed a delivery day with the
   * customer, and it is what the day-splitter later picks up.
   *
   * `requestedDate` holds the concrete day; for a week offset it is derived by
   * `resolveRequestedDay` at submit time, so the stored day is always a real date and the
   * stored kind still remembers that the reader said "next week" rather than naming a day. */
  const [requestedMode, setRequestedMode] = orderDraft.field("requestedMode");
  const [requestedDate, setRequestedDate] = orderDraft.field("requestedDate");
  const requestedWeeks = "1";
  const [sellerId, setSellerId] = orderDraft.field("sellerId");
  const [notes, setNotes] = orderDraft.field("notes");
  const [channel, setChannel] = orderDraft.field("channel");
  const [discount, setDiscount] = orderDraft.field("discount");

  const [lines, setLines] = orderDraft.field("lines");
  const toast = useToast();
  /* Removing a line crumples it away; the toast brings it back to the same place (undo, not "are you sure?"). */
  const removeLine = (key: number, name: string) => {
    const at = lines.findIndex((l) => l.key === key);
    const gone = lines[at];
    if (!gone) return;
    setLines((cur) => cur.filter((l) => l.key !== key));
    toast(`«${name}» از سفارش برداشته شد`, "success", {
      label: "بازگردانی قلم",
      icon: "undo",
      onClick: () => setLines((cur) => (cur.some((l) => l.key === key) ? cur : [...cur.slice(0, at), gone, ...cur.slice(at)])),
    });
  };
  const [pickProduct, setPickProduct] = orderDraft.field("pickProduct");
  const [pickPackaging, setPickPackaging] = orderDraft.field("pickPackaging");
  const [packs, setPacks] = orderDraft.field("packs");

  const customer = customers.find((c) => c.id === customerId) ?? null;

  /* F62: this customer's usual products first in the product picker, read from their history
     (the usual basket, then everything else they have bought). Nothing is hidden. */
  const [theirs, setTheirs] = useState<{ for: number; ids: string[]; recent: OpenOrderBrief[]; onboarding: Onboarding | null } | null>(null);
  useEffect(() => {
    if (customerId === null) return;
    let alive = true;
    fetch(`/api/sales/orders?customer=${customerId}&limit=1`)
      .then((r) => r.json())
      .then((j: { usual?: { product_id: number }[]; products?: { product_id: number }[]; recent_open?: OpenOrderBrief[]; onboarding?: Onboarding | null }) => {
        if (alive) {
          setTheirs({ for: customerId, ids: customerProductIds(j.usual ?? [], j.products ?? []), recent: j.recent_open ?? [], onboarding: j.onboarding ?? null });
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [customerId]);
  /* F72: an open order from the last day with the same products is usually a double entry.
     Asked once per submit; «this is a new order» sends it anyway. */
  const [dupe, setDupe] = useState<OpenOrderBrief | null>(null);
  /* F40: a new customer's first order names what is still missing; it never blocks. */
  const onboarding = theirs && theirs.for === customerId ? theirs.onboarding : null;
  const onboardingGaps = onboarding?.isNew ? onboarding.missing.map((k) => ONBOARDING_LABEL[k]) : [];
  const pinnedProducts = theirs && theirs.for === customerId && theirs.ids.length > 0 ? { label: "خریدهای این مشتری", ids: theirs.ids } : undefined;

  const product = products.find((p) => String(p.id) === pickProduct) ?? null;
  const packaging = product?.packagings.find((k) => String(k.id) === pickPackaging) ?? null;

  const resolved = lines.flatMap((line) => {
    const p = products.find((item) => item.id === line.product_id);
    const k = p?.packagings.find((pack) => pack.id === line.packaging_id);
    if (!p || !k) return [];
    const uplift = upliftPercentFor(line.packs, { smallPacks: k.small_packs ?? null, percent: k.small_uplift_percent ?? null }, waiveUplift !== "");
    return [{
      ...line,
      product: p,
      packaging: k,
      uplift,
      total: roundToman(line.packs * upliftedPrice(k.price_toman ?? 0, uplift)),
      kg: line.packs * k.qty_per_pack * p.kg_per_base_unit,
    }];
  });
  const unavailableLines = resolved.length !== lines.length;

  const total = resolved.reduce((sum, l) => sum + l.total, 0);
  const singleLinePacks = resolved.length === 1 ? resolved[0].packs : 0;
  const totalKg = resolved.reduce((sum, l) => sum + l.kg, 0);

  // The limit warns, never blocks. For months the debt figures will be behind reality,
  // and a hard block would refuse real sales over a stale number. The override is
  // recorded on the order instead, so a warning cannot be ignored invisibly.
  const projectedDebt = (customer?.debt ?? 0) + total;
  const overLimit =
    customer?.credit_limit_toman != null && projectedDebt > customer.credit_limit_toman;

  function addLine() {
    if (!product || !packaging) return;
    // parsePacks reads Persian digits too; Number("۵") is NaN and used to drop the line without a word.
    const n = parsePacks(packs);
    if (n === null) {
      setError(`تعداد بسته باید عددی مثبت (حداکثر سه رقم اعشار) و حداکثر ${faNum(MAX_PACKS_PER_LINE)} باشد`);
      return;
    }
    setError(null);
    setLines((current) => [
      ...current,
      { key: Date.now(), product_id: product.id, packaging_id: packaging.id, packs: n },
    ]);
    setPacks("1");
  }

  /* The concrete day this form is asking for, or null for «در اولین فرصت».
   *
   * `soonest` never produces a date — not even today's. Returning today would read as a
   * commitment nobody made and would make the order PINNED for the day-splitter, which is the
   * opposite of what "at the first opportunity" means. The throw branches below are therefore
   * unreachable by construction: a mode is only allowed to be what its control offers. They
   * are handled rather than assumed, because an unhandled throw in a submit handler is a
   * dead submit button and no error at all. */
  const resolvedRequestedDay = useMemo(() => {
    if (requestedMode === "soonest") return null;
    if (requestedMode === "exact_date") return requestedDate || null;
    const weeks = toNumber(requestedWeeks) ?? NaN;
    if (!Number.isInteger(weeks) || weeks < 0) return null;
    try {
      return resolveRequestedDay("week_offset", weeks, tehranTodayIso());
    } catch {
      return null;
    }
  }, [requestedMode, requestedDate, requestedWeeks]);

  // FB35: places left on the chosen day (nothing is shown when the company has no limit).
  const [loadOf, setLoadOf] = useState<{ day: string; limit: number; taken: number } | null>(null);
  useEffect(() => {
    if (!resolvedRequestedDay) return;
    let live = true;
    fetch(`/api/sales/orders/day-load?day=${resolvedRequestedDay}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j: { limit: number; taken: number } | null) => { if (live && j) setLoadOf({ day: resolvedRequestedDay, limit: j.limit, taken: j.taken }); })
      .catch(() => undefined);
    return () => { live = false; };
  }, [resolvedRequestedDay]);
  const dayLoad = loadOf && loadOf.day === resolvedRequestedDay ? loadOf : null;

  async function submit(allowDuplicate = false) {
    if (!customer || lines.length === 0 || unavailableLines) return;
    if (belowMin(total, minOrderToman) && !belowReason) {
      setError("جمع سفارش از حداقل کمتر است؛ دلیل را انتخاب کنید");
      return;
    }
    if (discount.open && summarize(discount, total, payers, singleLinePacks).problem) {
      setError(summarize(discount, total, payers, singleLinePacks).problem);
      return;
    }
    const recent = theirs && theirs.for === customer.id ? theirs.recent : [];
    const twin = allowDuplicate ? null : duplicateOf(recent, lines.map((l) => l.product_id));
    setDupe(twin);
    if (twin) return;
    setBusy(true);
    setError(null);
    try {
      const revision = orderDraft.revision();
      const res = await fetch("/api/sales/orders", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(revision ? { "Idempotency-Key": revision } : {}),
          ...(orderDraft.scope ? { "x-routeflow-sync-scope": orderDraft.scope } : {}),
        },
        body: JSON.stringify({
          customer_id: customer.id,
          order_date: orderDate,
          /* Resolved HERE rather than stored as a label: the row carries a concrete day, and
           * the kind carries which control produced it. A week offset therefore becomes a real
           * date the day-splitter can plan against, while the card can still read «هفتهٔ بعد»
           * instead of a day the driver never named. */
          requested_day: resolvedRequestedDay,
          requested_kind: requestedMode,
          salesperson_user_id: sellerId === "" ? null : Number(sellerId),
          notes: notes || null,
          channel: channel || null,
          credit_override: overLimit,
          below_min_reason: belowMin(total, minOrderToman) ? belowReason : undefined,
          waive_uplift_reason: waiveUplift || undefined,
          discount: toRequestBody(discount, payers),
          lines: lines.map((l) => ({
            product_id: l.product_id,
            packaging_id: l.packaging_id,
            packs: l.packs,
            preorder: l.preorder || undefined,
          })),
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(friendlyError(json.error, "سفارش ثبت نشد؛ دوباره تلاش کنید"));
        return;
      }
      orderDraft.clearSubmitted(revision);
      flash();
      if (json.first_today) void celebrate();
      void flyTo("/sales/orders"); // the new order flies into its tab (owner, 2026-11-05)
      router.push(`/sales/orders/${json.id}`);
    } catch {
      setError("نتیجهٔ ثبت سفارش مشخص نیست. پیش از تلاش دوباره، فهرست سفارش‌ها را بررسی کنید.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-[var(--space-4)]">
      {error && (
        <p className="m-0 rounded-[var(--radius-md)] border border-[var(--danger)] bg-[var(--danger)]/10 p-[var(--space-3)] text-[length:var(--text-sm)] text-[var(--danger)]">
          {error}
        </p>
      )}

      <section className="card p-[var(--space-4)]">
        <label className={LABEL} htmlFor="customer-search">
          مشتری
        </label>
        {customer ? (
          <div className="flex items-center justify-between gap-[var(--space-3)]">
            <div>
              <strong className="block text-[length:var(--text-base)] font-medium text-[var(--foreground)]">
                {customer.business_name}
              </strong>
              <span className="text-[length:var(--text-xs)] text-[var(--muted)]">
                {customer.customer_code}
                {customer.debt > 0 && ` · بدهی ${faToman(customer.debt)}`}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setCustomerId(null);
              }}
              className="rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] py-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)] hover:border-[var(--border-strong)]"
            >
              <Icon name="edit" size="sm" />
              تغییر
            </button>
          </div>
        ) : (
          <SmartPicker
            scope="order-customers"
            label="مشتری"
            placeholder="نام یا کد مشتری…"
            items={customers.map((c) => ({ id: String(c.id), label: `${c.business_name} · ${c.customer_code}` }))}
            value=""
            onChange={(id) => setCustomerId(Number(id))}
          />
        )}
      </section>

      <section className="grid gap-[var(--space-3)] card p-[var(--space-4)] md:grid-cols-3">
        <JalaliDatePicker id="order-date" label="تاریخ سفارش" value={orderDate} onChange={setOrderDate} />
        {/* Phase 1: the day asked for. A SECOND date beside the first, not a replacement —
            «تاریخ سفارش» is when the slip was written and stays exactly that. */}
        <div>
          <span className={LABEL}>روز تحویل خواسته‌شده</span>
          <div className="flex flex-col gap-[var(--space-2)]">
            <button
              type="button"
              className={`daychip${requestedMode === "soonest" ? " daychip--on" : ""}`}
              aria-pressed={requestedMode === "soonest"}
              onClick={() => {
                setRequestedMode("soonest");
                setRequestedDate("");
              }}
            >
              <Icon name={requestedMode === "soonest" ? "check" : "calendar"} size="sm" />
              {UNCOMMITTED_LABEL}
            </button>
            <button
              type="button"
              className={`daychip${requestedMode === "week_offset" ? " daychip--on" : ""}`}
              aria-pressed={requestedMode === "week_offset"}
              onClick={() => {
                setRequestedMode("week_offset");
                setRequestedDate("");
              }}
            >
              <Icon name={requestedMode === "week_offset" ? "check" : "calendar"} size="sm" />
              هفتهٔ بعد
            </button>
            <DayChips
              value={requestedMode === "exact_date" ? requestedDate : ""}
              ariaLabel="روز تحویل خواسته‌شده"
              skipHolidays
              onChange={(iso) => {
                setRequestedMode("exact_date");
                setRequestedDate(iso);
              }}
            />
          </div>
          {resolvedRequestedDay !== null && (
            <p className="m-0 mt-[var(--space-1)] text-[length:var(--text-xs)] text-[var(--muted)]" data-tour="day-places">
              {requestedDayLabel(resolvedRequestedDay)}
              {dayLoad && dayLoad.limit > 0 ? (dayLoad.taken >= dayLoad.limit ? " · این روز پر است" : ` · ${faNum(dayLoad.limit - dayLoad.taken)} جا مانده`) : ""}
            </p>
          )}
        </div>
        {sellers.length > 0 && (
          <div>
            <label className={LABEL} htmlFor="seller">
              فروشنده
            </label>
            <SmartPicker
              scope="order-sellers"
              label="فروشنده"
              items={sellers.map((x) => ({ id: String(x.id), label: x.display_name }))}
              value={sellerId}
              onChange={setSellerId}
              clearLabel="بدون فروشنده"
            />
          </div>
        )}
        <div>
          <p className={LABEL}>سفارش از چه راهی رسید؟</p>
          <ChipGroup wrap group={{ id: "channel", label: "راه سفارش", mode: "single", value: channel, options: ORDER_CHANNELS.map((c) => ({ id: c.id, label: c.label })), onChange: (v) => setChannel(v as string) }} />
        </div>
        <div>
          <label className={LABEL} htmlFor="notes">
            یادداشت
          </label>
          <FieldInput
            id="notes"
            className={FIELD}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
          <div className="mt-[var(--space-2)] flex flex-wrap gap-[var(--space-2)]">
            {NOTE_PICKS.map((p) => (
              <button key={p} type="button" className="min-h-[44px] rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-[length:var(--text-xs)]" onClick={() => setNotes((n) => (n.includes(p) ? n : n ? `${n}؛ ${p}` : p))}><Icon name="plus" size="sm" />{p}</button>
            ))}
          </div>
        </div>
      </section>

      <section className="card p-[var(--space-4)]">
        <h2 className="sechead__title mb-[var(--space-3)]">
          اقلام سفارش
        </h2>

        {resolved.length > 0 && (
          <ul className="mb-[var(--space-3)] flex list-none flex-col gap-[var(--space-2)] p-0">
            <AnimatePresence initial={false}>
            {resolved.map((line) => (
              <motion.li
                key={line.key}
                layout
                exit={{ opacity: 0, scale: 0.35, rotate: -14, y: 18, filter: "blur(3px)", transition: { duration: 0.32 } }}
                className="flex flex-wrap items-center justify-between gap-[var(--space-2)] border-b border-[var(--border)] pb-[var(--space-2)]"
              >
                <div className="min-w-0">
                  <span className="block truncate text-[length:var(--text-sm)] text-[var(--foreground)]">
                    {line.product.name} · {line.packaging.name}
                  </span>
                  <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--muted)]">
                    {faNum(line.packs)} بسته · {faNum(line.kg)} کیلو{line.uplift > 0 ? ` · سفارش کم، ${faNum(line.uplift)}٪ بیشتر` : ""}
                  </span>
                </div>
                <div className="flex shrink-0 items-center gap-[var(--space-2)]">
                  <span className="tabular-nums text-[length:var(--text-sm)] text-[var(--foreground)]">
                    {faToman(line.total)}
                  </span>
                  <button
                    type="button"
                    aria-label="حذف قلم"
                    onClick={() => removeLine(line.key, line.product.name)}
                    className="touch inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[var(--radius-sm)] text-[var(--muted)] hover:bg-white/5 hover:text-[var(--danger)]"
                  >
                    <Icon name="trash" size="sm" />
                  </button>
                </div>
                {line.product.incoming ? (
                  <button type="button" data-tour="preorder" aria-pressed={!!line.preorder} className="min-h-[44px] basis-full rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-start text-[length:var(--text-xs)] text-[var(--muted)]" onClick={() => setLines((ls) => ls.map((l) => (l.key === line.key ? { ...l, preorder: !l.preorder } : l)))}>
                    <Icon name={line.preorder ? "check" : "calendar"} size="sm" />{line.preorder ? "پیش‌سفارش است: از کالای در راه نگه داشته می‌شود" : "پیش‌سفارش از کالای در راه"}
                  </button>
                ) : null}
                {(() => {
                  const n = cartonNudge({ packs: line.packs, qtyPerPack: line.packaging.qty_per_pack }, line.product.packagings.filter((k) => k.id !== line.packaging_id).map((k) => ({ name: k.name, qtyPerPack: k.qty_per_pack })), cartonNudgePercent);
                  return n ? (
                    <button type="button" data-tour="carton-nudge" className="min-h-[44px] basis-full rounded-[var(--radius-md)] border border-[var(--border)] px-[var(--space-3)] text-start text-[length:var(--text-xs)] text-[var(--muted)]" onClick={() => setLines((ls) => ls.map((l) => (l.key === line.key ? { ...l, packs: l.packs + n.addPacks } : l)))}>
                      <Icon name="plus" size="sm" />{faNum(n.missingUnits)} عدد دیگر {n.pack} را کامل می‌کند؛ {faNum(n.addPacks)} {line.packaging.name} اضافه شود
                    </button>
                  ) : null;
                })()}
              </motion.li>
            ))}
            </AnimatePresence>
          </ul>
        )}

        <div className="grid gap-[var(--space-2)] md:grid-cols-4">
          <SmartPicker
            scope="order-products"
            manage={canDiscountFreely ? { label: "افزودن یا مدیریت کالاها", href: "/sales/products" } : undefined}
            label="کالا"
            items={products.map((p) => ({ id: String(p.id), label: p.sell_off ? `${p.name} · تصفیه` : p.name }))}
            pinned={pinnedProducts}
            value={pickProduct}
            onChange={(id) => {
              setPickProduct(id);
              setPickPackaging("");
            }}
          />

          <SmartPicker
            scope="order-packagings"
            manage={canDiscountFreely ? { label: "افزودن بسته‌بندی یا تعیین قیمت", href: "/sales/products" } : undefined}
            label="بسته‌بندی"
            items={(product?.packagings ?? [])
              .filter((k) => k.price_toman !== null)
              .map((k) => ({ id: String(k.id), label: `${k.name} — ${k.price_toman!.toLocaleString("fa-IR")}` }))}
            value={pickPackaging}
            onChange={setPickPackaging}
          />

          <KeypadField label="تعداد بسته" value={packs} onChange={setPacks} unit="بسته" decimal />

          <button
            type="button"
            onClick={addLine}
            disabled={!packaging || packaging.price_toman === null}
            className="inline-flex items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--border-strong)] px-[var(--space-4)] py-[var(--space-2)] text-[length:var(--text-sm)] text-[var(--foreground)] transition-colors duration-[var(--dur-base)] hover:border-[var(--accent)] hover:text-[var(--accent)] disabled:opacity-40"
          >
            <Icon name="plus" size="sm" />
            افزودن قلم
          </button>
        </div>
        {product?.incoming ? (
          <p className="m-0 mt-[var(--space-2)] text-[length:var(--text-xs)] text-[var(--muted)]">
            {faNum(product.incoming.qty)} {product.base_unit} {product.incoming.expected ? `تا ${faJalaliDate(product.incoming.expected)} می‌رسد` : "در راه است"}
          </p>
        ) : null}
      </section>

      {unavailableLines && (
        <div role="alert" className="rounded-[var(--radius-md)] border border-[var(--danger)] p-[var(--space-3)]">
          <p>برخی کالاها یا بسته‌های این پیش‌نویس دیگر در دسترس نیستند.</p>
          <button type="button" className="btn ghost inline-flex items-center gap-[var(--space-2)]"
            onClick={() => setLines(resolved.map(({ key, product_id, packaging_id, packs, preorder }) => ({ key, product_id, packaging_id, packs, preorder })))}>
            <Icon name="trash" size="md" /> حذف اقلام ناموجود
          </button>
        </div>
      )}
      {resolved.length > 0 && (
        <DiscountSection draft={discount} onChange={setDiscount} total={total} singleLinePacks={singleLinePacks} payers={payers} needsApproval={!canDiscountFreely} />
      )}

      {onboardingGaps.length > 0 && customer && (
        <p className="m-0 rounded-[var(--radius-md)] border border-[var(--warning)] p-[var(--space-3)] text-[length:var(--text-sm)] leading-6 text-[var(--warning)]">
          مشتری تازه: {onboardingGaps.join("، ")} هنوز ثبت نشده. سفارش ثبت می‌شود؛ پیش از نخستین تحویل{" "}
          <Link href={`/crm/${customer.id}`} className="underline">پروندهٔ مشتری</Link> را کامل کنید.
        </p>
      )}

      {dupe && (
        <div role="alert" className="flex flex-col gap-[var(--space-3)] rounded-[var(--radius-md)] border border-[var(--warning)] p-[var(--space-3)]">
          <p className="m-0 text-[length:var(--text-sm)] leading-6 text-[var(--warning)]">
            این مشتری سفارش باز {dupe.order_no} را با همین کالاها در ۲۴ ساعت گذشته دارد. شاید دوباره ثبت شده باشد.
          </p>
          <div className="flex flex-wrap gap-[var(--space-2)]">
            <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn solid" onClick={() => router.push(`/sales/orders/${dupe.id}`)}>
              <Icon name="receipt" size="sm" />
              باز کردن همان سفارش
            </button>
            <button type="button" className="inline-flex items-center justify-center gap-[var(--space-2)] btn ghost" onClick={() => submit(true)}>
              <Icon name="plus" size="sm" />
              سفارش تازه است، ثبت شود
            </button>
          </div>
        </div>
      )}

      {canWaiveUplift && resolved.some((l) => l.uplift > 0 || waiveUplift) && (
        <section className="card flex flex-col gap-[var(--space-3)] p-[var(--space-4)]" data-tour="waive-uplift">
          <p className="m-0 text-[length:var(--text-sm)] leading-6">بعضی اقلام به‌خاطر تعداد کم گران‌تر حساب شده‌اند. اگر این سفارش مستثنا است، دلیلش را انتخاب کنید تا قیمت عادی بشود.</p>
          <ChipGroup wrap group={{ id: "waive-uplift", label: "بخشیدن افزایش", mode: "single", value: waiveUplift, onChange: (v) => setWaiveUplift(v as string), options: WAIVE_REASONS.map((r) => ({ id: r, label: r })) }} />
        </section>
      )}

      {belowMin(total, minOrderToman) && (
        <section className="card flex flex-col gap-[var(--space-3)] p-[var(--space-4)]" data-tour="below-min">
          <p className="m-0 text-[length:var(--text-sm)] leading-6 text-[var(--warning)]">
            حداقل سفارش {faToman(minOrderToman)} است و جمع این سفارش {faToman(total)}. ثبت آن آزاد است، اما دلیلش را انتخاب کنید.
          </p>
          <ChipGroup wrap group={{ id: "below-min", label: "دلیل سفارش کم", mode: "single", value: belowReason, onChange: (v) => setBelowReason(v as string), options: BELOW_MIN_REASONS.map((r) => ({ id: r, label: r })) }} />
        </section>
      )}

      {overLimit && customer?.credit_limit_toman != null && (
        <p className="m-0 rounded-[var(--radius-md)] border border-[var(--warning)] p-[var(--space-3)] text-[length:var(--text-sm)] leading-6 text-[var(--warning)]">
          با این سفارش، بدهی {customer.business_name} به {faToman(projectedDebt)} می‌رسد و از
          سقف {faToman(customer.credit_limit_toman)} بیشتر می‌شود. ثبت آن آزاد است، اما به
          نام شما ثبت می‌شود.
        </p>
      )}

      <div data-has-primary-bar className="sticky bottom-[calc(56px+env(safe-area-inset-bottom))] md:bottom-0 flex items-center justify-between gap-[var(--space-3)] rounded-[var(--radius-lg)] border border-[var(--border-strong)] bg-[var(--surface-secondary)] p-[var(--space-4)]">
        <div>
          <strong className="block text-[length:var(--text-lg)] font-medium tabular-nums text-[var(--foreground)]">
            {faToman(total)}
          </strong>
          <span className="text-[length:var(--text-xs)] tabular-nums text-[var(--muted)]">
            {faNum(resolved.length)} قلم · {faNum(totalKg)} کیلو
          </span>
        </div>
        <button
          type="button"
          onClick={() => submit()}
          disabled={busy || !customer || lines.length === 0 || unavailableLines}
          className="inline-flex items-center justify-center gap-[var(--space-2)] rounded-[var(--radius-md)] border border-[var(--accent)] bg-[var(--accent)] px-[var(--space-5)] py-[var(--space-3)] text-[length:var(--text-base)] font-medium text-accent-ink transition-[filter,transform] duration-[var(--dur-base)] hover:brightness-110 active:scale-[0.98] disabled:opacity-40"
        >
          <BusyIcon busy={busy} done={done} name="check" />
          {busy ? "در حال ثبت…" : done ? "ثبت شد" : "ثبت پیش‌نویس"}
        </button>
      </div>
    </div>
  );
}
