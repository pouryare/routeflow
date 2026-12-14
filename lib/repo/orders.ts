import { numberInvoice } from "./invoice";
import type { Db } from "@/lib/database/client";
import { makeRepo } from "./base";
import {
  orderTransition,
  ORDER_STATUS_LABEL,
  legalOrderActions,
  REOPEN_DAYS,
  withinReopenWindow,
  type OrderStatus,
  type OrderAction,
  type OrderRole,
  type OrderEffect,
} from "@/lib/orderStateMachine";
import { reserveForOrder, releaseForOrder, consumeForOrder } from "./stock";
import { convertOnDelivery } from "./crm/conversion";
import { tryEmitEvent } from "./events";
import { dueDateFor, isTermKind } from "@/lib/paymentTerms";
import { tehranTodayIso } from "@/lib/jalali";
import { linesByOrder, orderPricingSnapshot } from "./orderLines";

/** A refusal the caller shows the user, not a bug. */
export class OrderError extends Error {}
/** The (from, action) pair is not a legal edge. `.legal` lists what the actor could do
 *  instead. Routes map this to 409. */
export class OrderTransitionError extends OrderError {
  legal: OrderAction[];
  constructor(message: string, legal: OrderAction[]) {
    super(message);
    this.legal = legal;
  }
}
/** The edge exists but this role may not fire it. Routes map this to 403. */
export class OrderRoleError extends OrderError {}

export interface OrderRow {
  id: number;
  organization_id: number;
  order_no: string;
  customer_id: number;
  group_id: number | null;
  salesperson_user_id: number | null;
  status: OrderStatus;
  order_type: string;
  priority: string;
  offline: number;
  order_date: string;
  delivered_at: string | null;
  payment_status: string;
  paid_toman: number;
  credit_override_by: number | null;
  below_min_reason: string | null;
  credit_hold: number;
  notes: string | null;
  created_by: number;
  created_at: string;
  updated_at: string;
}

export const ordersRepo = makeRepo<OrderRow>("orders", { tenant: true });

export interface OrderEventRow {
  id: number;
  organization_id: number;
  order_id: number;
  from_status: string | null;
  to_status: string;
  action: string;
  actor_user_id: number | null;
  reason_code_id: number | null;
  note: string | null;
  device_time: string | null;
  created_at: string;
}

export interface AdvanceOpts {
  reason_code_id?: number | null;
  note?: string | null;
  device_time?: string | null;
  /** Join the caller's open transaction instead of opening one. */
  db?: Db;
}

/** Write one order_events row. Caller supplies an open connection. */
export async function appendOrderEvent(
  conn: Db,
  row: {
    organization_id: number;
    order_id: number;
    from_status: string | null;
    to_status: string;
    action: string;
    actor_user_id: number | null;
    /** Who was really driving, when this happened under Login-As. NULL for an ordinary
     *  write, so a caller that knows nothing about impersonation needs no change. */
    impersonated_by?: number | null;
    reason_code_id?: number | null;
    note?: string | null;
    device_time?: string | null;
  }
): Promise<void> {
  await conn
    .prepare(
      `INSERT INTO order_events
         (organization_id, order_id, from_status, to_status, action, actor_user_id,
          impersonated_by, reason_code_id, note, device_time, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      row.organization_id,
      row.order_id,
      row.from_status,
      row.to_status,
      row.action,
      row.actor_user_id,
      row.impersonated_by ?? null,
      row.reason_code_id ?? null,
      row.note ?? null,
      row.device_time ?? null,
      new Date().toISOString()
    );
}

/** Hook points that Tasks 8 and 9 fill. Kept here so advanceOrder's effect switch has a
 *  single dispatch table and no forward import cycle. */
export interface EffectHandlers {
  createCreditApprovalTask?: (conn: Db, orgId: number, orderId: number, actorId: number | null) => Promise<void>;
  spawnBackorder?: (conn: Db, orgId: number, orderId: number, actorId: number | null) => Promise<void>;
}
const effectHandlers: EffectHandlers = {};
export function registerOrderEffectHandlers(h: EffectHandlers): void {
  Object.assign(effectHandlers, h);
}

async function runEffect(
  effect: OrderEffect,
  conn: Db,
  orgId: number,
  orderId: number,
  actorId: number | null
): Promise<void> {
  switch (effect) {
    case "freezeCustomer":
      // A12: the first confirmation keeps the copy; a later re-confirm (credit or hold released) does not overwrite it.
      await conn
        .prepare(
          `UPDATE orders SET ship_name = c.business_name, ship_phone = c.phone, ship_address = c.address
             FROM customers c WHERE c.id = orders.customer_id AND orders.id = ? AND orders.organization_id = ? AND orders.ship_name IS NULL`
        )
        .run(orderId, orgId);
      return;
    case "numberInvoice":
      await numberInvoice(conn, orgId, orderId);
      return;
    case "reserveStock":
      await reserveForOrder(orgId, orderId, conn);
      return;
    case "releaseReservations":
      await releaseForOrder(orgId, orderId, conn);
      return;
    case "consumeReservations":
      await consumeForOrder(orgId, orderId, conn);
      return;
    case "clearCreditHold":
      await conn
        .prepare("UPDATE orders SET credit_hold = 0 WHERE id = ? AND organization_id = ?")
        .run(orderId, orgId);
      return;
    case "stampDelivered":
      await conn
        .prepare(
          "UPDATE orders SET delivered_at = COALESCE(delivered_at, ?) WHERE id = ? AND organization_id = ?"
        )
        .run(new Date().toISOString(), orderId, orgId);
      // D5: the due date is fixed now, from the customer's terms on the day of delivery.
      {
        const row = (await conn
          .prepare(
            `SELECT c.payment_terms_kind AS kind, c.payment_terms_days AS days, o.delivered_at FROM orders o JOIN customers c ON c.id = o.customer_id WHERE o.id = ? AND o.organization_id = ? AND o.due_date IS NULL`
          )
          .get(orderId, orgId)) as { kind: string; days: number; delivered_at: string } | undefined;
        if (row) {
          await conn
            .prepare("UPDATE orders SET due_date = ? WHERE id = ? AND organization_id = ?")
            .run(dueDateFor(isTermKind(row.kind) ? row.kind : "days", Number(row.days), tehranTodayIso(new Date(row.delivered_at))), orderId, orgId);
        }
      }
      return;
    /* The goods came back, so the customer owes nothing for them.
     *
     * Without this, an order sitting in RETURNED still carried its full amount as owed --
     * a terminal state with a live liability attached, which is the worst of both. The
     * customer keeps whatever balance they had before this order; this order stops adding to
     * it. */
    case "stampReturned":
      await conn
        .prepare(
          "UPDATE orders SET total_toman = 0, paid_toman = 0, payment_status = 'unpaid' WHERE id = ? AND organization_id = ?"
        )
        .run(orderId, orgId);
      return;
    case "createCreditApprovalTask":
      await effectHandlers.createCreditApprovalTask?.(conn, orgId, orderId, actorId);
      return;
    case "spawnBackorder":
      await effectHandlers.spawnBackorder?.(conn, orgId, orderId, actorId);
      return;
  }
}

/** Move an order along the machine. Loads the order (tenant-scoped -> 404 on a miss or a
 *  cross-tenant id), checks the (from, action) edge exists (-> OrderTransitionError /
 *  409) and that the actor's role may fire it (-> OrderRoleError / 403), runs the
 *  transition's effects in order, updates orders.status and writes one order_events row.
 *  Returns the new status. Joins `opts.db` if given, else opens BEGIN IMMEDIATE. */
export async function advanceOrder(
  organizationId: number,
  orderId: number,
  action: OrderAction,
  actor: { id: number | null; role: OrderRole; roles?: readonly OrderRole[]; actorId?: number },
  opts: AdvanceOpts = {}
): Promise<OrderStatus> {
  const conn = opts.db ?? ordersRepo.db();

  const apply = async (): Promise<OrderStatus> => {
    const order = await conn
      .prepare("SELECT id, status, historical_invoice_reference FROM orders WHERE id = ? AND organization_id = ? FOR UPDATE")
      .get(orderId, organizationId) as { id: number; status: OrderStatus; historical_invoice_reference: string | null } | undefined;
    if (!order) throw new OrderError("سفارش پیدا نشد");

    if (order.historical_invoice_reference) {
      throw new OrderTransitionError("برای سفارش تاریخی از ثبت اصلاحات تاریخی استفاده کنید", []);
    }
    const from = order.status;
    const t = orderTransition(from, action);
    if (!t) {
      throw new OrderTransitionError(
        `از وضعیت «${ORDER_STATUS_LABEL[from] ?? from}» این کار انجام نمی‌شود`,
        legalOrderActions(from, actor.role)
      );
    }
    /* The guard is a SET intersection. A delivery driver whose ACTIVE role is field_rep taps
       the van card, then tries to mark a stop delivered: `actor.role` is field_rep, it is not
       in the delivery edge, and the transition is refused — by the guard meant to protect
       them, in a van, at the last step of the promise this design makes.

       `actor.roles` is the person's full set, when the caller has it. `actor.role` is
       appended so a caller that passes only the single role behaves exactly as before:
       the union never removes an authority the old code granted. */
    const heldRoles: readonly string[] = actor.roles
      ? Array.from(new Set([...actor.roles, actor.role]))
      : [actor.role];
    if (!t.roles.some((r) => heldRoles.includes(r))) {
      throw new OrderRoleError("نقش شما اجازهٔ این تغییر وضعیت را ندارد");
    }

    /* A discount nobody has approved yet holds the order at review: confirming would lock a price the
       company has not agreed to (lib/discounts.ts). Whoever answers the discount lets it through. */
    if (t.to === "CONFIRMED" || action === "plan" || action === "freeze" || action === "startRoute") {
      const waiting = await conn
        .prepare("SELECT 1 FROM order_discounts WHERE order_id = ? AND status = 'pending' LIMIT 1")
        .get(orderId);
      if (waiting) throw new OrderError("تخفیف این سفارش هنوز تأیید نشده است");
      const approved = await conn
        .prepare("SELECT pricing_snapshot FROM order_discounts WHERE order_id = ? AND organization_id = ? AND status = 'approved' LIMIT 1")
        .get(orderId, organizationId) as { pricing_snapshot: string | null } | undefined;
      if (approved?.pricing_snapshot) {
        const lines = (await linesByOrder(conn, [orderId])).get(orderId) ?? [];
        if (approved.pricing_snapshot !== orderPricingSnapshot(lines)) {
          throw new OrderError("قیمت یا تعداد اقلام از زمان تأیید تخفیف تغییر کرده است؛ تخفیف باید دوباره بررسی شود");
        }
      }
    }

    if (action === "reopen") {
      if (!opts.note?.trim()) throw new OrderError("برای بازگشایی سفارش، دلیل را بنویسید");
      const hist = await conn
        .prepare(
          `SELECT MAX(CASE WHEN to_status = 'CANCELLED' THEN created_at END) AS cancelled_at,
                  MAX(CASE WHEN to_status IN ('DELIVERED','PARTIALLY_DELIVERED') THEN 1 ELSE 0 END) AS delivered
             FROM order_events_all WHERE order_id = ? AND organization_id = ?`
        )
        .get(orderId, organizationId) as { cancelled_at: string | null; delivered: number | null } | undefined;
      if (Number(hist?.delivered ?? 0) > 0) throw new OrderError("سفارشی که تحویل شده بود بازگشایی نمی‌شود");
      if (!withinReopenWindow(hist?.cancelled_at ?? null, new Date().toISOString())) {
        throw new OrderError(`بازگشایی فقط تا ${REOPEN_DAYS.toLocaleString("fa-IR")} روز پس از لغو ممکن است`);
      }
    }

    for (const effect of t.effects ?? []) {
      await runEffect(effect, conn, organizationId, orderId, actor.id);
    }

    await conn
      .prepare("UPDATE orders SET status = ?, updated_at = ? WHERE id = ? AND organization_id = ?")
      .run(t.to, new Date().toISOString(), orderId, organizationId);

    if (t.to === "DELIVERED" || t.to === "PARTIALLY_DELIVERED") {
      await convertOnDelivery(conn, organizationId, orderId, actor.id);
    }

    await appendOrderEvent(conn, {
      organization_id: organizationId,
      order_id: orderId,
      from_status: from,
      to_status: t.to,
      action,
      actor_user_id: actor.role === "system" ? actor.id : actor.id,
      /* The two names. actor_id is whose account the order moved in; this is who was
         really holding it. NULL whenever nobody is impersonating. */
      impersonated_by: actor.actorId ?? null,
      reason_code_id: opts.reason_code_id ?? null,
      note: opts.note ?? null,
      device_time: opts.device_time ?? null,
    });

    // Phase 7: mirror the transition onto the generic event bus so rules can listen.
    await tryEmitEvent(
      organizationId,
      {
        kind: `order.${action}`,
        entity_type: "order",
        entity_id: orderId,
        actor_user_id: actor.id,
        metadata: { from, to: t.to },
      },
      conn
    );

    return t.to;
  };

  if (opts.db) return await apply();
  return await conn.tx(async () => {
    const to = await apply();
    return to;
  });
}

/** The order's transition history, oldest first, with the actor's display name. */
export async function orderEvents(
  organizationId: number,
  orderId: number
): Promise<(OrderEventRow & { actor_name: string | null; reason_label: string | null })[]> {
  return await ordersRepo
    .db()
    .prepare(
      `SELECT e.*, u.display_name AS actor_name, rc.label_fa AS reason_label
         FROM order_events_all e
         LEFT JOIN users u ON u.id = e.actor_user_id
         LEFT JOIN reason_codes rc ON rc.id = e.reason_code_id
        WHERE e.order_id = ? AND e.organization_id = ?
        ORDER BY e.id`
    )
    .all(orderId, organizationId) as unknown as (OrderEventRow & {
    actor_name: string | null;
    reason_label: string | null;
  })[];
}

/** What `role` could do to this order right now -- for rendering buttons. Empty if the
 *  order is missing or cross-tenant.
 *
 *  Accepts a set for the same reason the guard does, and for a sharper reason: a button the
 *  guard would refuse is worse than a missing one, because it is a lie the driver taps in a
 *  van. Whatever renders buttons and whatever enforces must read the same set. */
export async function legalActionsForOrder(
  organizationId: number,
  orderId: number,
  role: OrderRole | readonly OrderRole[]
): Promise<OrderAction[]> {
  const order = await ordersRepo.get(organizationId, orderId);
  if (!order) return [];
  return legalOrderActions(order.status, role);
}
