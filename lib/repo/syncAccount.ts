import { accountScope } from "@/lib/offline/accountScope";
import type { Session } from "@/lib/session";
import { launchSetup } from "@/lib/repo/launchSetup";

export async function syncAccount(session:Session) {
  const setup = await launchSetup(session.organizationId);
  const period = setup?.activatedAt ? setup.id : null;
  return { key: `${accountScope(session)}:${period ?? "legacy"}`, requiresScope: period !== null };
}
