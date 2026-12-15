import { idleRulesFor, touchActive } from "@/lib/repo/idleSignout";
import { idleExpired } from "@/lib/idleSignout";
import { cache } from "react";
import { NextRequest, NextResponse } from "next/server";
import { COOKIE_NAME, MAX_AGE_SECONDS, parseSessionToken } from "./auth";
import { getDb, type Role, type UserRow } from "./db";
import { isVanRole } from "./roles";
import { allowsMultipleGroups, hasAllGroups } from "./userGroups";
import { scopeForCompany, setRequestActorResolver, setRequestScopeResolver, withDbScope, type DbScope } from "./database/scope";

export interface Session {
  user: UserRow;
  /** TIER 1 — the ACTIVE role: which world is this person looking at? Their shell, their
   *  nav, their home page. It is a claim in the cookie, so `proxy.ts` can read it without
   *  touching the database. It falls back to the primary whenever the claim names a role
   *  the person no longer holds. */
  role: Role;
  /** TIER 2 — the FULL set: what may this person be handed? A delivery driver whose active
   *  role is `field_rep` still has to be assignable a delivery run, so anything deciding
   *  "can this person be given this work" asks THIS, never `.role`. */
  roles: Role[];
  /** Primary group for features that store a single group on new records. */
  groupId: number | null;
  /** Tenant-validated assignments for managers with multiple groups. */
  managedGroupIds?: number[];
  /** The tenant. Every business read is narrowed to this, except for a platform_owner. */
  organizationId: number;
  /** The owner acting as this user (Login-As), or undefined for an ordinary session. */
  actorId?: number;
  /** A platform_owner's acting company: a positive id means "behave as the owner of that company"
   *  (`organizationId` is then that company's, too); null means all companies. Always null for
   *  every other role (absent is the same as null). */
  actingOrg?: number | null;
  /** Whether this person HOLDS a role, whatever their active one. Reads the same array as
   *  `.roles`, so the two tiers can never disagree about what someone is. */
  hasRole(role: Role): boolean;
}

export type Guard = { ok: true; session: Session } | { ok: false; response: NextResponse };

/** The authoritative "who is this" for API routes.
 *
 *  Deliberately re-reads the user row rather than trusting the role and group baked into
 *  the token. A token lives 30 days; without this lookup, demoting a manager or
 *  deactivating a driver would not take effect until it expired. token_version is the
 *  revocation lever -- bumping that column invalidates every token already issued to the
 *  user, which is what makes a password reset or a deactivation immediate.
 *
 *  SQLite is local and this is a primary-key lookup, so the cost is microseconds. That is
 *  also why this cannot live in proxy.ts: middleware has no safe route to the database.
 */
// Only a server-created request dispatched by the versioned API can carry this binding.
const workflowSessions = new WeakMap<NextRequest, Session>();

export function bindWorkflowSession(request: NextRequest, session: Session) {
  workflowSessions.set(request, session);
}

export function isWorkflowSession(request: NextRequest, session: Session): boolean {
  return workflowSessions.get(request) === session;
}

export async function getSession(req: NextRequest): Promise<Session | null> {
  return workflowSessions.get(req) ?? await getSessionFromCookies(req.cookies.get(COOKIE_NAME)?.value);
}

/** The same resolution, entered from a raw cookie value rather than a NextRequest.
 *
 *  Server components have no NextRequest -- they reach the cookie through next/headers --
 *  so both entry points delegate here. One implementation means a page and its API route
 *  can never disagree about who the caller is. */
export async function getSessionFromCookies(token: string | undefined | null): Promise<Session | null> {
  return await resolveOnce(token ?? null);
}

/* Finding out who is asking comes before there is a company to scope to, and a platform
   owner's Login-As actor lives in another company, so these lookups read as "system".
   React's cache() shares one answer per cookie for the length of one server render: a page whose
   header, menu and body each ask "who is this" used to read the user and their roles once for each
   of them (about 17 times a page, notes/db-index-audit-2026-11-09.md). Outside a render, for
   example in a route handler, it does not cache, so each request still reads the database once. */
const resolveOnce = cache(async (token: string | null): Promise<Session | null> =>
  await withDbScope("system", () => resolveSession(token))
);

async function resolveSession(token: string | undefined | null): Promise<Session | null> {
  const claims = parseSessionToken(token);
  if (!claims) return null;

  /* The user row and their role set in one round trip (they were two, on every request). */
  const row = await getDb()
    .prepare("SELECT u.*, ARRAY(SELECT r.role FROM active_user_roles r WHERE r.user_id = u.id ORDER BY r.role) AS held_roles FROM users u WHERE u.id = ?")
    .get(claims.uid) as (UserRow & { held_roles: string[] }) | undefined;
  if (!row) return null;
  const { held_roles: heldRoles, ...user } = row;
  if (!user.active) return null;
  if (user.token_version !== claims.tv) return null;

  /* E17: idle sign-out. The later of the last recorded use and the start of this sign-in (the token's expiry minus
     its life) counts, so signing in again always starts fresh. An owner acting as someone (Login-As) is the actor's
     own session and is not timed here. */
  if (claims.act === undefined && user.organization_id !== null) {
    const rules = await idleRulesFor(user.organization_id);
    const signedInMs = (claims.exp - MAX_AGE_SECONDS) * 1000;
    const lastMs = Math.max(signedInMs, user.last_active_at ? Date.parse(user.last_active_at) : 0);
    if (idleExpired(rules, claims.role as Role, lastMs, Date.now())) return null;
    await touchActive(user.id);
  }

  /* An impersonation is only as valid as the actor behind it. A deactivated or demoted
     actor ends it on the very next request, not when the cookie expires.
     A platform_owner may act ACROSS tenants -- that is the vendor diagnosing a customer --
     so the organisation comparison applies to an `owner` only. Left unconditional it would
     kill every cross-tenant switch on the request after it started, with no error. */
  let actorId: number | undefined;
  if (claims.act !== undefined) {
    const actor = await getDb()
      .prepare("SELECT id, role, organization_id, active FROM users WHERE id = ?")
      .get(claims.act) as { id: number; role: string; organization_id: number; active: number } | undefined;
    if (!actor || !actor.active) return null;
    if (actor.role !== "owner" && actor.role !== "platform_owner") return null;
    if (actor.role !== "platform_owner" && actor.organization_id !== user.organization_id) return null;
    actorId = actor.id;
  }

  /* TIER 2 first, because TIER 1 is decided by it. The set is read from the database on
     every request for the same reason the user row is: a role removed by an admin must take
     effect now, not when a 30-day cookie expires. */
  const held = heldRoles as Role[];

  /* An account with NO set rows answers from its primary, and the set is REPLACED rather
     than merely consulted. Returning `[]` alongside a populated `.role` would be a person
     whose shell says phone_sales and whose capabilities say nothing — the two tiers
     disagreeing about the same human, which is the one thing this design exists to
     prevent. A single-role account therefore always has a one-element set. */
  const roles: Role[] = held.length === 0 ? [user.role as Role] : held;

  /* TIER 1 -- the claim, but only if they still hold it. A stale cookie naming a removed
     role falls back to the primary, which is also the answer for an empty set. */
  const role: Role = roles.includes(claims.role as Role) ? (claims.role as Role) : (user.role as Role);

  /* Acting company. Honoured only for a platform_owner whose active role is platform_owner, outside
     Login-As (an impersonated session is exactly the target's, nothing more), and only while the
     company exists and is active. Anything else falls back to "all companies". */
  let actingOrg: number | null = null;
  if (role === "platform_owner" && actorId === undefined && Number.isInteger(claims.ao) && (claims.ao as number) > 0) {
    const org = await getDb().prepare("SELECT id FROM organizations WHERE id = ? AND active = 1").get(claims.ao as number) as { id: number } | undefined;
    if (org) actingOrg = org.id;
  }

  return scopedUserSession(user, role, roles, actorId, actingOrg);
}

/** Build tenant and group scope from a user and a role already verified by the caller. */
export async function scopedUserSession(
  user: UserRow, role: Role, roles: Role[], actorId?: number, actingOrg: number | null = null,
): Promise<Session> {
  const managedGroupIds = role === "rep_manager" ? await ownerGroupIds(user.organization_id)
    : allowsMultipleGroups(role) && user.additional_group_ids?.length
      ? (await ownerGroupIds(user.organization_id)).filter((id) => id === user.group_id || user.additional_group_ids?.some((groupId) => Number(groupId) === id))
      : undefined;

  return {
    user,
    role,
    roles,
    groupId: hasAllGroups(role) ? null : user.group_id,
    managedGroupIds,
    organizationId: actingOrg ?? user.organization_id,
    actorId,
    actingOrg,
    hasRole: (r: Role) => roles.includes(r),
  };
}

/* Row-level security (lib/database/scope.ts): inside a request, every statement runs for the
   signed-in company, read from the same cookie getSession reads. No session means no company,
   and no company's rows. Remembered for a few seconds per cookie, since it is asked before
   every statement; a deactivation therefore reaches the database's scope within that time, and
   the session checks above see it at once. */
const SCOPE_TTL_MS = 5_000;
const scopeCache = new Map<string, { scope: DbScope; until: number }>();
setRequestScopeResolver(COOKIE_NAME, async (token) => {
  if (!token) return "";
  const now = Date.now();
  const hit = scopeCache.get(token);
  if (hit && hit.until > now) return hit.scope;
  const session = await getSessionFromCookies(token);
  const scope: DbScope = session ? scopeForCompany(orgScopeId(session)) : "";
  if (scopeCache.size > 1000) scopeCache.clear();
  scopeCache.set(token, { scope, until: now + SCOPE_TTL_MS });
  return scope;
});

/* The audit record's actor: read straight from the signed cookie, no lookup. `act` is the owner who is
   really driving under Login-As (lib/auth.ts), `uid` is whose account it is. */
setRequestActorResolver((token) => {
  const claims = parseSessionToken(token);
  if (!claims) return "";
  return claims.act ? `${claims.uid}:${claims.act}` : String(claims.uid);
});

export async function requireRole(req: NextRequest, roles: Role[]): Promise<Guard> {
  const session = await getSession(req);
  if (!session) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "احراز هویت نشده" }, { status: 401 }),
    };
  }
  if (!roles.includes(session.role)) {
    return {
      ok: false,
      response: NextResponse.json({ ok: false, error: "دسترسی لازم را ندارید" }, { status: 403 }),
    };
  }
  const refusal = writeNeedsCompany(req, session);
  if (refusal) return { ok: false, response: refusal };
  return { ok: true, session };
}

/** Routes the founder may write to without having picked a company: choosing the company itself, their own
 *  sign-in security, their own device and preferences. Everything else is company data. */
const COMPANY_FREE_WRITES = [
  "/api/admin/acting-org",
  "/api/me/second-factor",
  "/api/me/step-up",
  "/api/admin/impersonate",
  "/api/admin/companies", "/api/admin/main-address", "/api/admin/server-ip", "/api/admin/arvan-purge", // creating and editing companies is the founder's own job, above any one company
  "/api/admin/archive", // the archive months are the whole server's, not one company's
  "/api/admin/map", // the basemap archive is platform infrastructure, like the archive months
  "/api/notifications",
  "/api/push",
  "/api/prefs",
  "/api/me",
  "/api/logout",
];

/** With «همهٔ سازمان‌ها» selected, a platform_owner sees everything but owns nothing: a record created or
 *  changed then would be filed under the founder's home company without anyone choosing that. Refused with
 *  the way out, instead. Reads are unaffected, and so is a Login-As session (it is exactly the person
 *  it impersonates). */
function writeNeedsCompany(req: NextRequest, session: Session): NextResponse | null {
  if (session.role !== "platform_owner" || (session.actingOrg ?? null) !== null || session.actorId !== undefined) return null;
  if (req.method === "GET" || req.method === "HEAD" || req.method === "OPTIONS") return null;
  const path = new URL(req.url).pathname;
  if (COMPANY_FREE_WRITES.some((p) => path === p || path.startsWith(`${p}/`))) return null;
  return NextResponse.json(
    { ok: false, error: "برای ثبت یا تغییر، اول یک سازمان را انتخاب کنید (صفحهٔ تغییر کاربر ← سازمان فعال)" },
    { status: 409 },
  );
}

/** A platform_owner acting in one company is that company's OWNER for every scope decision below
 *  (its groups, its orders, its customers, its users), and `session.organizationId` is already the
 *  company's. With no acting company the role is unchanged and "all" still means every company. The
 *  role gates elsewhere (OWNER_ROLES, MANAGE_ROLES) read `session.role` and are not affected. */
export function scopeView(session: Session): Session {
  return session.role === "platform_owner" && (session.actingOrg ?? null) !== null ? { ...session, role: "owner" } : session;
}

/* A company's groups, shared for one server render like resolveOnce above: a page asked 16 to 25
   times. Outside a render it reads every time. Callers must not change the array. */
const ownerGroupIds = cache(async (organizationId: number): Promise<number[]> =>
  ((await getDb().prepare("SELECT id FROM groups WHERE organization_id = ?").all(organizationId)) as { id: number }[]).map((r) => r.id)
);

/** "all" for a platform_owner; otherwise the groups this session may read.
 *
 *  An owner used to return "all", which was right when there was one company in the
 *  database. It is now the whole tenancy boundary: an owner gets **their organisation's**
 *  groups, so the eighteen groupFilter and twelve orderFilter call sites become
 *  tenant-safe without any of them changing -- with two exceptions, orderFilter's own
 *  owner branch and the "shared ungrouped row" helpers below, which bypass group
 *  matching entirely and so needed their own fix; see the comments on each.
 *
 *  An empty array means the caller can reach nothing -- an organisation with no groups
 *  yet, or a non-owner with none assigned. That is a real state, and it must read as
 *  "nothing", never as "everything".
 */
export async function scopeGroupIds(session: Session): Promise<number[] | "all"> {
  session = scopeView(session);
  if (session.role === "platform_owner") return "all";

  if (session.role === "owner" || session.role === "rep_manager") return await ownerGroupIds(session.organizationId);

  return assignedGroupIds(session);
}

export function assignedGroupIds(session: Session): number[] {
  return session.managedGroupIds ?? (session.groupId === null ? [] : [session.groupId]);
}

function assignedGroupFilter(session: Session, column: string): { sql: string; params: number[] } {
  const ids = assignedGroupIds(session);
  if (!ids.length) return { sql: " AND 1 = 0", params: [] };
  if (ids.length === 1) return { sql: ` AND ${column} = ?`, params: ids };
  return { sql: ` AND ${column} IN (${ids.map(() => "?").join(", ")})`, params: ids };
}

/** A SQL fragment to append to a WHERE clause, plus its parameters.
 *
 *  Returns " AND 1 = 0" rather than "" for a caller who can reach nothing, because an
 *  empty fragment would widen the query to everything -- the exact failure this helper
 *  exists to prevent.
 *
 *  For everyone but the owner, no organization_id check is needed: scopeGroupIds only
 *  ever returns group ids that already belong to this session's own organisation, so
 *  matching against group_id already guarantees the tenant boundary transitively.
 *
 *  The owner is its own case, and matching by group_id at all is the wrong shape for
 *  them. Before tenancy, owner meant no filter -- every row in the database, including
 *  ones with no group_id at all (a customer not yet territorised, a saved_location not
 *  yet assigned). Matching group_id IN (their org's groups) would silently exclude every
 *  one of those ungrouped rows, which is a real loss of visibility an owner is supposed
 *  to have over their own company, not a narrowing anyone asked for. So the owner branch
 *  filters by organisation only, admitting grouped and ungrouped rows alike -- the same
 *  breadth "all" used to give them, now bounded to their own organisation. */
/** Scope rows to the caller's organisation and groups.
 *
 *  `shared: true` is for tables that hold the same rows for every organisation -- districts
 *  is the one, since Tehran's 22 منطقه are identical for everyone and the table carries no
 *  organization_id to filter on. Without it the owner's branch appends
 *  `organization_id = ?` to a column that does not exist, and the query throws rather than
 *  merely over-scoping. A caller that forgets gets a loud failure, which is right for a
 *  scoping helper; the alternative -- guessing the table from a column name -- cannot work,
 *  because `groupFilter(session)` carries no table at all. */
export async function groupFilter(
  session: Session,
  column = "group_id",
  opts: { shared?: boolean } = {},
): Promise<{ sql: string; params: number[] }> {
  session = scopeView(session);
  const scope = await scopeGroupIds(session);
  if (scope === "all") return { sql: "", params: [] };
  // Shared reference data has no tenant boundary, so the caller sees the whole set. Only the
  // organisation guard is dropped; a group filter is still applied below, because which group
  // holds a piece of territory is a real, per-organisation question.
  const orgScoped = !opts.shared;

  if (session.role === "owner") {
    const prefix = column.includes(".") ? column.slice(0, column.indexOf(".") + 1) : "";
    return orgScoped
      ? { sql: ` AND ${prefix}organization_id = ?`, params: [session.organizationId] }
      : { sql: "", params: [] };
  }

  if (scope.length === 0) return { sql: " AND 1 = 0", params: [] };
  if (scope.length === 1) return { sql: ` AND ${column} = ?`, params: [scope[0]] };
  return { sql: ` AND ${column} IN (${scope.map(() => "?").join(", ")})`, params: [...scope] };
}

/** Like groupFilter, but also admits rows that belong to no group at all.
 *
 *  For tables where an ungrouped row means "shared by the whole company" rather than
 *  "not assigned yet". facilities is the case that forces it: the warehouse and the home
 *  origin are seeded with no group, and every group needs them to plan a route. A plain
 *  groupFilter would empty the depot list for every manager and leave the planner with
 *  nowhere to start from.
 *
 *  Unlike groupFilter, this one DOES need its own organisation guard: "no group" here
 *  means "shared within my own company", not "shared with every company in the
 *  database". Without the guard, an ungrouped row in another organisation would look
 *  identical to this organisation's own shared warehouse and leak straight through.
 *
 *  Read-only. Writes still go through canReachGroup, so a manager can see the shared
 *  warehouse but cannot rename or delete it. */
export async function groupFilterWithShared(session: Session, column = "group_id"): Promise<{ sql: string; params: number[] }> {
  session = scopeView(session);
  if (session.role === "platform_owner") return { sql: "", params: [] };

  // Reuses whatever table alias `column` carries (e.g. "f.group_id") so the organisation
  // guard lands on the same table, rather than assuming an unaliased query.
  const prefix = column.includes(".") ? column.slice(0, column.indexOf(".") + 1) : "";
  const orgColumn = `${prefix}organization_id`;

  const scope = await scopeGroupIds(session) as number[]; // platform_owner already returned above
  if (scope.length === 0) {
    return { sql: ` AND ${orgColumn} = ? AND ${column} IS NULL`, params: [session.organizationId] };
  }
  if (scope.length === 1) {
    return {
      sql: ` AND ${orgColumn} = ? AND (${column} IS NULL OR ${column} = ?)`,
      params: [session.organizationId, scope[0]],
    };
  }
  return {
    sql: ` AND ${orgColumn} = ? AND (${column} IS NULL OR ${column} IN (${scope.map(() => "?").join(", ")}))`,
    params: [session.organizationId, ...scope],
  };
}

/** Join + filter for the tables that carry no group of their own and reach one through
 *  their (entity_type, entity_id) pair -- photos, reminders, visit_plans, activity_log
 *  (spec §2.3 / Task 8, option 2).
 *
 *  Joining rather than denormalising means a district changing hands takes its reminders
 *  and photos with it, with no second copy of the truth to keep in step.
 *
 *  A facility with no group is company-wide (the seeded warehouse), so rows attached to
 *  one stay visible to every group in the same organisation -- otherwise a manager could
 *  not see the depot arrivals their own day is measured by. A *customer* or *district*
 *  with no group is a different thing entirely: not shared, just not territorised yet,
 *  and it stays hidden.
 *
 *  The organisation guard applies before any of that: customers, districts and
 *  facilities each carry their own organization_id now, and a row belonging to another
 *  organisation is never "shared" with this one no matter what its group_id says.
 */
export async function entityGroupFilter(
  session: Session,
  alias: string
): Promise<{ joins: string; sql: string; params: number[] }> {
  session = scopeView(session);
  const joins = `
     LEFT JOIN customers _ec ON ${alias}.entity_type = 'customer' AND _ec.id = ${alias}.entity_id
     LEFT JOIN districts _ed ON ${alias}.entity_type = 'district' AND _ed.id = ${alias}.entity_id
     LEFT JOIN facilities _ef ON ${alias}.entity_type = 'facility' AND _ef.id = ${alias}.entity_id
      LEFT JOIN saved_locations _el ON ${alias}.entity_type = 'lead_location' AND _el.id = ${alias}.entity_id`;


  if (session.role === "platform_owner") return { joins, sql: "", params: [] };

  // districts is shared reference data and has no organization_id -- a district belongs to
  // every organisation, so a district-typed entity is not org-filtered at all. Only the
  // tenant-owned joins contribute to the guard; naming _ed here would throw on every
  // district-typed reminder or visit plan.
  const orgGuard = `COALESCE(_ec.organization_id, _ef.organization_id, _el.organization_id) = ?`;

  if (session.role === "owner") {
    // Same reasoning as groupFilter's owner branch: before tenancy, owner saw every
    // entity regardless of group, including customers and districts nobody had
    // territorised yet. Organisation is the only boundary that applies to them here.
    return { joins, sql: ` AND ${orgGuard}`, params: [session.organizationId] };
  }

  const shared = `(${alias}.entity_type = 'facility' AND _ef.group_id IS NULL) OR (${alias}.entity_type = 'lead_location' AND _el.group_id IS NULL)`;
  const scope = await scopeGroupIds(session) as number[]; // platform_owner and owner both returned above
  if (scope.length === 0) {
    return { joins, sql: ` AND ${orgGuard} AND ${shared}`, params: [session.organizationId] };
  }
  if (scope.length === 1) {
    return {
      joins,
      sql: ` AND ${orgGuard} AND (COALESCE(_ec.group_id, _ed.group_id, _ef.group_id, _el.group_id) = ? OR ${shared})`,
      params: [session.organizationId, scope[0]],
    };
  }
  return {
    joins,
    sql: ` AND ${orgGuard} AND (COALESCE(_ec.group_id, _ed.group_id, _ef.group_id, _el.group_id) IN (${scope
      .map(() => "?")
      .join(", ")}) OR ${shared})`,
    params: [session.organizationId, ...scope],
  };
}

/** Who may see which orders.
 *
 *  groupFilter cannot express this, and that is why it exists separately. Orders have
 *  four different scoping rules rather than one, because "smaller than the group" is a
 *  real requirement here:
 *
 *    platform_owner  every order, every organisation
 *    owner           every order in their own organisation
 *    group_manager   their group's -- they aggregate the cold-call orders
 *    salesperson     only the ones they recorded, which is narrower than their group
 *    driver          only the ones on today's run
 *
 *  The owner, salesperson and driver branches each name organization_id explicitly
 *  rather than delegating to groupFilter/scopeGroupIds, so each needs its own guard --
 *  none of them narrow by group_id, which is the one thing that makes group-based
 *  filtering transitively tenant-safe. Owner reads by organisation directly rather than
 *  "every group in scopeGroupIds", because an order can in principle carry a null
 *  group_id while still very much belonging to one organisation. Salesperson and driver
 *  get the organisation guard as defence in depth: their own identity already narrows
 *  the result to what they created or were assigned, but that narrowing depends on every
 *  write path stamping organization_id correctly, which is not yet guaranteed everywhere
 *  -- see docs/superpowers/plans/2026-09-01-phase-0a-tenancy-foundation.md Task 3's
 *  commit for the concrete case this guards against.
 */
/** Who runs a group's CRM: sees all of it, reassigns, pins temperature, reads team numbers. */
export function isCrmManager(role: Role): boolean {
  return role === "owner" || role === "group_manager" || role === "rep_manager" || role === "platform_owner";
}

/** CRM visibility, as a WHERE fragment on a customers alias.
 *
 *    owner            the organisation
 *    group_manager    their assigned groups
 *    rep_manager      all groups in their organisation
 *    salesperson      businesses they own, plus their group's unassigned pool
 *    driver           nothing -- drivers reach only their verification visits, through
 *                     lib/repo/crm/driverVisits.ts
 *
 *  Never an empty fragment for a scoped role: an empty fragment widens to everything. */
export function crmFilter(session: Session, alias = "c"): { sql: string; params: number[] } {
  session = scopeView(session);
  const a = alias ? `${alias}.` : "";
  switch (session.role) {
    case "platform_owner":
      return { sql: "", params: [] };
    case "owner":
      return { sql: ` AND ${a}organization_id = ?`, params: [session.organizationId] };
    case "group_manager":
    case "rep_manager":
      const scope = assignedGroupFilter(session, `${a}group_id`);
      return { sql: ` AND ${a}organization_id = ?${scope.sql}`, params: [session.organizationId, ...scope.params] };
    case "phone_sales":
      if (session.groupId === null) {
        return { sql: ` AND ${a}organization_id = ? AND ${a}owner_user_id = ?`, params: [session.organizationId, session.user.id] };
      }
      return {
        sql: ` AND ${a}organization_id = ? AND (${a}owner_user_id = ? OR (${a}owner_user_id IS NULL AND ${a}group_id = ?))`,
        params: [session.organizationId, session.user.id, session.groupId],
      };
    default:
      return { sql: " AND 1 = 0", params: [] };
  }
}

export interface BusinessScopeRow { owner_user_id: number | null; group_id: number | null; organization_id: number }

export function canSeeBusiness(session: Session, row: BusinessScopeRow): boolean {
  session = scopeView(session);
  if (session.role === "platform_owner") return true;
  if (row.organization_id !== session.organizationId) return false;
  if (session.role === "owner") return true;
  if (session.role === "group_manager" || session.role === "rep_manager") return row.group_id !== null && assignedGroupIds(session).includes(row.group_id);
  if (session.role === "phone_sales") {
    return row.owner_user_id === session.user.id || (row.owner_user_id === null && session.groupId !== null && row.group_id === session.groupId);
  }
  return false;
}

/** Same as seeing, today: a salesperson's write on the pool auto-claims it. Kept separate so
 *  a later rule (read-only group browsing) changes one function, not every route. */
export function canWriteBusiness(session: Session, row: BusinessScopeRow): boolean {
  return canSeeBusiness(session, row);
}

export function orderFilter(session: Session, alias = "o"): { sql: string; params: number[] } {
  session = scopeView(session);
  if (session.role === "platform_owner") return { sql: "", params: [] };

  if (session.role === "owner") {
    return { sql: ` AND ${alias}.organization_id = ?`, params: [session.organizationId] };
  }

  if (session.role === "phone_sales") {
    return {
      sql: ` AND ${alias}.salesperson_user_id = ? AND ${alias}.organization_id = ?`,
      params: [session.user.id, session.organizationId],
    };
  }

  if (isVanRole(session.role)) {
    /* Two ways to earn an order, and it is an OR rather than a replacement.
     *
     *  1. Orders on runs assigned to this driver. Scoped by run rather than by date: a driver
     *     needs yesterday's run to reprint a receipt or fix what they typed at the door, and a
     *     date clause would cut that off at midnight in the middle of a shift.
     *  2. Orders this driver AUTHORED. Added in Phase 7, and it is the fix for a defect this
     *     file's own callers had recorded rather than solved: a driver writes a sale at the
     *     door, the write succeeds, and the order then appears NOWHERE — not to them, not to
     *     the office — until a manager loads it onto a van. Users report that as "it didn't
     *     save", on a row that saved perfectly.
     *
     *  Both van roles get both halves. A field rep who also drives is one person doing one
     *  day's work, and the whole reason their orders vanish is that a sale belongs to the
     *  person who made it before it belongs to any van.
     *
     *  Neither half can see another driver's work: rule 1 is keyed on the run's driver and
     *  rule 2 on the order's author, and both are this session's user id. */
    return {
      sql: ` AND ${alias}.organization_id = ? AND (
              ${alias}.id IN (
                SELECT ds.order_id FROM delivery_stops ds
                  JOIN delivery_runs dr ON dr.id = ds.run_id
                 WHERE dr.driver_user_id = ?)
              OR ${alias}.created_by = ?
              OR ${alias}.salesperson_user_id = ?
            )`,
      params: [
        session.organizationId,
        session.user.id,
        session.user.id,
        session.user.id,
      ],
    };
  }

  // group_manager. Same reasoning as groupFilter: never an empty fragment, because an
  // empty fragment widens the query to everything rather than narrowing it to nothing.
  // No separate organisation guard needed -- group_id already belongs to exactly one
  // organisation, the same transitive safety groupFilter relies on.
  return assignedGroupFilter(session, `${alias}.group_id`);
}

/** Whether this session may write a row hanging off the given entity. Same rule as the
 *  filter above: the parent's organisation and group decide, and an ungrouped facility
 *  is shared -- but only within that same organisation. */
export async function canReachEntity(
  session: Session,
  entityType: string,
  entityId: number
): Promise<boolean> {
  session = scopeView(session);
  if (session.role === "platform_owner") return true;
  const db = getDb();

  const table = entityType === "customer" ? "customers" : entityType === "district" ? "districts" : entityType === "facility" ? "facilities" : entityType === "lead" || entityType === "lead_location" ? "saved_locations" : null;
  if (!table) return false;

  const row = await db.prepare(`SELECT group_id, organization_id FROM ${table} WHERE id = ?`).get(entityId) as
    | { group_id: number | null; organization_id: number }
    | undefined;
  if (!row) return false;
  if (row.organization_id !== session.organizationId) return false;
  if (entityType === "facility" && row.group_id === null) return true;
  return await canReachGroup(session, row.group_id);
}

/** Whether this session may touch a row belonging to the given group. Use before any
 *  write that names a group_id, so a manager cannot post into someone else's territory.
 *
 *  No separate organisation check needed for a *named* group: scopeGroupIds already
 *  only returns group ids from this session's own organisation (or "all" for a
 *  platform_owner), so a groupId found in that scope can never belong to another tenant.
 *
 *  A null groupId -- an ungrouped, shared row like the company-wide warehouse -- is its
 *  own case. Before tenancy, an owner reached it as a side effect of scopeGroupIds
 *  returning "all"; that shortcut is gone now that "all" means platform_owner alone, so
 *  it is spelled out here instead: the owner administers the whole organisation and must
 *  still be able to manage its shared resources, while a group_manager explicitly
 *  should not -- see the comment on the facilities write routes, which can show a
 *  manager the shared depot but must not let them rename or move it. */
export async function canReachGroup(session: Session, groupId: number | null): Promise<boolean> {
  session = scopeView(session);
  const scope = await scopeGroupIds(session);
  if (scope === "all") return true;
  if (groupId === null) return session.role === "owner";
  return scope.includes(groupId);
}

/** Whether this session may look at another user's own data (the Pocket scoping a
 *  manager does over a report). Yourself always; otherwise only a management role —
 *  owner / platform_owner over anyone in their org, a group / rep manager over a user
 *  whose group is in their scope. A salesperson or driver reaches only themselves. */
export async function canReachUser(session: Session, userId: number): Promise<boolean> {
  session = scopeView(session);
  if (userId === session.user.id) return true;
  if (session.role === "phone_sales" || isVanRole(session.role)) return false;
  const u = await getDb()
    .prepare("SELECT group_id, organization_id FROM users WHERE id = ?")
    .get(userId) as { group_id: number | null; organization_id: number } | undefined;
  if (!u) return false;
  if (!canReachOrg(session, u.organization_id)) return false;
  if (session.role === "owner" || session.role === "platform_owner") return true;
  return await canReachGroup(session, u.group_id);
}

/** A SQL fragment narrowing a table that carries its own organization_id but no group of
 *  its own -- products, prices, purchases, commission rates -- which an owner reads
 *  unscoped today precisely because there was only ever one company. Same contract as
 *  groupFilter: never an empty fragment except for a platform_owner, because an empty
 *  fragment widens rather than narrows. */
export function orgFilter(
  session: Session,
  column = "organization_id"
): { sql: string; params: number[] } {
  session = scopeView(session);
  if (session.role === "platform_owner") return { sql: "", params: [] };
  return { sql: ` AND ${column} = ?`, params: [session.organizationId] };
}

/** The organisation id to hand a reader that takes one (see `orgClause`): the caller's own,
 *  or null for a platform_owner, who reads across tenants. Same rule as `orgFilter`. */
export function orgScopeId(session: Session): number | null {
  return session.role === "platform_owner" && (session.actingOrg ?? null) === null ? null : session.organizationId;
}

/** Whether this session may touch a row belonging to the given organisation. Use before
 *  any write that names an organization_id. */
export function canReachOrg(session: Session, organizationId: number | null): boolean {
  session = scopeView(session);
  if (session.role === "platform_owner") return true;
  if (organizationId === null) return false;
  return organizationId === session.organizationId;
}
