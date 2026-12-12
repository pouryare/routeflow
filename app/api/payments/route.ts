import { validHistoricalDay } from "@/lib/historicalEntry";
import { recordHistoricalReceipt } from "@/lib/repo/historicalReceipts";
import { LedgerError } from "@/lib/repo/ledgerCore";
import { compressedJson } from "@/lib/httpCache";
import { onceAtomic } from "@/lib/repo/idempotency";
import { NextRequest, NextResponse } from "next/server";
import { parsePlace } from "@/lib/entryPlace";
import { entryPlacesFor, saveEntryPlace } from "@/lib/repo/entryPlaces";
import { isId, isIsoDay } from "@/lib/inputChecks";
import { canReachGroup, requireRole } from "@/lib/session";
import {
  recordPayment,
  listPayments,
  listPaymentsScoped,
  listFilteredPayments,
  pagePayments,
  customerGroupOf,
  paymentScopeFor,
  type PaymentFilter,
  PaymentError,
  type PaymentMethod,
  type AllocationInput,
} from "@/lib/repo/payments";
import { MANAGE_ROLES } from "@/lib/roles";
import { METHOD_LABEL, PAYMENTS_PAGE_SIZE, paymentTotals } from "@/lib/paymentsView";
import { tehranTodayIso } from "@/lib/jalali";


const METHODS: PaymentMethod[] = ["CASH", "POS", "CARD_TO_CARD", "CHEQUE", "CREDIT_NOTE", "OTHER"];

export async function GET(req: NextRequest) {
  const guard = await requireRole(req, [...MANAGE_ROLES, "phone_sales"]);
  if (!guard.ok) return guard.response;

  const customerId = req.nextUrl.searchParams.get("customer_id");
  const session = guard.session;
  if (customerId && !isId(customerId)) {
    return NextResponse.json({ ok: false, error: "شناسه نامعتبر است" }, { status: 400 });
  }
  const customer_id = customerId ? Number(customerId) : undefined;
  // Owners and the platform key see the organisation's receipts; a group manager their group's;
  // a salesperson the ones they took or whose customer they sold to.
  const scope = paymentScopeFor(session);

  /* ?page=N: one page of the list and the receipts the totals cards need, instead of all of them
     (the CSV export still asks without a page). */
  const pageParam = req.nextUrl.searchParams.get("page");
  const q = req.nextUrl.searchParams;
  const day = (value: string | null) => isIsoDay(value) ? value.slice(0, 10) : undefined;
  const method = q.get("method") ?? "";
  const voided = q.get("voided");
  const filters: PaymentFilter = {
    customer_id,
    method: Object.hasOwn(METHOD_LABEL, method) ? method : undefined,
    query: q.get("q")?.slice(0, 100),
    from: day(q.get("from")),
    to: day(q.get("to")),
    voided: voided === "only" || voided === "all" ? voided : "hide",
  };
  if (q.get("export") === "1") {
    return compressedJson(req, { ok: true, payments: await listFilteredPayments(session.organizationId, scope, filters) });
  }
  if (pageParam !== null) {
    const page = /^\d{1,6}$/.test(pageParam) ? Math.max(1, Number(pageParam)) : 1;
    const { rows, total } = await pagePayments(
      session.organizationId,
      scope,
      filters,
      page,
      PAYMENTS_PAGE_SIZE
    );
    // The totals cards cover today, the last 7 days and this month: the live receipts since the
    // earlier of a week ago and the first of the month, summed here rather than sent (they were
    // 119 KB of a 25-row page).
    const now = new Date();
    const today = tehranTodayIso(now);
    const weekAgo = tehranTodayIso(new Date(now.getTime() - 7 * 864e5));
    const monthStart = today.slice(0, 8) + "01";
    // shortcut: capped at 5,000 receipts in ~5 weeks; sum in SQL instead if a company outgrows it.
    const recent = (await pagePayments(session.organizationId, scope, { customer_id, from: weekAgo < monthStart ? weekAgo : monthStart, voided: "hide" }, 1, 5000)).rows;
    const totals = paymentTotals(recent, today, weekAgo);
    // An empty filtered list says how many receipts the filter hides (FilteredEmpty).
    const unfiltered = total === 0 ? (await pagePayments(session.organizationId, scope, { customer_id, voided: "hide" }, 1, 1)).total : 0;
    const places = await entryPlacesFor(session.organizationId, "payment", rows.map((p) => p.id));
    return compressedJson(req, {
      ok: true,
      payments: rows.map((p) => ({ ...p, place: places.get(p.id) ?? null })),
      total,
      page,
      pageSize: PAYMENTS_PAGE_SIZE,
      totals,
      unfiltered,
    });
  }

  const payments = scope === null
    ? await listPayments(session.organizationId, customer_id ? { customer_id } : undefined)
    : await listPaymentsScoped(session.organizationId, { customer_id, ...scope });
  // Z9: where each was taken, when the phone said.
  const places = await entryPlacesFor(session.organizationId, "payment", payments.map((p) => p.id));
  return compressedJson(req, { ok: true, payments: payments.map((p) => ({ ...p, place: places.get(p.id) ?? null })) });
}

async function post(req: NextRequest) {
  const guard = await requireRole(req, [...MANAGE_ROLES, "phone_sales"]);
  if (!guard.ok) return guard.response;

  const body = (await req.json().catch(() => null)) as {
    customer_id?: number;
    amount_toman?: number;
    method?: string;
    received_at?: string;
    reference?: string | null;
    note?: string | null;
    allocations?: AllocationInput[];
    place?: unknown;
    historical_source?: unknown;
  } | null;

  if (
    !body?.customer_id ||
    !Number.isInteger(body.amount_toman) ||
    !body.method ||
    !METHODS.includes(body.method as PaymentMethod) ||
    !body.received_at
  ) {
    return NextResponse.json({ ok: false, error: "اطلاعات دریافت ناقص است" }, { status: 400 });
  }

  // A receipt against another group's customer is refused as if the customer did not exist,
  // like every other cross-group write.
  const owner = await customerGroupOf(guard.session.organizationId, Number(body.customer_id));
  if (owner && owner.group_id !== null && !await canReachGroup(guard.session, owner.group_id)) {
    return NextResponse.json({ ok: false, error: "مشتری پیدا نشد" }, { status: 409 });
  }

  try {
    if (body.historical_source !== undefined || validHistoricalDay(String(body.received_at).slice(0, 10))) {
      const source = typeof body.historical_source === "string" ? body.historical_source.trim() : "";
      const reference = typeof body.reference === "string" ? body.reference.trim() : "";
      if (!source || source.length > 500 || !reference || reference.length > 100 || !validHistoricalDay(String(body.received_at).slice(0, 10)) ||
          !["CASH", "POS", "CARD_TO_CARD"].includes(body.method)) {
        return NextResponse.json({ ok: false, error: "تاریخ، منبع، شناسه و روش دریافت تاریخی را بررسی کنید" }, { status: 400 });
      }
      const id = await recordHistoricalReceipt(guard.session, {
        date: String(body.received_at).slice(0, 10), customerId: Number(body.customer_id), amountToman: Number(body.amount_toman),
        method: body.method as "CASH" | "POS" | "CARD_TO_CARD", source, reference,
      });
      if (id === null) return NextResponse.json({ ok: false, error: "ثبت تاریخی در این تاریخ مجاز نیست" }, { status: 403 });
      return NextResponse.json({ ok: true, id }, { status: 201 });
    }
    const id = await recordPayment(guard.session.organizationId, {
      customer_id: Number(body.customer_id),
      amount_toman: body.amount_toman as number,
      method: body.method as PaymentMethod,
      received_at: body.received_at,
      received_by: guard.session.user.id,
      reference: body.reference ?? null,
      note: body.note ?? null,
      allocations: body.allocations,
    });
    await saveEntryPlace(guard.session.organizationId, "payment", id, parsePlace(body.place));
    return NextResponse.json({ ok: true, id }, { status: 201 });
  } catch (e) {
    if (e instanceof PaymentError || e instanceof LedgerError) {
      return NextResponse.json({ ok: false, error: e.message }, { status: 409 });
    }
    throw e;
  }
}

/** Z2: a repeat with the same Idempotency-Key returns the first answer and saves nothing. */
export const POST = (req: NextRequest) => onceAtomic(req, () => post(req));
