import { creditOnOrder } from "@/lib/repo/launchCredit";
import { cache } from "react";
import { isToman } from "@/lib/money";
import type { CreatedSource } from "@/lib/createdSource";
import type { Db } from "@/lib/database/client";
import { makeRepo } from "./base";
import { linesByOrder } from "./orderLines";
import { lineTotalToman, netOfDiscount, type LineSnapshot } from "@/lib/orderMath";
import type { CustomerDebt } from "@/lib/types";
import { FULFILLED_ORDER_STATUSES, sqlStatusList } from "@/lib/orderStateMachine";
import { tryEmitEvent } from "./events";
/* The business meaning of a receipt lives in ledgerPostings, NOT here and NOT in the
   engine. postJournal stays the only writer of journals; keeping the mapping in a
   separate file makes "one function writes a journal" structural rather than a comment
   a later editor can route around with a special case. */
import { HOLDER_ROLES } from "@/lib/cashInHand";
import { stillInHand } from "@/lib/repo/cashInHand";
import { postReceipt, postReceiptReversal, receiptJournalIdFor } from "./ledgerPostings";

import { round } from "@/lib/database/dialect";
import { SELF_UNDO_METHODS, withinUndoWindow } from "@/lib/undoWindow";
import { thresholdsFor } from "@/lib/repo/thresholds";
import { escapeLike, normalisePersian } from "@/lib/persian";
import { assignedGroupIds, type Session } from "@/lib/session";
import { isOwner } from "@/lib/roles";
export type { CustomerDebt };

/** A refusal the caller shows the user, not a bug. */
export class PaymentError extends Error {}

export type PaymentMethod =
  | "CASH"
  | "POS"
  | "CARD_TO_CARD"
  | "CHEQUE"
  | "CREDIT_NOTE"
  | "OTHER"
  /** D3: a small balance closed by a manager. Not cash: never counted as money collected. */
  | "LEFTOVER";

export interface PaymentRow {
  id: number;
  organization_id: number;
  customer_id: number;
  amount_toman: number;
  method: PaymentMethod;
  received_at: string;
  received_by: number;
  reference: string | null;
  receipt_photo_stem: string | null;
  cheque_id: number | null;
  delivery_stop_id: number | null;
  note: string | null;
  voided_at: string | null;
  voided_by: number | null;
  void_reason: string | null;
  created_at: string;
}

/** One slice of a payment. `order_id === null` means the slice sits on the customer's
 *  account as an unallocated credit. */
export interface AllocationInput {
  order_id: number | null;
  amount_toman: number;
}

export interface RecordPaymentInput {
  customer_id: number;
  amount_toman: number;
  method: PaymentMethod;
  received_at: string;
  received_by: number;
  reference?: string | null;
  receipt_photo_stem?: string | null;
  cheque_id?: number | null;
  delivery_stop_id?: number | null;
  note?: string | null;
  /** T5: how the payment came to exist; the form by default. */
  source?: CreatedSource;
  /** An explicit split. When omitted, FIFO over the customer's oldest unpaid
   *  delivered orders, remainder on account. */
  allocations?: AllocationInput[];
  /** Permit a per-order allocation that exceeds the order's outstanding balance. */
  allow_overpay?: boolean;
  /** Phase 4: the client-generated idempotency key when the cash was taken offline. */
  client_uuid?: string | null;
}

export const paymentsRepo = makeRepo<PaymentRow>("payments", { tenant: true });

const isWholeToman = (n: unknown): n is number => typeof n === "number" && isToman(n);

interface OutstandingOrder {
  id: number;
  order_date: string;
  delivered_at: string | null;
  total_toman: number;
  paid_toman: number;
}

/** Every delivered order for a customer, oldest first, with its frozen total and its
 *  current paid cache. The one query Tasks 2, 3 and 7 all age or settle against. */
export async function deliveredOrdersForCustomer(
  db: Db,
  organizationId: number,
  customerId: number
): Promise<OutstandingOrder[]> {
  const orders = await db
    .prepare(
      `SELECT o.id, o.order_date, o.delivered_at, o.paid_toman, o.discount_toman
         FROM orders o
         JOIN customers c ON c.id = o.customer_id
        WHERE o.customer_id = ? AND c.organization_id = ? AND o.status IN (${sqlStatusList(FULFILLED_ORDER_STATUSES)})
        ORDER BY o.order_date, o.id`
    )
    .all(customerId, organizationId) as unknown as (Omit<OutstandingOrder, "total_toman"> & { discount_toman: number })[];

  // Every order's lines in one query (a customer's page was one query per order: 64 on the demo).
  const linesBy = await linesByOrder(db, orders.map((o) => o.id));

  return orders.map((o) => {
    const lines = linesBy.get(o.id) ?? [];
    /* What the customer owes is the lines less the approved discount (lib/discounts.ts). */
    const total_toman = netOfDiscount(lines.reduce((sum, l) => sum + lineTotalToman(l), 0), Number(o.discount_toman ?? 0));
    const { discount_toman: _discount, ...rest } = o;
    void _discount;
    return { ...rest, total_toman };
  });
}

/** Fill the customer's oldest unpaid delivered orders first; whatever is left over
 *  becomes an on-account slice (`order_id: null`). Reads only -- returns the split. */
export async function autoAllocateFIFO(
  organizationId: number,
  customerId: number,
  amount_toman: number
): Promise<AllocationInput[]> {
  if (!isWholeToman(amount_toman) || amount_toman <= 0) {
    throw new PaymentError("مبلغ را به تومان، بدون اعشار و بیشتر از صفر وارد کنید");
  }
  const db = paymentsRepo.db();
  const orders = await deliveredOrdersForCustomer(db, organizationId, customerId);

  const out: AllocationInput[] = [];
  let left = amount_toman;
  for (const o of orders) {
    if (left <= 0) break;
    const outstanding = Math.max(0, o.total_toman - o.paid_toman);
    if (outstanding <= 0) continue;
    const take = Math.min(left, outstanding);
    out.push({ order_id: o.id, amount_toman: take });
    left -= take;
  }
  if (left > 0) out.push({ order_id: null, amount_toman: left });
  return out;
}

/** Reset one order's `paid_toman` cache and `payment_status` from its live, non-voided
 *  allocations. Called after every allocation change. */
export async function recomputeOrderPayment(organizationId: number, orderId: number): Promise<void> {
  await recomputeOrderPaymentTxn(paymentsRepo.db(), organizationId, orderId);
}

export async function recomputeOrderPaymentTxn(
  db: Db,
  organizationId: number,
  orderId: number
): Promise<void> {
  const paid = Number(
    (
      await db
        .prepare(
          `SELECT COALESCE(SUM(a.amount_toman), 0) AS paid
             FROM payment_allocations a
             JOIN payments p ON p.id = a.payment_id
            WHERE a.order_id = ? AND p.voided_at IS NULL AND p.organization_id = ?`
        )
        .get(orderId, organizationId) as { paid: number }
    ).paid
  ) + await creditOnOrder(db,organizationId,orderId);

  const lines = await db
    .prepare(
      `SELECT packs_ordered, packs_delivered, unit_price_toman, unit_cost_toman,
              qty_per_pack, kg_per_base_unit
         FROM order_lines WHERE order_id = ?`
    )
    .all(orderId) as unknown as LineSnapshot[];
  const discount = await db.prepare("SELECT discount_toman FROM orders WHERE id = ?").get(orderId) as { discount_toman: number } | undefined;
  const total = netOfDiscount(lines.reduce((sum, l) => sum + lineTotalToman(l), 0), Number(discount?.discount_toman ?? 0));

  const status = paid >= total && total > 0 ? "paid" : paid > 0 ? "partial" : "unpaid";
  await db.prepare(
    "UPDATE orders SET paid_toman = ?, payment_status = ?, updated_at = ? WHERE id = ? AND organization_id = ?"
  ).run(paid, status, new Date().toISOString(), orderId, organizationId);
}

async function validateAllocations(
  db: Db,
  organizationId: number,
  input: RecordPaymentInput
): Promise<AllocationInput[]> {
  const allocs =
    input.allocations ??
    await autoAllocateFIFO(organizationId, input.customer_id, input.amount_toman);

  const sum = allocs.reduce((s, a) => {
    if (!isWholeToman(a.amount_toman)) {
      throw new PaymentError("مبلغ تخصیص را به تومان و بدون اعشار وارد کنید");
    }
    return s + a.amount_toman;
  }, 0);
  if (sum !== input.amount_toman) {
    throw new PaymentError("جمع تخصیص‌ها با مبلغ دریافت برابر نیست");
  }

  const byOrder = new Map<number, number>();
  for (const a of allocs) {
    if (a.order_id === null) continue;
    const order = await db
      .prepare("SELECT id, customer_id, organization_id FROM orders WHERE id = ?")
      .get(a.order_id) as
      | { id: number; customer_id: number; organization_id: number | null }
      | undefined;
    // A missing or cross-tenant order is not found -- the data-layer form of 404-not-403.
    // orders.organization_id is stamped at creation and always set; a NULL here is only
    // ever a hand-seeded test row, which the boot backfill would fix in production.
    if (!order || (order.organization_id !== null && order.organization_id !== organizationId)) {
      throw new PaymentError("سفارش پیدا نشد");
    }
    if (order.customer_id !== input.customer_id) {
      throw new PaymentError("سفارش به این مشتری تعلق ندارد");
    }
    byOrder.set(a.order_id, (byOrder.get(a.order_id) ?? 0) + a.amount_toman);
  }

  if (!input.allow_overpay) {
    for (const [orderId, allocated] of byOrder) {
      const existing = Number(
        (
          await db
            .prepare(
              `SELECT COALESCE(SUM(a.amount_toman), 0) AS paid
                 FROM payment_allocations a
                 JOIN payments p ON p.id = a.payment_id
                WHERE a.order_id = ? AND p.voided_at IS NULL AND p.organization_id = ?`
            )
            .get(orderId, organizationId) as { paid: number }
        ).paid
      );
      const lines = await db
        .prepare(
          `SELECT packs_ordered, packs_delivered, unit_price_toman, unit_cost_toman,
                  qty_per_pack, kg_per_base_unit
             FROM order_lines WHERE order_id = ?`
        )
        .all(orderId) as unknown as LineSnapshot[];
      const total = lines.reduce((sum, l) => sum + lineTotalToman(l), 0);
      if (existing + allocated + await creditOnOrder(db,organizationId,orderId) > total) {
        throw new PaymentError("تخصیص از باقی‌ماندهٔ سفارش بیشتر است");
      }
    }
  }

  return allocs;
}

/** A payment is recorded when the money arrives, so a date well in the future is a typo,
 *  and one years back is almost certainly a wrong year. An unparseable string used to reach
 *  the database and fail later as an empty 500. */
function assertReasonableReceivedAt(receivedAt: unknown): void {
  const t = typeof receivedAt === "string" ? Date.parse(receivedAt) : NaN;
  const day = 86_400_000;
  if (Number.isNaN(t) || t > Date.now() + day || t < Date.now() - 5 * 366 * day) {
    throw new PaymentError("تاریخ دریافت معتبر نیست");
  }
}

/** Insert a payment and its allocations inside a transaction the caller already owns.
 *  `recordDelivery` and the cheque path both need this so the money write joins their
 *  own atomic block. */
export async function recordPaymentTxn(
  db: Db,
  organizationId: number,
  input: RecordPaymentInput,
  options: { historical?: boolean } = {},
): Promise<number> {
  if (!isWholeToman(input.amount_toman) || input.amount_toman <= 0) {
    throw new PaymentError("مبلغ را به تومان، بدون اعشار و بیشتر از صفر وارد کنید");
  }
  assertReasonableReceivedAt(input.received_at);
  const customer = await db
    .prepare("SELECT organization_id FROM customers WHERE id = ?")
    .get(input.customer_id) as { organization_id: number | null } | undefined;
  // NULL organization_id is only a hand-seeded test row -- the boot backfill sets it in
  // production. A non-null mismatch is a genuine cross-tenant write and is refused.
  if (!customer || (customer.organization_id !== null && customer.organization_id !== organizationId)) {
    throw new PaymentError("مشتری پیدا نشد");
  }

  const allocs = await validateAllocations(db, organizationId, input);
  const now = new Date().toISOString();
  // D1: cash taken by a rep, driver or phone-sales person goes into their box until the office counts it.
  const taker = (await db.prepare("SELECT role FROM users WHERE id = ?").get(input.received_by)) as { role: string } | undefined;
  const inHand = !options.historical && input.method === "CASH" && taker !== undefined && HOLDER_ROLES.includes(taker.role) ? 1 : 0;

  const paymentId = Number(
    (await db
      .prepare(
        `INSERT INTO payments
           (organization_id, customer_id, amount_toman, method, received_at, received_by,
            reference, receipt_photo_stem, cheque_id, delivery_stop_id, client_uuid, note, created_at, created_source, in_hand)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        organizationId,
        input.customer_id,
        input.amount_toman,
        input.method,
        input.received_at,
        input.received_by,
        input.reference ?? null,
        input.receipt_photo_stem ?? null,
        input.cheque_id ?? null,
        input.delivery_stop_id ?? null,
        input.client_uuid ?? null,
        input.note ?? null,
        now,
        input.source ?? "form",
        inHand
      )).lastInsertRowid
  );

  const insAlloc = db.prepare(
    "INSERT INTO payment_allocations (payment_id, order_id, amount_toman, created_at) VALUES (?, ?, ?, ?)"
  );
  for (const a of allocs) await insAlloc.run(paymentId, a.order_id, a.amount_toman, now);

  const orderIds = [
    ...new Set(allocs.filter((a) => a.order_id !== null).map((a) => a.order_id as number)),
  ];
  for (const orderId of orderIds) {
    await recomputeOrderPaymentTxn(db, organizationId, orderId);
  }

  if (!options.historical) await tryEmitEvent(
    organizationId,
    {
      kind: "payment.recorded",
      entity_type: "payment",
      entity_id: paymentId,
      actor_user_id: input.received_by,
      // order_ids is what recipientsFor("payment.recorded") resolves salespeople from --
      // one payment can span several orders, so it threads the distinct allocation ids.
      metadata: {
        amount_toman: input.amount_toman,
        method: input.method,
        customer_id: input.customer_id,
        order_ids: orderIds,
      },
    },
    db
  );

  /* The receipt posts in the SAME transaction as the payments row. Two systems that
     record the same money must agree or they will not: if this throws, the payment is
     rolled back with it, and there is never a receipt in one system and not the other.

     postReceipt takes `db` and opens NOTHING -- the caller's BEGIN IMMEDIATE is already
     open here, and a nested BEGIN throws in SQLite. That is the whole reason
     recordPayment/recordPaymentTxn exists as a pair. */
  await postReceipt(db, {
    organizationId,
    paymentId,
    customerId: input.customer_id,
    amountToman: input.amount_toman,
    method: input.method,
    receivedAt: input.received_at,
    receivedBy: input.received_by,
    memo: input.note ?? null,
    intoHand: inHand === 1,
  });

  return paymentId;
}

/** Record a payment. Opens its own transaction; for a call from inside one, use
 *  `recordPaymentTxn`. */
export async function recordPayment(organizationId: number, input: RecordPaymentInput): Promise<number> {
  const db = paymentsRepo.db();
  return await db.tx(async () => {
    const id = await recordPaymentTxn(db, organizationId, input);
    return id;
  });
}

/** The group a customer belongs to, or `undefined` when there is no such customer in this
 *  organisation. Lets a route refuse a write against another group's customer. */
export async function customerGroupOf(organizationId: number, customerId: number): Promise<{ group_id: number | null } | undefined> {
  return await paymentsRepo
    .db()
    .prepare("SELECT group_id FROM customers WHERE id = ? AND (organization_id = ? OR organization_id IS NULL)")
    .get(customerId, organizationId) as { group_id: number | null } | undefined;
}

/** Who may see which receipts: the company's for an owner (`null`), a group's, or a salesperson's. */
export type PaymentScope = { groupIds?: number[]; salespersonId?: number } | null;

export function paymentScopeFor(session: Session): PaymentScope {
  if (isOwner(session.role)) return null;
  return session.role === "group_manager"
    ? { groupIds: assignedGroupIds(session) }
    : { salespersonId: session.user.id };
}

/** The filters the payments screen offers. Dates are Tehran calendar days, YYYY-MM-DD. */
export interface PaymentFilter {
  customer_id?: number;
  query?: string;
  method?: string;
  from?: string;
  to?: string;
  voided?: "hide" | "only" | "all"; // default "hide": a voided receipt is not money
}

/** WHERE for payments `p` joined to customers `c`, under a scope and filters. */
function paymentWhere(organizationId: number, scope: PaymentScope, f: PaymentFilter): { sql: string; params: (number | string)[] } {
  const clauses = ["p.organization_id = ?"];
  const params: (number | string)[] = [organizationId];
  if (f.customer_id !== undefined) {
    clauses.push("p.customer_id = ?");
    params.push(f.customer_id);
  }
  if (scope?.groupIds !== undefined) {
    // A customer with no group yet is company-wide, the same rule tasks and alerts follow.
    clauses.push(
      scope.groupIds.length
        ? `(c.group_id IS NULL OR c.group_id IN (${scope.groupIds.map(() => "?").join(", ")}))`
        : "c.group_id IS NULL"
    );
    params.push(...scope.groupIds);
  }
  if (scope?.salespersonId !== undefined) {
    clauses.push(
      `(p.received_by = ? OR EXISTS (SELECT 1 FROM orders o WHERE o.customer_id = p.customer_id AND o.organization_id = p.organization_id AND o.salesperson_user_id = ?))`
    );
    params.push(scope.salespersonId, scope.salespersonId);
  }
  const search = normalisePersian(f.query ?? "");
  if (search) {
    const fields = "c.business_name || ' ' || c.customer_code || ' ' || COALESCE(p.reference, '')";
    const normalized = `LOWER(regexp_replace(translate(${fields}, 'يىكةأإآ۰۱۲۳۴۵۶۷۸۹٠١٢٣٤٥٦٧٨٩‌‍ـ', 'ییکهااا01234567890123456789'), '[ً-ْ]', '', 'g'))`;
    clauses.push(`${normalized} LIKE ? ESCAPE '\\'`);
    params.push(`%${escapeLike(search)}%`);
  }
  if (f.method) {
    clauses.push("p.method = ?");
    params.push(f.method);
  }
  // received_at is ISO text, so its first ten characters are the day.
  if (f.from) {
    clauses.push("substr(p.received_at, 1, 10) >= ?");
    params.push(f.from);
  }
  if (f.to) {
    clauses.push("substr(p.received_at, 1, 10) <= ?");
    params.push(f.to);
  }
  if ((f.voided ?? "hide") === "hide") clauses.push("p.voided_at IS NULL");
  if (f.voided === "only") clauses.push("p.voided_at IS NOT NULL");
  return { sql: clauses.join(" AND "), params };
}

/** Payments a caller may see, narrowed beyond the organisation.
 *
 *  `groupIds` keeps payments whose customer sits in one of those groups; `salespersonId` keeps
 *  payments the person received or whose customer they have sold to. Both can be given. The
 *  route used to return every payment of the organisation to a salesperson, byte-identical to
 *  the owner's view. */
export async function listPaymentsScoped(
  organizationId: number,
  scope: { groupIds?: number[]; salespersonId?: number; customer_id?: number }
): Promise<PaymentRow[]> {
  const { customer_id, ...who } = scope;
  return await listFilteredPayments(organizationId, who, { customer_id, voided: "all" });
}

export async function listFilteredPayments(organizationId: number, scope: PaymentScope, filter: PaymentFilter): Promise<PaymentRow[]> {
  const w = paymentWhere(organizationId, scope, filter);
  return await paymentsRepo
    .db()
    .prepare(
      `SELECT p.* FROM payments p JOIN customers c ON c.id = p.customer_id
        WHERE ${w.sql} ORDER BY p.received_at DESC, p.id DESC`
    )
    .all(...(w.params as never[])) as unknown as PaymentRow[];
}

/** One page of the payments a caller may see, newest first, and how many there are in all.
 *  The screen used to download every receipt (12,000 rows, 4.6 MB) to show 25. */
export async function pagePayments(
  organizationId: number,
  scope: PaymentScope,
  filter: PaymentFilter,
  page: number,
  pageSize: number
): Promise<{ rows: PaymentRow[]; total: number }> {
  const w = paymentWhere(organizationId, scope, filter);
  const db = paymentsRepo.db();
  const { n } = (await db
    .prepare(`SELECT COUNT(*) AS n FROM payments p JOIN customers c ON c.id = p.customer_id WHERE ${w.sql}`)
    .get(...(w.params as never[]))) as { n: number };
  const rows = (await db
    .prepare(
      `SELECT p.* FROM payments p JOIN customers c ON c.id = p.customer_id
        WHERE ${w.sql} ORDER BY p.received_at DESC, p.id DESC LIMIT ? OFFSET ?`
    )
    .all(...(w.params as never[]), pageSize, Math.max(0, page - 1) * pageSize)) as unknown as PaymentRow[];
  return { rows, total: Number(n) };
}

export async function listPayments(
  organizationId: number,
  filter?: { customer_id?: number }
): Promise<PaymentRow[]> {
  const rows = filter?.customer_id
    ? await paymentsRepo.list(organizationId, { customer_id: filter.customer_id } as Partial<PaymentRow>)
    : await paymentsRepo.list(organizationId);
  return rows.sort((a, b) => (a.received_at < b.received_at ? 1 : -1));
}

export async function getPayment(organizationId: number, id: number): Promise<PaymentRow | undefined> {
  return await paymentsRepo.get(organizationId, id);
}

export async function paymentVisibleTo(session: Session, id: number): Promise<PaymentRow | undefined> {
  const where = paymentWhere(session.organizationId, paymentScopeFor(session), { voided: "all" });
  return await paymentsRepo.db().prepare(
    `SELECT p.* FROM payments p JOIN customers c ON c.id = p.customer_id WHERE p.id = ? AND ${where.sql}`
  ).get(id, ...where.params) as PaymentRow | undefined;
}

/** Record that a payment (a POS or card-to-card receipt) has a photo, and stamp the
 *  stem onto the payment. The image bytes are written by the route, like the customer
 *  photo path. One transaction. */
export async function attachReceiptPhoto(
  organizationId: number,
  paymentId: number,
  fileStem: string,
  caption?: string | null
): Promise<void> {
  const db = paymentsRepo.db();
  if (!await paymentsRepo.get(organizationId, paymentId)) throw new PaymentError("دریافت پیدا نشد");
  const now = new Date().toISOString();
  await db.tx(async () => {
    await db.prepare(
      `INSERT INTO photos (entity_type, entity_id, file_stem, caption, taken_at, created_at)
       VALUES ('payment', ?, ?, ?, ?, ?)`
    ).run(paymentId, fileStem, caption ?? null, now, now);
    await db.prepare(
      "UPDATE payments SET receipt_photo_stem = ? WHERE id = ? AND organization_id = ?"
    ).run(fileStem, paymentId, organizationId);
  });
}

export async function allocationsOfPayment(
  organizationId: number,
  paymentId: number
): Promise<{ order_id: number | null; amount_toman: number }[]> {
  const db = paymentsRepo.db();
  const payment = await paymentsRepo.get(organizationId, paymentId);
  if (!payment) throw new PaymentError("دریافت پیدا نشد");
  return await db
    .prepare(
      "SELECT order_id, amount_toman FROM payment_allocations WHERE payment_id = ? ORDER BY id"
    )
    .all(paymentId) as unknown as { order_id: number | null; amount_toman: number }[];
}

export async function paymentAllocationEvents(paymentId: number) {
  return await paymentsRepo.db().prepare(
    "SELECT id, order_id, amount_toman, created_at FROM payment_allocations WHERE payment_id = ? ORDER BY created_at, id"
  ).all(paymentId) as unknown as { id: number; order_id: number | null; amount_toman: number; created_at: string }[];
}

/** Replace a payment's allocations wholesale, inside one transaction.
 *
 *  This is the write behind the allocation UI. Allocation used to be FIFO and invisible:
 *  a customer 40M on account could not see which orders it covered, let alone disagree.
 *  The money was never wrong — the screen just refused to explain it.
 *
 *  Two things this deliberately does NOT do:
 *
 *  - It does not touch the payment's own row or its ledger journal. Re-allocating does not
 *    move money; the receipt is still the receipt, still Dr cash / Cr AR. Only the
 *    attribution between orders changes, so there is nothing new to post. (A future
 *    "split a receipt into two" feature WOULD need a journal, and would not belong here.)
 *  - It does not delete allocations and reinsert them in two steps. The old rows go and the
 *    new ones land in ONE transaction, because a crash between them would leave a payment
 *    whose rows sum to nothing at all — and every order's `paid_toman` cache quietly wrong,
 *    with nothing to recompute it from.
 *
 *  Every order it TOUCHED is recomputed, not just the ones in the new list: moving money
 *  OFF an order must reset that order, and it is no longer in the new list by definition. */
export async function replaceAllocations(
  organizationId: number,
  paymentId: number,
  allocations: AllocationInput[]
): Promise<void> {
  const db = paymentsRepo.db();
  const payment = await db
    .prepare(
      "SELECT customer_id, amount_toman, voided_at FROM payments WHERE id = ? AND organization_id = ?"
    )
    .get(paymentId, organizationId) as
    | { customer_id: number; amount_toman: number; voided_at: string | null }
    | undefined;
  // Another org's payment reads as not found, and a voided one is immutable: voiding
  // DROPPED its allocations, so there is nothing left to re-point at anything.
  if (!payment) throw new PaymentError("دریافت پیدا نشد");
  if (payment.voided_at) throw new PaymentError("دریافت باطل‌شده قابل ویرایش نیست");

  const kept = allocations.filter((a) => a.amount_toman > 0);
  const sum = kept.reduce((s, a) => {
    if (!isWholeToman(a.amount_toman)) throw new PaymentError("مبلغ تخصیص را به تومان و بدون اعشار وارد کنید");
    return s + a.amount_toman;
  }, 0);
  // The sum must equal the RECEIPT, not the remainder: allocation explains where the whole
  // payment went, and an unexplained gap is exactly what this screen exists to remove.
  if (sum !== payment.amount_toman) {
    throw new PaymentError("جمع تخصیص‌ها با مبلغ دریافت برابر نیست");
  }

  // Which orders are fair game: this customer's delivered orders, each with what it is
  // worth. An order outside that set is refused outright.
  const open = new Map(
    (await deliveredOrdersForCustomer(db, organizationId, payment.customer_id)).map((o) => [
      o.id,
      o.total_toman,
    ])
  );

  const touched = new Set<number>();
  for (const a of kept) {
    if (a.order_id === null) continue;
    const total = open.get(a.order_id);
    if (total === undefined) throw new PaymentError("سفارش متعلق به این مشتری نیست");
    // This payment's OWN current holding is excluded, so re-sending the same split is not
    // read as doubling it. Everything else already on the order is a hard ceiling.
    const elsewhere = Number(
      (
        await db
          .prepare(
            `SELECT COALESCE(SUM(a2.amount_toman), 0) AS amt
               FROM payment_allocations a2 JOIN payments p2 ON p2.id = a2.payment_id
              WHERE a2.order_id = ? AND p2.organization_id = ? AND p2.voided_at IS NULL AND p2.id <> ?`
          )
          .get(a.order_id, organizationId, paymentId) as { amt: number }
      ).amt
    );
    if (elsewhere + a.amount_toman > total) {
      throw new PaymentError("تخصیص بیش از مبلغ سفارش است");
    }
    touched.add(a.order_id);
  }

  // Everything the OLD allocations touched has to be reset too.
  for (const row of await db
    .prepare("SELECT order_id FROM payment_allocations WHERE payment_id = ? AND order_id IS NOT NULL")
    .all(paymentId) as unknown as { order_id: number }[]) {
    touched.add(row.order_id);
  }

  const now = new Date().toISOString();
  await db.tx(async () => {
    await db.prepare("SELECT id FROM payments WHERE organization_id=? AND id=? FOR UPDATE").get(organizationId, paymentId);
    if (await db.prepare("SELECT 1 FROM cash_refunds WHERE organization_id=? AND historical_payment_id=?")
      .get(organizationId, paymentId)) throw new PaymentError("رسید دارای استرداد تاریخی قابل ویرایش نیست");
    await db.prepare("DELETE FROM payment_allocations WHERE payment_id = ?").run(paymentId);
    const ins = db.prepare(
      "INSERT INTO payment_allocations (payment_id, order_id, amount_toman, created_at) VALUES (?, ?, ?, ?)"
    );
    for (const a of kept) await ins.run(paymentId, a.order_id, a.amount_toman, now);
    for (const orderId of touched) await recomputeOrderPaymentTxn(db, organizationId, orderId);
  });
}

/** Void a payment: mark it, drop its allocations, and reset every order it had
 *  touched. Reversible only by recording a fresh payment. */
export async function voidPayment(
  organizationId: number,
  id: number,
  voidedBy: number,
  reason: string
): Promise<void> {
  const db = paymentsRepo.db();
  await db.tx(async () => {
    await voidPaymentTxn(db, organizationId, id, voidedBy, reason);
  });
}

/** E5: the person who took a payment may void it themselves within the owner's window (default 15 minutes), cash-like
 *  methods only. Returns null when allowed, or the reason in words. Managers do not need this check. */
export async function selfVoidProblem(organizationId: number, id: number, userId: number): Promise<string | null> {
  const p = (await paymentsRepo.db()
    .prepare("SELECT received_by, method, created_at, voided_at FROM payments WHERE id = ? AND organization_id = ?")
    .get(id, organizationId)) as { received_by: number; method: string; created_at: string; voided_at: string | null } | undefined;
  const minutes = (await thresholdsFor(organizationId)).undo_own_minutes;
  const refusal = "فقط مدیر یا ثبت‌کنندهٔ دریافت، در مهلت کوتاه پس از ثبت، می‌تواند آن را باطل کند";
  if (!p || p.voided_at || Number(p.received_by) !== userId || !SELF_UNDO_METHODS.includes(p.method)) return refusal;
  return withinUndoWindow(p.created_at, Date.now(), minutes) ? null : refusal;
}

const ZERO_DEBT = (): CustomerDebt => ({
  total: 0,
  bucket_0_7: 0,
  bucket_8_30: 0,
  bucket_30_plus: 0,
});

function ageDays(nowISO: string, refISO: string): number {
  return Math.floor((Date.parse(nowISO) - Date.parse(refISO)) / 86_400_000);
}

function bucketOf(debt: CustomerDebt, days: number, amount: number): void {
  if (days < 8) debt.bucket_0_7 += amount;
  else if (days < 31) debt.bucket_8_30 += amount;
  else debt.bucket_30_plus += amount;
}

/** A customer's live balance, computed -- never stored.
 *
 *  `total` is `opening_balance + Σ(delivered order totals) − Σ(non-voided allocations
 *  for this customer, on-account slices included)`. The three buckets age each
 *  still-unpaid delivered order by `asOf − delivered_at` (falling back to the order
 *  date); the opening balance is old by definition and lands wholly in `bucket_30_plus`.
 */
export async function customerDebt(
  organizationId: number,
  customerId: number,
  asOf?: string
): Promise<CustomerDebt> {
  const db = paymentsRepo.db();
  const now = asOf ?? new Date().toISOString();

  const opening = Number(
    (
      await db
        .prepare("SELECT COALESCE(opening_balance_toman, 0) AS ob FROM customers WHERE id = ? AND organization_id = ?")
        .get(customerId, organizationId) as { ob: number } | undefined
    )?.ob ?? 0
  );

  const allocated = Number(
    (
      await db
        .prepare(
          `SELECT COALESCE(SUM(a.amount_toman), 0) AS s
             FROM payment_allocations a
             JOIN payments p ON p.id = a.payment_id
            WHERE p.customer_id = ? AND p.organization_id = ? AND p.voided_at IS NULL`
        )
        .get(customerId, organizationId) as { s: number }
    ).s
  );

  const debt = ZERO_DEBT();
  debt.total = opening;
  debt.bucket_30_plus = opening;

  for (const o of await deliveredOrdersForCustomer(db, organizationId, customerId)) {
    debt.total += o.total_toman;
    const outstanding = Math.max(0, o.total_toman - o.paid_toman);
    if (outstanding > 0) bucketOf(debt, ageDays(now, o.delivered_at ?? o.order_date), outstanding);
  }
  debt.total -= allocated;
  return debt;
}

/** Every customer's debt in one pass, for the dashboard and reports. */
export async function customerDebtsForOrg(
  organizationId: number,
  asOf?: string
): Promise<Map<number, CustomerDebt>> {
  const db = paymentsRepo.db();
  const now = asOf ?? new Date().toISOString();
  const out = new Map<number, CustomerDebt>();

  const customers = await db
    .prepare("SELECT id, COALESCE(opening_balance_toman, 0) AS ob FROM customers WHERE organization_id = ?")
    .all(organizationId) as unknown as { id: number; ob: number }[];
  for (const c of customers) {
    const d = ZERO_DEBT();
    d.total = c.ob;
    d.bucket_30_plus = c.ob;
    out.set(c.id, d);
  }

  /* Order totals are summed in SQL. Each line is rounded to whole Toman BEFORE it is added,
     exactly as lineTotalToman does (round half away from zero, on the delivered packs when
     there are any and the ordered ones otherwise), so the sum is the same integer the
     per-line JS arithmetic produced. Only the orders still owing anything come back to JS,
     where the ageing buckets are applied -- a few thousand rows instead of every line the
     organisation has ever delivered. tests/debts-aggregate.test.ts holds this equal to the
     original row-by-row version. */
  /* One pass: the per-order totals are materialised once, then read two ways -- a row per
     customer (their delivered total) and a row per order that still owes something (for the
     ageing buckets). kind 0 / kind 1 tells the two apart.

     An order's total is read from orders.total_toman (lib/repo/orderFigures.ts). When that is
     empty -- an order whose lines were changed by something that did not refill it -- it is summed
     from the lines instead, each line rounded to whole Toman BEFORE it is added (round half away
     from zero, on the delivered packs when there are any), exactly as lineTotalToman does. The
     COALESCE only evaluates that subquery for the rows that need it. Either way the number is the
     same integer; tests/debts-aggregate.test.ts and tests/order-figures.test.ts hold both paths
     equal to the original row-by-row version. */
  const rows = await db
    .prepare(
      `WITH ot AS MATERIALIZED (
         SELECT o.customer_id AS customer_id, o.order_date AS order_date, o.delivered_at AS delivered_at,
                o.paid_toman AS paid_toman,
                COALESCE(
                  o.total_toman,
                  (SELECT COALESCE(SUM(CAST(${round("COALESCE(l.packs_delivered, l.packs_ordered) * l.unit_price_toman")} AS INTEGER)), 0)
                     FROM order_lines l WHERE l.order_id = o.id)
                ) AS total
           FROM orders o
           JOIN customers c ON c.id = o.customer_id
          WHERE c.organization_id = ? AND o.status IN (${sqlStatusList(FULFILLED_ORDER_STATUSES)})
       )
       SELECT 0 AS kind, customer_id, SUM(total) AS amount, NULL AS order_date, NULL AS delivered_at
         FROM ot GROUP BY customer_id
       UNION ALL
       SELECT 1, customer_id, total - paid_toman, order_date, delivered_at
         FROM ot WHERE total > paid_toman`
    )
    .all(organizationId) as unknown as {
    kind: number;
    customer_id: number;
    amount: number;
    order_date: string | null;
    delivered_at: string | null;
  }[];
  for (const r of rows) {
    const d = out.get(r.customer_id);
    if (!d) continue;
    if (r.kind === 0) d.total += r.amount;
    else bucketOf(d, ageDays(now, r.delivered_at ?? r.order_date!), r.amount);
  }

  const allocRows = await db
    .prepare(
      `SELECT p.customer_id, COALESCE(SUM(a.amount_toman), 0) AS allocated
         FROM payment_allocations a
         JOIN payments p ON p.id = a.payment_id
        WHERE p.organization_id = ? AND p.voided_at IS NULL
        GROUP BY p.customer_id`
    )
    .all(organizationId) as unknown as { customer_id: number; allocated: number }[];
  for (const r of allocRows) {
    const d = out.get(r.customer_id);
    if (d) d.total -= r.allocated;
  }

  return out;
}

/** customerDebtsForOrg, memoised for the length of one server render.
 *
 *  The dashboard asks for the whole organisation's debt three times in one request -- the
 *  stat tiles, the health overview and the action center's overdue bucket -- and each pass
 *  walks every delivered order and line. React's cache() shares one result across those
 *  calls inside a single RSC render and discards it afterwards; outside a render (route
 *  handlers, scripts, tests) it simply calls through, so nothing can go stale. Callers must
 *  treat the Map as read-only. */
export const customerDebtsForOrgOnce = cache(async (organizationId: number) => await customerDebtsForOrg(organizationId));

export async function voidPaymentTxn(
  db: Db,
  organizationId: number,
  id: number,
  voidedBy: number,
  reason: string,
  effectiveAt?: string,
): Promise<void> {
  const payment = await db
    .prepare(
      `SELECT id, customer_id, amount_toman, method, received_at, received_by, voided_at
         FROM payments WHERE id = ? AND organization_id = ? FOR UPDATE`
    )
    .get(id, organizationId) as
    | {
        id: number;
        customer_id: number;
        amount_toman: number;
        method: string;
        received_at: string;
        received_by: number;
        voided_at: string | null;
      }
    | undefined;
  if (!payment) throw new PaymentError("دریافت پیدا نشد");
  if (await db.prepare("SELECT 1 FROM cash_refunds WHERE organization_id=? AND historical_payment_id=?")
    .get(organizationId, id)) throw new PaymentError("رسید دارای استرداد تاریخی قابل ابطال نیست");
  if (payment.voided_at) throw new PaymentError("این دریافت قبلاً باطل شده است");

  /* Read the ORIGINAL receipt journal BEFORE the UPDATE. The reversal points at it, and
     after this function runs the voided payment is excluded from the backfill's work
     list -- so a later attempt to find it would find nothing. Order is half the fix. */
  const originalJournalId = await receiptJournalIdFor(payment.id);

  const touched = (
    await db
      .prepare(
        "SELECT DISTINCT order_id FROM payment_allocations WHERE payment_id = ? AND order_id IS NOT NULL"
      )
      .all(id) as unknown as { order_id: number }[]
  ).map((r) => r.order_id);

  const now = effectiveAt ?? new Date().toISOString();
  await db.prepare(
    "UPDATE payments SET voided_at = ?, voided_by = ?, void_reason = ? WHERE id = ?"
  ).run(now, voidedBy, reason, id);
  await db.prepare("DELETE FROM payment_allocations WHERE payment_id = ?").run(id);

  /* A payment recorded before the ledger existed has no receipt journal. Voiding it must
     not invent a reversal for money the ledger never saw -- that would post a credit with
     no matching debit and break the trial balance. Skipping is the honest answer, and the
     backfill leaves that payment unposted in both systems, consistently. */
  if (originalJournalId !== undefined) {
    await postReceiptReversal(db, {
      organizationId,
      paymentId: payment.id,
      customerId: payment.customer_id,
      amountToman: payment.amount_toman,
      method: payment.method,
      originalJournalId,
      reversedAt: now,
      reversedBy: voidedBy,
      reason,
      fromHand: await stillInHand(payment.id),
    });
  }

  for (const orderId of touched) await recomputeOrderPaymentTxn(db, organizationId, orderId);
}
