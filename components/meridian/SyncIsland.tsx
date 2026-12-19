import { syncAccount } from "@/lib/repo/syncAccount";
import DraftScope from "@/components/meridian/DraftScope";
import { cookies } from "next/headers";
import { COOKIE_NAME } from "@/lib/auth";
import { getSessionFromCookies } from "@/lib/session";
import { hasSyncClient } from "@/lib/roles";
import SyncStatus from "@/components/SyncStatus";

/** Reads the effective account inside the shell's Suspense boundary. Only
 * offline-enabled roles start the sync client. All accounts can recover drafts. */
export default async function SyncIsland() {
  const jar = await cookies();
  const session = await getSessionFromCookies(jar.get(COOKIE_NAME)?.value);
  if (!session) return null;
  const scope = (await syncAccount(session)).key;
  return <>
    <DraftScope scope={scope} />
    {hasSyncClient(session.role) && <SyncStatus scope={scope} />}
  </>;
}