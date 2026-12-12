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
