import { describe, it, expect, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const testDbPath = path.join(os.tmpdir(), `rf-crm-biz-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";
const { getDb } = await import("@/lib/db");
const { listBusinesses, viewCounts, getBusiness, flowContextFor, addLeadContext, CRM_VIEWS } = await import("@/lib/repo/crm/businesses");
const { findDuplicates } = await import("@/lib/repo/crm/dedupe");
type Session = import("@/lib/session").Session;

afterAll(() => { for (const s of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${s}`, { force: true }); });

const NOW = "2026-09-11T06:00:00.000Z"; // 09:30 Tehran
const db = getDb();
const g1 = Number((await db.prepare("INSERT INTO groups (name, slug, created_at, organization_id) VALUES ('g1','g1',?,1)").run(NOW)).lastInsertRowid);
const user = async (u: string, role: string) =>
  Number((await db.prepare("INSERT INTO users (username,password_hash,display_name,role,group_id,created_at,organization_id) VALUES (?,?,?,?,?,?,1)").run(u, "x", u, role, g1, NOW)).lastInsertRowid);
const repA = await user("repA", "phone_sales");
const repB = await user("repB", "phone_sales");
const mgr = await user("mgr", "group_manager");
const cust = async (name: string, owner: number | null, extra: Record<string, unknown> = {}) => {
  const row = { customer_code: name, business_name: name, owner_user_id: owner, group_id: g1, synced_at: NOW, organization_id: 1,
    verification: "unverified", sales_stage: "unknown", contact_status: "not_contacted", temperature: "cold", ...extra };
  const k = Object.keys(row);
  return Number((await db.prepare(`INSERT INTO customers (${k.join(",")}) VALUES (${k.map(() => "?").join(",")})`).run(...(Object.values(row) as never[]))).lastInsertRowid);
};
const hotLead = await cust("کبابی داغ", repA, { temperature: "hot", phone: "09120001234", phone_norm: "9120001234", lat: 35.76, lng: 51.41 });
const custA = await cust("مشتری الف", repA, { sales_stage: "customer", verification: "verified" });
const pool = await cust("سرنخ بی‌صاحب", null);
const bLead = await cust("کافه لمیز تجریش", repB, { phone_norm: "9120005678", lat: 35.8, lng: 51.43 });
const task = Number((await db.prepare("INSERT INTO tasks (organization_id, kind, title, entity_type, entity_id, due_at, assignee_user_id, created_at) VALUES (1,'call','تماس اول','customer',?,?,?,?)").run(hotLead, "2026-09-11T10:00:00.000Z", repA, NOW)).lastInsertRowid);
await db.prepare("UPDATE customers SET next_task_id = ? WHERE id = ?").run(task, hotLead);
await db.prepare("INSERT INTO contacts (organization_id, customer_id, name, role, is_primary, created_at, updated_at) VALUES (1,?,?,?,1,?,?)").run(hotLead, "علی", "PURCHASING", NOW, NOW);

const sess = (id: number, role: Session["role"]): Session => ({ user: { id } as Session["user"], role, groupId: g1, organizationId: 1, roles: [role], hasRole: (x) => x === role });
const A = sess(repA, "phone_sales");
const ids = (r: { rows: { id: number }[] }) => r.rows.map((x) => x.id).sort((a, b) => a - b);

describe("listBusinesses", () => {
  it("today: open next actions due by the end of today (Tehran)", async () => {
    const r = await listBusinesses(A, { view: "today", nowIso: NOW });
    expect(ids(r)).toEqual([hotLead]);
    expect(r.rows[0]).toMatchObject({ next_title: "تماس اول", contact_name: "علی", contact_role: "PURCHASING" });
  });
  it("views split leads, customers and the pool", async () => {
    expect(ids(await listBusinesses(A, { view: "my_leads", nowIso: NOW }))).toEqual([hotLead]);
    expect(ids(await listBusinesses(A, { view: "my_customers", nowIso: NOW }))).toEqual([custA]);
    expect(ids(await listBusinesses(A, { view: "unassigned", nowIso: NOW }))).toEqual([pool]);
    expect(ids(await listBusinesses(A, { view: "hot", nowIso: NOW }))).toEqual([hotLead]);
    expect(ids(await listBusinesses(A, { view: "all", nowIso: NOW }))).toEqual([hotLead, custA, pool]);
    expect(ids(await listBusinesses(sess(mgr, "group_manager"), { view: "all", nowIso: NOW }))).toEqual([hotLead, custA, pool, bLead]);
  });
  it("searches name and phone", async () => {
    expect(ids(await listBusinesses(A, { view: "all", q: "داغ", nowIso: NOW }))).toEqual([hotLead]);
    expect(ids(await listBusinesses(A, { view: "all", q: "۰۰۰۱۲", nowIso: NOW }))).toEqual([hotLead]);
  });
  it("counts every view", async () => {
    expect(await viewCounts(A, NOW)).toMatchObject({ today: 1, my_leads: 1, my_customers: 1, unassigned: 1, hot: 1, all: 3 });
  });
  it("counts every view exactly as listing it would, for every role", async () => {
    for (const who of [A, sess(repB, "phone_sales"), sess(mgr, "group_manager")]) {
      const counts = await viewCounts(who, NOW);
      for (const view of CRM_VIEWS) {
        const listed = (await listBusinesses(who, { view, limit: 200, nowIso: NOW })).rows.length;
        expect(counts[view], `${who.role} ${view}`).toBe(listed);
      }
    }
  });
  it("paginates in a stable order and stops at the last page", async () => {
    const first = await listBusinesses(A, { view: "all", limit: 2, nowIso: NOW });
    expect(first.rows.map((r) => r.id)).toEqual([hotLead, custA]);
    expect(first.nextOffset).toBe(2);
    const last = await listBusinesses(A, { view: "all", limit: 2, offset: first.nextOffset!, nowIso: NOW });
    expect(last.rows.map((r) => r.id)).toEqual([pool]);
    expect(last.nextOffset).toBeNull();
  });
  it("returns an empty final page for a search with no matches", async () => {
    expect(await listBusinesses(A, { view: "all", q: "no-matching-business", nowIso: NOW }))
      .toEqual({ rows: [], nextOffset: null });
  });
});

describe("getBusiness / contexts", () => {
  it("returns null out of scope", async () => {
    expect(await getBusiness(A, bLead)).toBeNull();
    expect((await getBusiness(A, hotLead))?.business_name).toBe("کبابی داغ");
  });
  it("builds the after-call context", async () => {
    const r = (await flowContextFor(A, hotLead, "call"))!;
    expect(r.ctx).toMatchObject({ entry: "call", firstContact: true, attemptNo: 1, isManager: false });
    expect(r.ctx.knownContacts).toEqual([{ id: expect.any(Number), name: "علی", role: "PURCHASING" }]);
    expect(r.ctx.vars.name).toBe("کبابی داغ");
  });
  it("builds the add-lead context with reps for a manager only", async () => {
    expect((await addLeadContext(A)).reps).toEqual([]);
    const m = await addLeadContext(sess(mgr, "group_manager"));
    expect(m.isManager).toBe(true);
    expect(m.reps.map((r) => r.id).sort()).toEqual([repA, repB].sort());
  });
});

describe("findDuplicates", () => {
  it("normalizes Instagram queries and scopes and redacts matching businesses", async () => {
    await db.prepare("UPDATE customers SET instagram = ? WHERE id = ?").run("kababi.hot", hotLead);
    await db.prepare("UPDATE customers SET instagram = ? WHERE id = ?").run("cafe.lamiz", bLead);
    try {
      expect(await findDuplicates(A, { instagram: "https://www.instagram.com/Kababi.Hot/?hl=fa" })).toEqual([
        expect.objectContaining({ kind: "instagram", reachable: true, id: hotLead, name: "کبابی داغ" }),
      ]);
      expect(await findDuplicates(A, { instagram: "@Cafe.Lamiz" })).toEqual([
        expect.objectContaining({ kind: "instagram", reachable: false, id: null, name: null }),
      ]);
      expect(await findDuplicates({ ...A, organizationId: 999 }, { instagram: "kababi.hot" })).toEqual([]);
      expect(await findDuplicates(A, { phone: "09120001234", instagram: "kababi.hot" })).toHaveLength(1);
    } finally {
      await db.prepare("UPDATE customers SET instagram = NULL WHERE id IN (?, ?)").run(hotLead, bLead);
    }
  });
  it("shows a reachable phone match in full and redacts one the caller cannot see", async () => {
    expect(await findDuplicates(A, { phone: "0912 000 1234" })).toEqual([
      expect.objectContaining({ kind: "phone", reachable: true, id: hotLead, name: "کبابی داغ" }),
    ]);
    expect(await findDuplicates(A, { phone: "09120005678" })).toEqual([
      expect.objectContaining({ kind: "phone", reachable: false, id: null, name: null, owner_name: "repB" }),
    ]);
  });
  it("warns about a similar name close by, not far away", async () => {
    const near = await findDuplicates(sess(mgr, "group_manager"), { name: "کافه لمیز", lat: 35.8005, lng: 51.4302 });
    expect(near).toEqual([expect.objectContaining({ kind: "name", id: bLead })]);
    expect(await findDuplicates(sess(mgr, "group_manager"), { name: "کافه لمیز", lat: 35.7, lng: 51.3 })).toEqual([]);
  });
});

describe("CRM workspace", () => {
  it("separates six-month customers from unknown dates and never-purchased leads", async () => {
    const recent = await cust("خرید تازه", repA, { sales_stage: "customer" });
    const record = db.prepare(`INSERT INTO orders
      (order_no,customer_id,status,order_type,order_date,created_at,updated_at,created_by,organization_id)
      VALUES (?,?,?,?,?,?,?,?,1)`);
    await record.run("old-sale", custA, "DELIVERED", "SALE", "2026-03-11", NOW, NOW, mgr);
    await record.run("new-sale", recent, "DELIVERED", "SALE", "2026-03-12", NOW, NOW, mgr);
    await record.run("new-sample", custA, "DELIVERED", "SAMPLE", "2026-08-20", NOW, NOW, mgr);
    const unknown = await cust("خرید نامشخص", repA, { lifecycle: "active" });
    expect(ids(await listBusinesses(A, { view: "win_back", nowIso: NOW }))).toEqual([custA]);
    expect(ids(await listBusinesses(A, { view: "purchase_unknown", nowIso: NOW }))).toEqual([unknown]);
    expect(ids(await listBusinesses(A, { view: "never_purchased", nowIso: NOW }))).toEqual([hotLead, pool]);
    const { matchingBusinessIds } = await import("@/lib/repo/crm/businesses");
    expect(await matchingBusinessIds(A, { view: "win_back", q: "مشتری", nowIso: NOW }, 5)).toEqual([custA]);
  });

  it("previews scoped follow-ups and refuses stale previews without duplicating tasks", async () => {
    const { scheduleFollowUps } = await import("@/lib/repo/crm/followUps");
    const due = "2027-03-01T06:30:00.000Z";
    const selected = [hotLead, custA, bLead];
    const preview = await scheduleFollowUps(A, selected, due, true);
    expect(preview).toEqual({ eligible: [custA], alreadyScheduled: 1, unavailable: 1 });
    await scheduleFollowUps(A, selected, due, false, preview.eligible);
    await expect(scheduleFollowUps(A, selected, due, false, preview.eligible)).rejects.toMatchObject({ status: 409 });
    const current = await getBusiness(A, custA);
    expect(current).toMatchObject({ next_kind: "call", next_due_at: due });
  });

  it("keeps source details and applies a reviewed event day without altering the original note", async () => {
    const { recordHistoricalNote } = await import("@/lib/repo/crm/historicalNote");
    const { historyReview, resolveHistoryReview, queueHistoryReview } = await import("@/lib/repo/crm/historyReview");
    const { timelineFor } = await import("@/lib/repo/crm/profile");
    const owner = sess(mgr, "owner");
    await db.prepare("UPDATE organizations SET historical_entry_policy=?::jsonb WHERE id=1")
      .run(JSON.stringify({ enabled: true, roles: ["owner"], from: null, through: null }));
    const activity = await recordHistoricalNote(owner, custA, {
      date: "2025-06-04", note: "تماس تاریخی", kind: "call", dateBasis: "observed",
      source: "Telegram", requestId: crypto.randomUUID(),
    });
    expect(await historyReview(owner)).toEqual([expect.objectContaining({ id: -activity, kind: "date", source: "Telegram" })]);
    expect((await timelineFor(owner, custA, { kind: "activity", activityType: "call" }))?.items)
      .toEqual([expect.objectContaining({ id: activity, dateBasis: "observed", source: "Telegram" })]);
    await resolveHistoryReview(owner, -activity, { date: "2025-05-20" });
    expect((await timelineFor(owner, custA, { kind: "activity", activityType: "call" }))?.items)
      .toEqual([expect.objectContaining({ id: activity, dateBasis: "occurred", at: "2025-05-20" })]);
    expect(await db.prepare("SELECT occurred_at FROM activities WHERE id = ?").get(activity))
      .toMatchObject({ occurred_at: "2025-06-04T00:00:00.000Z" });
    await queueHistoryReview(owner, { kind: "order", source: "Excel", detail: "مدرک شمارهٔ old-sale" });
    const [item] = await historyReview(owner);
    await expect(resolveHistoryReview(owner, item.id, { customerId: bLead, orderNo: "old-sale" })).rejects.toMatchObject({ status: 422 });
    await resolveHistoryReview(owner, item.id, { customerId: custA, orderNo: "old-sale" });
    expect(await historyReview(owner)).toEqual([]);
  });
});
