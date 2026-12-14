import { isOwner } from "@/lib/roles";
import { getDb } from "@/lib/db";
import { boundedText } from "@/lib/inputChecks";
import { allowsHistoricalEntry, validHistoricalDay } from "@/lib/historicalEntry";
import { crmFilter, orderFilter, type Session } from "@/lib/session";
import { getBusiness } from "./businesses";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import { recordHistoricalNote } from "./historicalNote";
import { CrmError } from "./write";

export interface HistoryReviewItem {
  id: number; kind: "date" | "order" | "note"; source: string; detail: string;
  customer_id: number | null; customer_name: string | null; activity_id: number | null; observed_at: string | null;
}

const observedNote = "a.client_uuid LIKE 'historical-note:%' AND a.answers_json::jsonb ->> 'dateBasis' = 'observed'";

export async function historyReview(session: Session): Promise<HistoryReviewItem[]> {
  const scope = crmFilter(session, "c");
  const org = session.organizationId;
  // Unassigned evidence has no group and belongs to the company's owner queue.
  const unassigned = isOwner(session.role);
  return await getDb().prepare(`
    SELECT id, kind, source, detail, customer_id, customer_name, activity_id, observed_at FROM (
      SELECT r.id, r.kind, r.source, r.detail, r.customer_id, c.business_name AS customer_name,
             r.activity_id, NULL::text AS observed_at, r.created_at
      FROM crm_history_review r LEFT JOIN customers c ON c.id = r.customer_id AND c.organization_id = r.organization_id
      WHERE r.organization_id = ? AND r.resolved_at IS NULL
        AND ((c.id IS NOT NULL AND c.merged_into_id IS NULL${scope.sql}) OR (r.customer_id IS NULL AND ?))
      UNION ALL
      SELECT -a.id, 'date', a.answers_json::jsonb ->> 'source', a.note, a.customer_id, c.business_name,
             a.id, a.occurred_at, a.created_at
      FROM activities a JOIN customers c ON c.id = a.customer_id AND c.organization_id = a.organization_id
      WHERE a.organization_id = ? AND c.merged_into_id IS NULL AND ${observedNote}${scope.sql}
        AND NOT EXISTS (SELECT 1 FROM crm_history_review r WHERE r.organization_id = a.organization_id AND r.activity_id = a.id)
    ) queue ORDER BY created_at, id LIMIT 50`
  ).all(org, ...scope.params, unassigned, org, ...scope.params) as unknown as HistoryReviewItem[];
}

export async function queueHistoryReview(session: Session, raw: Record<string, unknown>) {
  const { kind } = raw;
  const source = boundedText(raw.source, 500);
  const detail = boundedText(raw.detail, 2000);
  if ((kind !== "note" && kind !== "order") || !source || !detail) throw new CrmError(400, "نوع، منبع و متن مدرک لازم است");
  const customerId = raw.customerId;
  if (customerId != null && (!Number.isSafeInteger(customerId) || !await getBusiness(session, Number(customerId)))) {
    throw new CrmError(404, "مشتری پیدا نشد");
  }
  if (customerId == null && !isOwner(session.role)) {
    throw new CrmError(403, "مدرک بدون مشتری را مالک شرکت ثبت می‌کند");
  }
  await getDb().prepare(`INSERT INTO crm_history_review (organization_id, kind, source, detail, customer_id, submitted_by, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(session.organizationId, kind, source, detail, customerId == null ? null : Number(customerId), session.user.id, new Date().toISOString());
}

export async function resolveHistoryReview(session: Session, id: number, raw: Record<string, unknown>) {
  const db = getDb();
  const org = session.organizationId;
  const at = new Date().toISOString();
  await db.tx(async () => {
    if (id < 0) {
      const scope = crmFilter(session, "c");
      const date = raw.date;
      if (raw.keepUnknown !== true && !validHistoricalDay(date)) throw new CrmError(400, "تاریخ رویداد را وارد کنید");
      if (raw.keepUnknown !== true && !allowsHistoricalEntry(await historicalEntryPolicy(org, db, true), session.role, date as string)) {
        throw new CrmError(403, "ثبت تاریخی در این تاریخ مجاز نیست");
      }
      const result = await db.prepare(`INSERT INTO crm_history_review
        (organization_id, kind, source, detail, customer_id, activity_id, corrected_day, submitted_by, created_at, resolved_by, resolved_at)
        SELECT ?, 'date', a.answers_json::jsonb ->> 'source', a.note, a.customer_id, a.id, ?, ?, ?, ?, ?
        FROM activities a JOIN customers c ON c.id = a.customer_id AND c.organization_id = a.organization_id
        WHERE a.id = ? AND a.organization_id = ? AND c.merged_into_id IS NULL AND ${observedNote}${scope.sql}
        ON CONFLICT DO NOTHING`).run(org, raw.keepUnknown === true ? null : date as string, session.user.id, at, session.user.id, at, -id, org, ...scope.params);
      if (!result.changes) throw new CrmError(409, "این یادداشت قبلاً بررسی شده یا در دسترس نیست");
      return;
    }
    const row = await db.prepare(`SELECT kind, source, detail, customer_id FROM crm_history_review
      WHERE organization_id = ? AND id = ? AND resolved_at IS NULL FOR UPDATE`).get(org, id) as Omit<HistoryReviewItem, "id"> | undefined;
    if (!row || (row.customer_id !== null ? !await getBusiness(session, row.customer_id) : !isOwner(session.role))) {
      throw new CrmError(404, "مورد پیدا نشد");
    }
    const target = Number(raw.customerId);
    const customer = Number.isSafeInteger(target) && target > 0 ? await getBusiness(session, target) : null;
    if (!customer || customer.organization_id !== org) throw new CrmError(404, "مشتری پیدا نشد");
    let matchedOrderId: number | null = null;
    if (row.kind === "order") {
      const number = boundedText(raw.orderNo, 100);
      const scope = orderFilter(session, "o");
      const order = number && await db.prepare(`SELECT o.id FROM orders o WHERE o.organization_id = ? AND o.customer_id = ?
        AND o.order_no = ?${scope.sql}`).get(org, target, number, ...scope.params) as { id: number } | undefined;
      if (!order) throw new CrmError(422, "سفارشی با این شماره برای مشتری انتخاب‌شده پیدا نشد");
      matchedOrderId = order.id;
    } else {
      await recordHistoricalNote(session, target, {
        note: row.detail, source: row.source, date: raw.date, dateBasis: raw.observed === true ? "observed" : "occurred",
        requestId: raw.requestId,
      });
    }
    await db.prepare(`UPDATE crm_history_review SET customer_id=?, order_id=?, resolved_by=?, resolved_at=?
      WHERE organization_id=? AND id=?`).run(target, matchedOrderId, session.user.id, at, org, id);
  });
}
