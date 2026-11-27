import { getDb } from "@/lib/db";
import { driverStatementFor } from "@/lib/driverCommissionLedger";
import { statementFor } from "@/lib/commissionLedger";
import { managerStatementFor } from "@/lib/managerCommissionLedger";
import { commissionPaymentsFor } from "@/lib/repo/commissionPayments";
import { orderFiguresOf } from "@/lib/repo/orderFigures";
import type { LineSnapshot } from "@/lib/orderMath";
import { isVanRole, type Role } from "@/lib/roles";

interface StaffPeriod {
  from: string;
  to: string;
  until: string;
}

export interface Daily {
  day: string;
  orders: number;
  completed: number;
  returns: number;
  delivered: number;
  refused: number;
  visits: number;
  received: number;
  netSales: number;
  visitSales: number;
  followUps: number;
}

export async function activityFor(organizationId: number, userId: number, period: StaffPeriod) {
  const report = await getDb().prepare(
    `WITH activity AS (
       SELECT LEFT(o.order_date, 10) AS day,
         COUNT(*) FILTER (WHERE o.order_type = 'SALE' AND o.status <> 'CANCELLED') AS orders,
         COUNT(*) FILTER (WHERE o.order_type = 'SALE' AND o.status IN ('DELIVERED','CLOSED')) AS completed,
         COUNT(*) FILTER (WHERE o.status = 'RETURNED' OR (o.order_type = 'RETURN' AND o.status <> 'CANCELLED')) AS returns,
         0 AS delivered, 0 AS refused, 0 AS visits, 0 AS received, 0 AS follow_ups
       FROM orders o WHERE o.organization_id = ? AND o.created_by = ? AND o.order_date >= ? AND o.order_date < ? GROUP BY 1
       UNION ALL
       SELECT r.run_date, 0, 0, 0,
         COUNT(*) FILTER (WHERE s.status = 'delivered'),
         COUNT(*) FILTER (WHERE s.status = 'refused'), 0, 0, 0
       FROM delivery_stops s JOIN delivery_runs r ON r.id = s.run_id
       WHERE r.organization_id = ? AND COALESCE(s.delivered_by, r.driver_user_id) = ? AND r.run_date >= ? AND r.run_date < ? GROUP BY 1
       UNION ALL
       SELECT LEFT(created_at, 10), 0, 0, 0, 0, 0, COUNT(*), 0, 0
       FROM lead_visit_activities WHERE organization_id = ? AND user_id = ? AND created_at >= ? AND created_at < ? GROUP BY 1
       UNION ALL
       SELECT LEFT(received_at, 10), 0, 0, 0, 0, 0, 0, SUM(amount_toman), 0
       FROM payments WHERE organization_id = ? AND received_by = ? AND voided_at IS NULL
         AND method NOT IN ('CREDIT_NOTE', 'LEFTOVER') AND received_at >= ? AND received_at < ? GROUP BY 1
       UNION ALL
       SELECT LEFT(occurred_at, 10), 0, 0, 0, 0, 0, 0, 0, COUNT(*)
         FROM activities WHERE organization_id = ? AND user_id = ? AND completed_task_id IS NOT NULL
          AND occurred_at >= ? AND occurred_at < ? GROUP BY 1
     )
     SELECT day, SUM(orders) AS orders, SUM(completed) AS completed, SUM(returns) AS returns,
       SUM(delivered) AS delivered, SUM(refused) AS refused, SUM(visits) AS visits, SUM(received) AS received, SUM(follow_ups) AS follow_ups
     FROM activity GROUP BY day ORDER BY day`
  ).all(
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
  );
  const netSales = await getDb().prepare(
    `SELECT o.id, o.order_type, o.channel, LEFT(o.order_date, 10) AS day, o.discount_toman, o.total_toman,
            l.id AS line_id, l.packs_ordered, l.packs_delivered, l.unit_price_toman, l.unit_cost_toman, l.qty_per_pack, l.kg_per_base_unit
       FROM orders o LEFT JOIN order_lines l ON l.order_id = o.id AND o.total_toman IS NULL
      WHERE o.organization_id = ? AND o.created_by = ? AND o.order_date >= ? AND o.order_date < ?
        AND ((o.order_type = 'SALE' AND o.status IN ('DELIVERED','PARTIALLY_DELIVERED','CLOSED')) OR
             (o.order_type = 'RETURN' AND o.status <> 'CANCELLED'))
      ORDER BY o.id, l.id`,
  ).all(organizationId, userId, period.from, period.until) as unknown as (LineSnapshot & {
    id: number; line_id: number | null; day: string; order_type: string; channel: string | null; discount_toman: number; total_toman: number | null;
  })[];
  const byOrder = new Map<number, typeof netSales>();
  for (const line of netSales) {
    const order = byOrder.get(line.id) ?? [];
    order.push(line);
    byOrder.set(line.id, order);
  }
  const byDay = new Map<string, { net: number; visit: number }>();
  for (const order of byOrder.values()) {
    const first = order[0];
    const amount = Number(first.total_toman ?? orderFiguresOf(order.filter((line) => line.line_id !== null), Number(first.discount_toman)).total_toman);
    const total = byDay.get(first.day) ?? { net: 0, visit: 0 };
    const signed = first.order_type === "RETURN" ? -Math.abs(amount) : amount;
    total.net += signed;
    if (first.channel === "visit") total.visit += signed;
    byDay.set(first.day, total);
  }
  return report.map((row) => ({
    day: String(row.day), orders: Number(row.orders), completed: Number(row.completed),
    returns: Number(row.returns), delivered: Number(row.delivered), refused: Number(row.refused),
    visits: Number(row.visits), received: Number(row.received), netSales: byDay.get(String(row.day))?.net ?? 0,
    visitSales: byDay.get(String(row.day))?.visit ?? 0, followUps: Number(row.follow_ups),
  })) satisfies Daily[];
}

export async function settlementsFor(organizationId: number, id: number, roles: Role[], period: StaffPeriod) {
  const db = getDb();
  const ledgers = [
    { kind: "sales", label: "پورسانت فروش", enabled: roles.includes("phone_sales"), read: statementFor },
    { kind: "driver", label: "پورسانت تحویل", enabled: roles.some(isVanRole), read: driverStatementFor },
    { kind: "manager", label: "پورسانت مدیریت گروه", enabled: roles.includes("group_manager"), read: managerStatementFor },
  ] as const;
  return Promise.all(ledgers.filter((entry) => entry.enabled).map(async ({ kind, label, read }) => {
    const before = new Date(Date.parse(period.from) - 86_400_000).toISOString().slice(0, 10);
    const [data, payments, prior] = await Promise.all([
      read(db, id, period),
      commissionPaymentsFor(db, kind, organizationId, id, period),
      read(db, id, { from: "0001-01-01", to: before }),
    ]);
    const opening = prior.accrued_toman - prior.deduction_toman - prior.paid_toman;
    const closing = opening + data.accrued_toman - data.deduction_toman - data.paid_toman;
    return { label, data, payments, opening, closing };
  }));
}

export async function staffCashHandovers(organizationId: number, userId: number, period: StaffPeriod) {
  return getDb().prepare(
    `SELECT id, counted_toman, expected_toman, through_at, reason FROM cash_handovers
      WHERE organization_id = ? AND holder_id = ? AND through_at >= ? AND through_at < ?
      ORDER BY through_at DESC, id DESC`,
  ).all(organizationId, userId, period.from, period.until);
}

export async function staffOrdersForDay(organizationId: number, userId: number, day: string) {
  return getDb().prepare(
    `SELECT id, order_no FROM orders
      WHERE organization_id = ? AND created_by = ? AND order_date >= ? AND order_date < ?
      ORDER BY id DESC LIMIT 100`,
  ).all(organizationId, userId, day, new Date(Date.parse(day) + 86_400_000).toISOString().slice(0, 10));
}

export const STAFF_ACTIVITY_KINDS = ["order", "delivery", "visit", "follow-up", "receipt"] as const;
export type StaffActivityKind = typeof STAFF_ACTIVITY_KINDS[number];

export async function staffActivityTimeline(organizationId: number, userId: number, period: StaffPeriod, kind?: StaffActivityKind, metric?: Exclude<keyof Daily, "day">) {
  return getDb().prepare(
    `WITH timeline AS (
       SELECT 'order' AS kind, id, created_at AS at, order_no AS reference, NULL::bigint AS order_id,
              NULL::bigint AS amount, status, order_type, channel
         FROM orders WHERE organization_id = ? AND created_by = ? AND order_date >= ? AND order_date < ?
       UNION ALL
       SELECT 'delivery', s.id, COALESCE(s.delivered_at, r.run_date), s.status, s.order_id, NULL::bigint, s.status, NULL, NULL
         FROM delivery_stops s JOIN delivery_runs r ON r.id = s.run_id
         WHERE r.organization_id = ? AND COALESCE(s.delivered_by, r.driver_user_id) = ?
           AND r.run_date >= ? AND r.run_date < ? AND s.status IN ('delivered', 'refused')
       UNION ALL
       SELECT 'visit', v.id, v.created_at, l.name, NULL::bigint, NULL::bigint, NULL, NULL, NULL
         FROM lead_visit_activities v LEFT JOIN saved_locations l ON l.id = v.location_id AND l.organization_id = v.organization_id
         WHERE v.organization_id = ? AND v.user_id = ? AND v.created_at >= ? AND v.created_at < ?
       UNION ALL
       SELECT 'receipt', id, received_at, receipt_photo_stem, customer_id, amount_toman, NULL, NULL, NULL
         FROM payments WHERE organization_id = ? AND received_by = ? AND received_at >= ? AND received_at < ?
           AND voided_at IS NULL AND method NOT IN ('CREDIT_NOTE','LEFTOVER')
       UNION ALL
       SELECT 'follow-up', id, occurred_at, NULL, customer_id, NULL::bigint, NULL, NULL, NULL
         FROM activities WHERE organization_id = ? AND user_id = ? AND completed_task_id IS NOT NULL
           AND occurred_at >= ? AND occurred_at < ?
     )
     SELECT * FROM timeline
     WHERE (?::text IS NULL OR kind = ?)
       AND CASE ?::text
         WHEN 'orders' THEN kind = 'order' AND order_type = 'SALE' AND status <> 'CANCELLED'
         WHEN 'completed' THEN kind = 'order' AND order_type = 'SALE' AND status IN ('DELIVERED','CLOSED')
         WHEN 'returns' THEN kind = 'order' AND (status = 'RETURNED' OR (order_type = 'RETURN' AND status <> 'CANCELLED'))
         WHEN 'netSales' THEN kind = 'order' AND
           ((order_type = 'SALE' AND status IN ('DELIVERED','PARTIALLY_DELIVERED','CLOSED')) OR
            (order_type = 'RETURN' AND status <> 'CANCELLED'))
         WHEN 'visitSales' THEN kind = 'order' AND channel = 'visit' AND
           ((order_type = 'SALE' AND status IN ('DELIVERED','PARTIALLY_DELIVERED','CLOSED')) OR
            (order_type = 'RETURN' AND status <> 'CANCELLED'))
         WHEN 'delivered' THEN kind = 'delivery' AND status = 'delivered'
         WHEN 'refused' THEN kind = 'delivery' AND status = 'refused'
         ELSE TRUE
       END
     ORDER BY at DESC, id DESC LIMIT 101`
  ).all(
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until,
    organizationId, userId, period.from, period.until, kind ?? null, kind ?? null, metric ?? null,
  ) as Promise<{ kind: StaffActivityKind; id: number; at: string; reference: string | null; order_id: number | null; amount: number | null }[]>;
}
