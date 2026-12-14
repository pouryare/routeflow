import { getDb } from "@/lib/db";
import { compileFilter, parseTyped, type FilterNode } from "@/lib/filterSpec";
import { CUSTOMER_FILTER_MENU } from "@/lib/customerFilterMenu";
import { escapeLike } from "@/lib/persian";
import { AT_WORK_SQL } from "@/lib/repo/leave";
import { tehranTodayIso } from "@/lib/jalali";
import { canSeeBusiness, crmFilter, groupFilter, isCrmManager, type Session } from "@/lib/session";
import { resolveDue } from "@/lib/crm/due";
import type { FlowContext } from "@/lib/crm/flows/types";
import { normPhone } from "@/lib/crm/phone";
import { normalisePersian } from "@/lib/persian";
import { CONTACT_ROLES, CONTACT_ROLE_LABEL, LEAD_SOURCE_LABEL, LEAD_SOURCES, isOneOf, type ContactRole } from "@/lib/crm/vocab";

export const CRM_VIEWS = ["today", "upcoming", "first_calls", "win_back", "purchase_unknown", "never_purchased", "hot", "my_leads", "my_customers", "unassigned", "at_risk", "all"] as const;
export type CrmView = (typeof CRM_VIEWS)[number];

export interface BusinessRow {
  id: number; business_name: string; business_type: string | null; area_label: string | null; address: string | null;
  phone_norm: string | null; lat: number | null; lng: number | null; location_precision: string | null; maps_url: string | null;
  temperature: string | null; sales_stage: string | null; contact_status: string | null; verification: string | null;
  price_tier: string | null; working_hours_json: string | null; source_code: string | null;
  owner_user_id: number | null; owner_name: string | null; group_id: number | null; organization_id: number;
  attempt_count: number; last_activity_at: string | null; next_task_id: number | null;
  next_title: string | null; next_kind: string | null; next_due_at: string | null;
  last_call_at?: string | null; last_call_outcome?: string | null;
  contact_name: string | null; contact_role: string | null; last_order_at: string | null; closed_at: string | null;
}

const CUSTOMER_STAGES_SQL = "('first_order', 'customer', 'repeat_customer')";
const STAGE = "COALESCE(c.sales_stage, 'unknown')";
const KNOWN_CUSTOMER = `(${STAGE} IN ${CUSTOMER_STAGES_SQL} OR c.lifecycle IN ('active', 'dormant'))`;
const LAST_ORDER = `(SELECT MAX(o.order_date) FROM orders o WHERE o.customer_id = c.id
  AND o.order_date ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}'
  AND o.organization_id = c.organization_id AND o.status IN ('DELIVERED', 'PARTIALLY_DELIVERED', 'CLOSED') AND COALESCE(o.order_type, 'SALE') = 'SALE')`;
const PRIMARY = (col: string) => `(SELECT k.${col} FROM contacts k WHERE k.customer_id = c.id AND k.active = 1 ORDER BY k.is_primary DESC, k.id LIMIT 1)`;

const SELECT = `
  SELECT c.id, c.business_name, c.business_type, c.area_label, c.address, c.phone_norm, c.lat, c.lng,
         c.location_precision, c.maps_url, c.temperature, c.sales_stage, c.contact_status, c.verification,
         c.price_tier, c.working_hours_json, c.source_code, c.owner_user_id, u.display_name AS owner_name,
         c.group_id, c.organization_id, COALESCE(c.attempt_count, 0) AS attempt_count, c.last_activity_at,
         c.next_task_id, t.title AS next_title, t.kind AS next_kind, t.due_at AS next_due_at,
         ${PRIMARY("name")} AS contact_name, ${PRIMARY("role")} AS contact_role,
         last_call.occurred_at AS last_call_at, last_call.outcome_code AS last_call_outcome,
         ${LAST_ORDER} AS last_order_at, c.closed_at
    FROM customers c
    LEFT JOIN users u ON u.id = c.owner_user_id
    LEFT JOIN tasks t ON t.id = c.next_task_id AND t.organization_id = c.organization_id AND t.status = 'open'
    LEFT JOIN LATERAL (SELECT a.occurred_at, a.outcome_code FROM activities a
      WHERE a.organization_id = c.organization_id AND a.customer_id = c.id AND a.type = 'call'
      ORDER BY a.occurred_at DESC, a.id DESC LIMIT 1) last_call ON TRUE`;

/** The next Tehran midnight. */
export const endOfTodayIso = (nowIso: string): string => resolveDue({ kind: "tomorrow", hour: 0 }, nowIso) as string;

function viewSql(view: CrmView, session: Session, nowIso: string): { sql: string; params: (string | number)[] } {
  const open = " AND c.closed_at IS NULL";
  switch (view) {
    case "win_back":
      return { sql: `${open} AND LEFT(${LAST_ORDER}, 10) <= to_char(CAST(? AS date) - INTERVAL '6 months', 'YYYY-MM-DD')`, params: [tehranTodayIso(new Date(nowIso))] };
    case "purchase_unknown":
      return { sql: `${open} AND ${KNOWN_CUSTOMER} AND ${LAST_ORDER} IS NULL`, params: [] };
    case "never_purchased":
      return { sql: `${open} AND NOT ${KNOWN_CUSTOMER} AND ${LAST_ORDER} IS NULL`, params: [] };
    case "upcoming":
      return { sql: `${open} AND t.due_at >= ?`, params: [endOfTodayIso(nowIso)] };
    case "first_calls":
      return { sql: `${open} AND NOT ${KNOWN_CUSTOMER} AND ${LAST_ORDER} IS NULL
        AND t.id IS NULL AND c.phone_norm IS NOT NULL AND COALESCE(c.attempt_count, 0) = 0`, params: [] };
    case "today":
      return { sql: `${open} AND t.id IS NOT NULL AND t.due_at < ?`, params: [endOfTodayIso(nowIso)] };
    case "hot":
      return { sql: `${open} AND c.temperature = 'hot' AND ${STAGE} NOT IN ${CUSTOMER_STAGES_SQL}`, params: [] };
    case "my_leads":
      return { sql: `${open} AND c.owner_user_id = ? AND ${STAGE} NOT IN ${CUSTOMER_STAGES_SQL}`, params: [session.user.id] };
    case "my_customers":
      return { sql: `${open} AND c.owner_user_id = ? AND ${STAGE} IN ${CUSTOMER_STAGES_SQL}`, params: [session.user.id] };
    case "unassigned":
      return { sql: `${open} AND c.owner_user_id IS NULL`, params: [] };
    case "at_risk":
      return {
        sql: `${open} AND ${STAGE} IN ${CUSTOMER_STAGES_SQL} AND COALESCE(${LAST_ORDER}, '') < ?`,
        params: [new Date(Date.parse(nowIso) - 30 * 86_400_000).toISOString().slice(0, 10)],
      };
    default:
      return { sql: "", params: [] };
  }
}

type ListFilters = { view: CrmView; q?: string; segment?: FilterNode | null; nowIso?: string };

function listWhere(session: Session, opts: ListFilters) {
  const now = opts.nowIso ?? new Date().toISOString();
  const f = crmFilter(session, "c");
  const v = viewSql(opts.view, session, now);
  const typed = parseTyped(opts.q ?? "", CUSTOMER_FILTER_MENU);
  const nodes: FilterNode[] = [...(opts.segment ? [opts.segment] : []), ...typed.conds];
  const filter = compileFilter(nodes.length ? { op: "and", items: nodes } : null, CUSTOMER_FILTER_MENU, { today: tehranTodayIso(new Date(now)), userId: session.user.id });
  const s = searchSql(typed.rest);
  return { where: `WHERE c.merged_into_id IS NULL${f.sql}${v.sql}${filter.sql}${s.sql}`, params: [...f.params, ...v.params, ...filter.params, ...s.params] };
}

export async function listBusinesses(
  session: Session,
  opts: ListFilters & { offset?: number; limit?: number },
): Promise<{ rows: BusinessRow[]; nextOffset: number | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const offset = Math.max(opts.offset ?? 0, 0);
  const { where, params } = listWhere(session, opts);
  const order = opts.view === "today" || opts.view === "upcoming"
    ? "t.due_at ASC, c.id"
    : "CASE WHEN t.due_at IS NULL THEN 1 ELSE 0 END, t.due_at ASC, c.last_activity_at DESC, c.id";
  const rows = await getDb()
    .prepare(`${SELECT} ${where} ORDER BY ${order} LIMIT ? OFFSET ?`)
    .all(...params, limit + 1, offset) as unknown as BusinessRow[];
  return { rows: rows.slice(0, limit), nextOffset: rows.length > limit ? offset + limit : null };
}

/** Select exactly the same scope and filters as the list, including records beyond the loaded page. */
export async function matchingBusinessIds(session: Session, opts: ListFilters, limit: number): Promise<number[]> {
  const { where, params } = listWhere(session, opts);
  const rows = await getDb().prepare(`SELECT c.id FROM customers c
    LEFT JOIN tasks t ON t.id = c.next_task_id AND t.organization_id = c.organization_id AND t.status = 'open'
    ${where} ORDER BY c.id LIMIT ?`).all(...params, limit) as { id: number }[];
  return rows.map(({ id }) => id);
}

export async function viewCounts(session: Session, nowIso: string = new Date().toISOString()): Promise<Record<CrmView, number>> {
  const f = crmFilter(session, "c");
  // One pass over the visible customers with a conditional count per view, rather than
  // one full query per view. Each view's predicate is the same fragment listBusinesses
  // filters by, so the badge can never disagree with the list it opens.
  const params: (string | number)[] = [];
  const columns = CRM_VIEWS.map((view, i) => {
    const v = viewSql(view, session, nowIso);
    params.push(...v.params);
    return `COALESCE(SUM(CASE WHEN 1 = 1${v.sql} THEN 1 ELSE 0 END), 0) AS v${i}`;
  });
  const row = await getDb()
    .prepare(`SELECT ${columns.join(", ")}
                FROM customers c LEFT JOIN tasks t ON t.id = c.next_task_id AND t.organization_id = c.organization_id AND t.status = 'open'
               WHERE c.merged_into_id IS NULL${f.sql}`)
    .get(...(params as never[]), ...(f.params as never[])) as Record<string, number>;
  const out = {} as Record<CrmView, number>;
  CRM_VIEWS.forEach((view, i) => { out[view] = Number(row[`v${i}`]); });
  return out;
}

export async function getBusiness(session: Session, id: number): Promise<BusinessRow | null> {
  const row = await getDb().prepare(`${SELECT} WHERE c.id = ? AND c.merged_into_id IS NULL`).get(id) as unknown as BusinessRow | undefined;
  return row && canSeeBusiness(session, row) ? row : null;
}

export async function productsWithPrice(organizationId: number): Promise<FlowContext["products"]> {
  return await getDb()
    .prepare(`SELECT p.id, p.name,
                (SELECT pp.price_toman FROM product_prices pp WHERE pp.product_id = p.id ORDER BY pp.valid_from DESC, pp.id DESC LIMIT 1) AS price_toman
                FROM products p WHERE p.organization_id = ? AND p.active = 1 ORDER BY p.name`)
    .all(organizationId) as unknown as FlowContext["products"];
}

function searchSql(q: string | undefined): { sql: string; params: string[] } {
  const text = normalisePersian(q ?? "").trim();
  if (!text) return { sql: "", params: [] };
  const digits = text.replace(/\D/g, "");
  if (digits.length >= 4) {
    const phone = `%${normPhone(text) ?? digits}%`;
    return {
      sql: " AND (c.phone_norm LIKE ? OR EXISTS (SELECT 1 FROM contacts k WHERE k.customer_id = c.id AND k.organization_id = c.organization_id AND k.active = 1 AND k.phone_norm LIKE ?) OR c.business_name ILIKE ? ESCAPE '\\')",
      params: [phone, phone, `%${escapeLike(text)}%`],
    };
  }
  return { sql: " AND (c.business_name ILIKE ? ESCAPE '\\' OR c.area_label ILIKE ? ESCAPE '\\' OR c.address ILIKE ? ESCAPE '\\')", params: [`%${escapeLike(text)}%`, `%${escapeLike(text)}%`, `%${escapeLike(text)}%`] };
}

const asRole = (r: string | null): ContactRole => (isOneOf(CONTACT_ROLES, r) ? r : "OTHER");

export async function flowContextFor(session: Session, id: number, entry: "call" | "talked_now"): Promise<{ business: BusinessRow; ctx: FlowContext } | null> {
  const business = await getBusiness(session, id);
  if (!business) return null;
  const contacts = (await getDb()
    .prepare("SELECT id, name, role FROM contacts WHERE customer_id = ? AND organization_id = ? AND active = 1 ORDER BY is_primary DESC, id LIMIT 4")
    .all(id, business.organization_id) as { id: number; name: string | null; role: string }[]).map((c) => ({ id: c.id, name: c.name, role: asRole(c.role) }));
  const first = contacts[0];
  const contactLine = first ? [first.name, CONTACT_ROLE_LABEL[first.role]].filter(Boolean).join(" · ") : "هنوز کسی را نمی‌شناسیم";
  return {
    business,
    ctx: {
      entry,
      firstContact: (business.verification ?? "unverified") === "unverified",
      attemptNo: business.attempt_count + 1,
      maxMisses: 5,
      isManager: isCrmManager(session.role),
      vars: {
        name: business.business_name,
        source: isOneOf(LEAD_SOURCES, business.source_code) ? LEAD_SOURCE_LABEL[business.source_code] : "منبع",
        contact: contactLine,
        address: business.address ?? business.area_label ?? "",
      },
      knownContacts: contacts,
      products: await productsWithPrice(business.organization_id),
      reps: [],
      recentCustomers: [],
    },
  };
}

export async function addLeadContext(session: Session): Promise<FlowContext> {
  const db = getDb();
  const manager = isCrmManager(session.role);
  let reps: FlowContext["reps"] = [];
  if (manager) {
    const { sql: byGroup, params: groups } = await groupFilter(session, "u.group_id");
    const params = [session.organizationId, tehranTodayIso(), ...groups];
    reps = await db
      .prepare(`SELECT u.id, u.display_name AS name,
                  (SELECT COUNT(*) FROM customers c WHERE c.owner_user_id = u.id AND c.closed_at IS NULL
                     AND COALESCE(c.sales_stage, 'unknown') NOT IN ${CUSTOMER_STAGES_SQL}) AS open
                  FROM users u
                  JOIN active_user_roles _r ON _r.user_id = u.id AND _r.role = 'phone_sales'
                 WHERE u.organization_id = ? AND u.active = 1 AND ${AT_WORK_SQL()}${byGroup}
                 ORDER BY u.display_name`)
      .all(...params) as unknown as FlowContext["reps"];
  }
  const f = crmFilter(session, "c");
  const recentCustomers = await db
    .prepare(`SELECT c.id, c.business_name AS name FROM customers c
               WHERE c.merged_into_id IS NULL${f.sql} AND ${LAST_ORDER} IS NOT NULL
               ORDER BY ${LAST_ORDER} DESC LIMIT 6`)
    .all(...(f.params as never[])) as unknown as FlowContext["recentCustomers"];
  return {
    entry: "add_lead", firstContact: true, attemptNo: 1, maxMisses: 5, isManager: manager,
    vars: {}, knownContacts: [], products: [], reps, recentCustomers,
  };
}
