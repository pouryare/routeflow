import { getDb } from "@/lib/db";
import { allowsHistoricalEntry, validHistoricalDay } from "@/lib/historicalEntry";
import { historicalEntryPolicy } from "@/lib/repo/historicalEntry";
import type { Session } from "@/lib/session";
import { HISTORICAL_CUSTOMER_ACTIVITY } from "@/lib/historicalEntry";
import { CrmError, writableBusiness } from "./write";

export async function recordHistoricalNote(session: Session, customerId: number, raw: unknown, integrationKeyId?: string) {
  const input = raw as Record<string, unknown> | null;
  const date = input?.date;
  const note = typeof input?.note === "string" ? input.note.trim() : "";
  const source = typeof input?.source === "string" ? input.source.trim() : "";
  const requestId = input?.requestId;
  if (!validHistoricalDay(date) || !note || note.length > 2000 || !source || source.length > 500 ||
    typeof requestId !== "string" || !/^[0-9a-f-]{36}$/.test(requestId) ||
    (input?.dateBasis !== "observed" && input?.dateBasis !== "occurred")) {
    throw new CrmError(400, "تاریخ، متن و منبع یادداشت را وارد کنید");
  }
  const dateBasis = input.dateBasis;
  const kind = input.kind ?? "note";
  if (typeof kind !== "string" || !Object.hasOwn(HISTORICAL_CUSTOMER_ACTIVITY, kind)) {
    throw new CrmError(400, "نوع فعالیت تاریخی نامعتبر است");
  }
  const label = HISTORICAL_CUSTOMER_ACTIVITY[kind as keyof typeof HISTORICAL_CUSTOMER_ACTIVITY];
  const db = getDb();
  return db.tx(async () => {
    const business = await writableBusiness(session, customerId);
    const org = business.organization_id;
    const policy = await historicalEntryPolicy(org, db, true);
    if (!allowsHistoricalEntry(policy, session.role, date)) throw new CrmError(403, "ثبت تاریخی در این تاریخ مجاز نیست");
    const displayNote = `${label} · ${note}\n${dateBasis === "observed" ? "تاریخ مشاهده" : "تاریخ رویداد"} · منبع: ${source}`;
    const recordedAt = new Date().toISOString();
    const uuid = `historical-note:${requestId}`;
    const occurredAt = `${date}T00:00:00.000Z`;
    const result = await db.prepare(`INSERT INTO activities
      (organization_id,customer_id,user_id,type,note,answers_json,client_uuid,occurred_at,created_at)
      VALUES (?,?,?,'note',?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`)
      .get(org, customerId, session.user.id, displayNote, JSON.stringify({ historical: true, source, dateBasis, kind, integrationKeyId }), uuid, occurredAt, recordedAt) as { id: number } | undefined;
    if (result) return result.id;
    const prior = await db.prepare(`SELECT id FROM activities WHERE organization_id=? AND customer_id=?
      AND user_id=? AND client_uuid=? AND occurred_at=? AND note=? AND type='note'`)
      .get(org, customerId, session.user.id, uuid, occurredAt, displayNote) as { id: number } | undefined;
    if (!prior) throw new CrmError(409, "شناسهٔ درخواست تکراری است");
    return prior.id;
  });
}
