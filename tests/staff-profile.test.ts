import { describe, expect, it } from "vitest";

process.env.ROUTEFLOW_DB_PATH = "staff-profile-metrics-and-reporting";

const { canAssignDirectManager } = await import("@/lib/repo/usersAdmin");
const { getDb } = await import("@/lib/db");
const { activityFor, staffActivityTimeline } = await import("@/lib/repo/staffProfile");

describe("staff performance details", () => {
  it("filters visit activity and completed customer follow-ups by staff and reporting period", async () => {
    const db = getDb();
    const at = "2026-11-20T10:00:00.000Z";
    const staff = await db.prepare(
      "INSERT INTO users (username, password_hash, display_name, role, created_at, organization_id) VALUES (?, ?, ?, ?, ?, 1)",
    ).run("staff-profile", "x:y", "کارشناس", "field_rep", at);
    const staffId = Number(staff.lastInsertRowid);
    const location = await db.prepare(
      "INSERT INTO saved_locations (name, maps_url, created_at, organization_id) VALUES (?, ?, ?, 1)",
    ).run("محل بازدید", "https://maps.example/staff-profile", at);
    await db.prepare(
      "INSERT INTO lead_visit_activities (organization_id, location_id, user_id, created_at) VALUES (1, ?, ?, ?)",
    ).run(Number(location.lastInsertRowid), staffId, at);

    const period = { from: "2026-11-01", to: "2026-11-30", until: "2026-12-01" };
    expect(await activityFor(1, staffId, period)).toMatchObject([{ visits: 1, followUps: 0 }]);
    expect(await staffActivityTimeline(1, staffId, period, "visit", "visits"))
      .toMatchObject([{ kind: "visit", at, reference: "محل بازدید" }]);
    expect(await staffActivityTimeline(1, staffId, period, "follow-up", "followUps")).toEqual([]);
    expect(await staffActivityTimeline(1, staffId, period, "order", "netSales")).toEqual([]);
    expect(await staffActivityTimeline(1, staffId + 1, period, "visit", "visits")).toEqual([]);
    expect(await staffActivityTimeline(2, staffId, period, "visit", "visits")).toEqual([]);
  });

  it("accepts active managers and rejects cycles or managers outside the organization", async () => {
    const db = getDb();
    const staff = await db.prepare(
      "INSERT INTO users (username, password_hash, display_name, role, active, created_at, organization_id) VALUES (?, 'x:y', ?, 'field_rep', 1, '2026-11-20', 1)",
    ).run("staff-reporting", "همکار");
    const manager = await db.prepare(
      "INSERT INTO users (username, password_hash, display_name, role, active, created_at, organization_id, direct_manager_id) VALUES (?, 'x:y', ?, 'group_manager', 1, '2026-11-20', 1, ?)",
    ).run("manager-reporting", "مدیر", Number(staff.lastInsertRowid));
    const staffId = Number(staff.lastInsertRowid);
    const managerId = Number(manager.lastInsertRowid);
    expect(await canAssignDirectManager(1, staffId, managerId)).toBe(false);
    expect(await canAssignDirectManager(1, staffId, staffId)).toBe(false);
    expect(await canAssignDirectManager(2, staffId, managerId)).toBe(false);
    await db.prepare("UPDATE users SET direct_manager_id = NULL WHERE id = ?").run(managerId);
    expect(await canAssignDirectManager(1, staffId, managerId)).toBe(true);
  });
});
