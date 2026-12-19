import { getDb } from "@/lib/db";
import { accountScope } from "@/lib/offline/accountScope";
import type { Session } from "@/lib/session";
import { launchSetup } from "@/lib/repo/launchSetup";

export async function syncAccount(session:Session) {
  const setup = await launchSetup(session.organizationId);
  const period = setup?.activatedAt ? setup.id : null;
  return { key: `${accountScope(session)}:${period ?? "legacy"}`, requiresScope: period !== null };
}


/** Keep a scoped write in the same operating period from validation through commit. */
export async function withSyncPeriod<T>(session: Session, run: (scope: Awaited<ReturnType<typeof syncAccount>>) => Promise<T>) {
  const db = getDb();
  return await db.tx(async () => {
    await db.prepare("SELECT pg_advisory_xact_lock_shared(hashtextextended(?::text, 0))").get(`launch:${session.organizationId}`);
    return await run(await syncAccount(session));
  });
}
