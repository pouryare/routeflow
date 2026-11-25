import { getDb } from "@/lib/db";
import type { Session } from "@/lib/session";
import type { UserRow } from "@/lib/db";
import { todayFor } from "@/lib/repo/briefing";
import { weekVsLast } from "@/lib/repo/weekCompare";
import { changePercent } from "@/lib/weekCompare";
import { DIGEST_FROM, DIGEST_TITLE, digestBody } from "@/lib/morningDigest";
import { jalaliYmd, tehranTodayIso } from "@/lib/jalali";
import { faNum } from "@/lib/format";
import { OWNER_ROLES } from "@/lib/roles";

const TEHRAN = "Asia/Tehran";
const TYPE = "owner.digest";

/** The owner's own session, as the briefing would see it when they sign in. */
function ownerSession(user: UserRow): Session {
  return { user, role: "owner", roles: ["owner"], groupId: null, organizationId: user.organization_id as number, hasRole: (r) => r === "owner" };
}

async function weekLine(session: Session, asOf: Date): Promise<string | null> {
  const w = await weekVsLast(session, tehranTodayIso(asOf));
  if (!w) return null;
  const pct = changePercent(w.now.orders, w.before.orders);
  const change = pct === null ? "" : ` (${pct >= 0 ? "+" : "−"}${faNum(Math.abs(pct))}٪ نسبت به همین روزهای هفتهٔ قبل)`;
  return `این هفته تا امروز: ${faNum(w.now.orders)} سفارش تأییدشده${change}`;
}

/** F16: queue today's digest for each active owner of the organisation, once per Tehran day
 *  and not before DIGEST_FROM. The sweep's flush then delivers it on the owner's loud channels,
 *  under their own quiet hours and their on/off choice for this type in notification settings.
 *  Returns how many were queued. */
export async function queueMorningDigests(organizationId: number, asOfIso: string = new Date().toISOString()): Promise<number> {
  const asOf = new Date(asOfIso);
  const hhmm = asOf.toLocaleTimeString("en-GB", { hour12: false, timeZone: TEHRAN }).slice(0, 5);
  if (hhmm < DIGEST_FROM) return 0;
  const db = getDb();
  const groupKey = `${TYPE}:${jalaliYmd(asOfIso)}`;
  const owners = await db
    .prepare(
      `SELECT * FROM users WHERE organization_id = ? AND active = 1 AND role IN (${OWNER_ROLES.map(() => "?").join(", ")})
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.user_id = users.id AND n.group_key = ?)`
    )
    .all(organizationId, ...OWNER_ROLES, groupKey) as unknown as UserRow[];
  let queued = 0;
  for (const user of owners) {
    const session = ownerSession({ ...user, organization_id: organizationId });
    const body = digestBody((await todayFor(session)).panels, await weekLine(session, asOf));
    queued += await db.tx(async () => {
      await db.prepare("SELECT pg_advisory_xact_lock(hashtext(?), hashtext(?))").get(`morning-digest:${user.id}`, groupKey);
      const result = await db.prepare(
        `INSERT INTO notifications (organization_id, user_id, type_code, title_fa, body_fa, group_key, priority, created_at)
         SELECT ?, ?, ?, ?, ?, ?, 'NORMAL', ?
         WHERE NOT EXISTS (SELECT 1 FROM notifications WHERE organization_id = ? AND user_id = ? AND group_key = ?)`
      ).run(organizationId, user.id, TYPE, DIGEST_TITLE, body, groupKey, asOfIso, organizationId, user.id, groupKey);
      return Number(result.changes);
    });
  }
  return queued;
}
