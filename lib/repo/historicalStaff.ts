import { getDb } from "@/lib/db";
import type { Session } from "@/lib/session";
import type { HistoricalStaffKind } from "@/lib/historicalStaff";
import { allowsHistoricalEntry } from "@/lib/historicalEntry";
import { historicalEntryPolicy, withHistoricalEntry } from "./historicalEntry";

export async function historicalStaffFor(session: Session, userId: number) {
  return await getDb().prepare(`SELECT id,kind,effective_from,effective_through,detail,source FROM historical_staff_assignments
    WHERE organization_id=? AND user_id=? ORDER BY effective_from DESC,id DESC`).all(session.organizationId, userId) as {
      id: number; kind: HistoricalStaffKind; effective_from: string; effective_through: string | null; detail: string; source: string;
    }[];
}

export async function recordHistoricalStaff(session: Session, userId: number, input: {
  kind: HistoricalStaffKind; from: string; through: string | null; detail: string; source: string;
}) {
  const org = session.organizationId;
  return withHistoricalEntry(session, input.from, async () => {
    const db = getDb();
    if (input.through && !allowsHistoricalEntry(await historicalEntryPolicy(org, db), session.role, input.through)) return null;
    if (!await db.prepare("SELECT id FROM users WHERE organization_id=? AND id=?").get(org, userId)) return { missing: true };
    const row = await db.prepare(`INSERT INTO historical_staff_assignments
      (organization_id,user_id,kind,effective_from,effective_through,detail,source,created_by,created_at)
      VALUES (?,?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING id`)
      .get(org,userId,input.kind,input.from,input.through,input.detail,input.source,session.user.id,new Date().toISOString()) as { id: number } | undefined;
    return row ?? { duplicate: true };
  });
}
