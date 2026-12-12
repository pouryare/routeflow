import type { Db } from "@/lib/database/client";
import { LedgerError, periodKeyOf } from "./ledgerCore";
import { getDb } from "@/lib/db";
import type { Session } from "@/lib/session";
import { allowsHistoricalEntry, DEFAULT_HISTORICAL_ENTRY_POLICY, parseHistoricalEntryPolicy, type HistoricalEntryPolicy } from "@/lib/historicalEntry";

export async function historicalEntryPolicy(organizationId: number, db = getDb(), lock = false) {
  const row = await db.prepare(`SELECT historical_entry_policy FROM organizations WHERE id = ?${lock ? " FOR SHARE" : ""}`)
    .get(organizationId) as { historical_entry_policy: unknown } | undefined;
  return parseHistoricalEntryPolicy(row?.historical_entry_policy) ?? DEFAULT_HISTORICAL_ENTRY_POLICY;
}

export async function saveHistoricalEntryPolicy(organizationId: number, policy: HistoricalEntryPolicy) {
  await getDb().prepare("UPDATE organizations SET historical_entry_policy = ?::jsonb WHERE id = ?")
    .run(JSON.stringify(policy), organizationId);
}


// The shared lock serializes historical writes with policy changes until the write commits.
export async function withHistoricalEntry<T>(session: Session, date: string, write: () => Promise<T>): Promise<T | null> {
  const db = getDb();
  return db.tx(async () => {
    const policy = await historicalEntryPolicy(session.organizationId, db, true);
    return allowsHistoricalEntry(policy, session.role, date) ? await write() : null;
  });
}

/** A preview may inspect a reopened day without creating a fiscal period. */
export async function checkHistoricalPeriod(db: Db, org: number, date: string) {
  const key = periodKeyOf(date);
  if (await db.prepare(`SELECT 1 FROM fiscal_periods p WHERE p.organization_id=? AND p.period_key=? AND p.status='closed'
      AND NOT EXISTS (SELECT 1 FROM period_openings o WHERE o.organization_id=p.organization_id
        AND o.period_key=p.period_key AND o.from_date<=? AND o.to_date>=? AND o.expires_at>?)`)
    .get(org,key,date,date,new Date().toISOString())) throw new LedgerError("دورهٔ مالی بسته است");
}
