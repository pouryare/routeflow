import type { Session } from "@/lib/session";

export function accountScope(session: Pick<Session, "organizationId" | "user" | "actorId">) {
  return [session.organizationId, session.user.id, session.actorId ?? 0].join(":");
}
