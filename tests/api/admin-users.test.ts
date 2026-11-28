import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { Role } from "@/lib/roles";

const testDbPath = path.join(os.tmpdir(), `coverage-test-adminusers-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";

const { getDb } = await import("@/lib/db");
const { createSessionToken, COOKIE_NAME } = await import("@/lib/auth");
const { NextRequest } = await import("next/server");

afterAll(() => {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${suffix}`, { force: true });
});

// This file owns its fixtures: vitest gives every test file its own module registry, so
// the ids in tests/api/scoping.test.ts do not exist here.
type ReqInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>;

let west = 0, east = 0, ownerId = 0, eastMgrId = 0, foreignGroup = 0;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO organizations (id, name, slug, active, created_at) VALUES (2, 'other', 'other', 1, ?) ON CONFLICT DO NOTHING").run(now);
  // Stamped with their company: group lookups are tenant-scoped, so an unstamped row would be unreachable.
  const g = db.prepare("INSERT INTO groups (name, slug, active, created_at, organization_id) VALUES (?, ?, 1, ?, ?)");
  east = Number((await g.run("شرق", "east", now, 1)).lastInsertRowid);
  west = Number((await g.run("غرب", "west", now, 1)).lastInsertRowid);
  foreignGroup = Number((await g.run("بیگانه", "foreign", now, 2)).lastInsertRowid);

  // organization_id matters: the admin routes are tenant-scoped, and the session `as()`
  // mints carries oid 1. Production rows always have it (getDb backfills any NULL to 1 on
  // boot); a fixture that omits it would make every request 404 for the wrong reason.
  const u = db.prepare(
    "INSERT INTO users (username, password_hash, display_name, role, group_id, active, created_at, organization_id) VALUES (?, ?, ?, ?, ?, 1, ?, 1)"
  );
  ownerId = Number((await u.run("owner", "x:y", "مالک", "owner", null, now)).lastInsertRowid);
  eastMgrId = Number((await u.run("east-mgr", "x:y", "شرقی", "group_manager", east, now)).lastInsertRowid);
});

function as(userId: number, role: Role, gid: number | null, url: string, init: ReqInit = {}) {
  const token = createSessionToken({ uid: userId, role, gid, oid: 1, tv: 0, name: "t" });
  return new NextRequest(url, { ...init, headers: { ...(init.headers ?? {}), cookie: `${COOKIE_NAME}=${token}` } });
}

const { GET: listUsers, POST: createUser } = await import("@/app/api/admin/users/route");
const { PATCH: patchUser } = await import("@/app/api/admin/users/[id]/route");

const URL_NEW = "http://localhost/api/admin/users";
const json = (method: string, payload: unknown): ReqInit =>
  ({ method, body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } });

describe("POST /api/admin/users", () => {
  it("refuses a group that belongs to another company", async () => {
    const res = await createUser(as(ownerId, "owner", null, URL_NEW,
      json("POST", { username: "stray", password: "pw-123456", display_name: "x", role: "delivery_driver", group_id: foreignGroup })));
    expect(res.status).toBe(400);
    expect(await getDb().prepare("SELECT 1 FROM users WHERE username = 'stray'").get()).toBeUndefined();
  });

  it("creates an account with a role and a group", async () => {
    const res = await createUser(as(ownerId, "owner", null, URL_NEW,
      json("POST", { username: "newdrv", password: "pw-123456", display_name: "راننده نو", role: "delivery_driver", group_id: east, staff_code: "DRV2" })));
    expect(res.status).toBe(200);
    const row = await getDb().prepare("SELECT role, group_id, staff_code FROM users WHERE username = 'newdrv'")
      .get() as { role: string; group_id: number; staff_code: string };
    expect(row).toEqual({ role: "delivery_driver", group_id: east, staff_code: "DRV2" });
  });

  it("keeps all assigned groups for a driver and exposes them in the account list", async () => {
    const response = await createUser(as(ownerId, "owner", null, URL_NEW, json("POST", {
      username: "multi-driver", password: "pw-123456", display_name: "رانندهٔ دو گروه",
      roles: ["delivery_driver"], group_ids: [west, east],
    })));
    expect(response.status).toBe(200);
    const { id } = await response.json();
    const list = await listUsers(as(ownerId, "owner", null, URL_NEW));
    expect((await list.json()).users).toContainEqual(expect.objectContaining({
      id, group_id: west, additional_group_ids: [east],
    }));
    const { getSession, assignedGroupIds } = await import("@/lib/session");
    const session = await getSession(as(id, "delivery_driver", west, URL_NEW));
    expect(session?.groupId).toBe(west);
    expect(session && assignedGroupIds(session)).toEqual(expect.arrayContaining([west, east]));
  });

  it("audits a temporary secondary role and stops granting it after its Tehran end date", async () => {
    const { tehranTodayIso } = await import("@/lib/jalali");
    const { getSession } = await import("@/lib/session");
    const { auditHistory } = await import("@/lib/repo/auditLog");
    const response = await createUser(as(ownerId, "owner", null, URL_NEW, json("POST", {
      username: "temp-role", password: "pw-123456", display_name: "همکار موقت",
      roles: ["phone_sales"], group_ids: [east],
    })));
    expect(response.status).toBe(200);
    const { id } = await response.json();
    const url = `${URL_NEW}/${id}`;
    const ctx = { params: Promise.resolve({ id: String(id) }) };
    const end = tehranTodayIso();
    const payload = { roles: ["phone_sales", "shareholder"], role_ends: { shareholder: end }, reason: "جانشینی" };
    const primary = await patchUser(as(ownerId, "owner", null, url, json("PATCH", {
      ...payload, role_ends: { phone_sales: end },
    })), ctx);
    expect(primary.status).toBe(400);
    const saved = await patchUser(as(ownerId, "owner", null, url, json("PATCH", payload)), ctx);
    expect(saved.status).toBe(200);
    expect((await auditHistory(1, { table: "users", rowId: id })).flatMap((row) => row.lines)).toContain("دلیل تغییر دسترسی: جانشینی");

    const signed = createSessionToken({ uid: id, role: "shareholder", gid: east, oid: 1, tv: 1, name: "t" });
    const request = new NextRequest(url, { headers: { cookie: `${COOKIE_NAME}=${signed}` } });
    expect((await getSession(request))?.role).toBe("shareholder");
    await getDb().prepare("UPDATE user_roles SET ends_on = '2000-01-01'::date WHERE user_id = ? AND role = 'shareholder'").run(id);
    expect((await getSession(request))?.role).toBe("phone_sales");
  });

  it("stores a scrypt hash, never the password itself", async () => {
    await createUser(as(ownerId, "owner", null, URL_NEW,
      json("POST", { username: "hashme", password: "pw-abcdef", display_name: "هش", role: "delivery_driver", group_id: east })));
    const row = await getDb().prepare("SELECT password_hash FROM users WHERE username = 'hashme'").get() as { password_hash: string };
    expect(row.password_hash).not.toContain("pw-abcdef");
    expect(row.password_hash).toMatch(/^[0-9a-f]{32}:[0-9a-f]+$/);
  });

  it("rejects a role outside the three known values with 400", async () => {
    const res = await createUser(as(ownerId, "owner", null, URL_NEW,
      json("POST", { username: "root", password: "pw-123456", display_name: "ریشه", role: "superuser" })));
    expect(res.status).toBe(400);
  });

  it("requires a group for a group_manager and a driver", async () => {
    // An owner is unscoped by design. A non-owner with no group can reach nothing at all
    // (scopeGroupIds returns []), so creating one is a bug, not a valid state.
    for (const role of ["group_manager", "delivery_driver"]) {
      const res = await createUser(as(ownerId, "owner", null, URL_NEW,
        json("POST", { username: `no-group-${role}`, password: "pw-123456", display_name: "بی‌گروه", role })));
      expect(res.status).toBe(400);
    }
    const ownerRes = await createUser(as(ownerId, "owner", null, URL_NEW,
      json("POST", { username: "second-owner", password: "pw-123456", display_name: "مالک دوم", role: "owner" })));
    expect(ownerRes.status).toBe(200);
  });

  it("rejects a duplicate username with 409", async () => {
    const res = await createUser(as(ownerId, "owner", null, URL_NEW,
      json("POST", { username: "newdrv", password: "pw-123456", display_name: "تکراری", role: "delivery_driver", group_id: east })));
    expect(res.status).toBe(409);
  });

  it("refuses a non-owner with 403", async () => {
    const res = await createUser(as(eastMgrId, "group_manager", east, URL_NEW,
      json("POST", { username: "sneaky", password: "pw-123456", display_name: "نفوذی", role: "delivery_driver", group_id: east })));
    expect(res.status).toBe(403);
  });
});

describe("PATCH /api/admin/users/[id]", () => {
  async function versionOf(username: string): Promise<number> {
    return (await getDb().prepare("SELECT token_version FROM users WHERE username = ?").get(username) as { token_version: number }).token_version;
  }

  it("creates, lists, switches and replaces multiple roles for the same account", async () => {
    const res = await createUser(as(ownerId, "owner", null, URL_NEW, json("POST", {
      username: "board-sales", password: "pw-123456", display_name: "عضو و فروشنده",
      roles: ["phone_sales", "shareholder", "phone_sales"], group_ids: [east],
    })));
    expect(res.status).toBe(200);
    const { id } = await res.json();
    const listed = await listUsers(as(ownerId, "owner", null, URL_NEW));
    expect((await listed.json()).users).toContainEqual(expect.objectContaining({
      id, role: "phone_sales", roles: ["phone_sales", "shareholder"], group_id: east,
    }));

    const { getSession } = await import("@/lib/session");
    const req = as(id, "phone_sales", east, "http://localhost/api/me/role",
      json("POST", { role: "shareholder" }));
    expect((await getSession(req))?.groupId).toBe(east);
    const { POST: switchRole } = await import("@/app/api/me/role/route");
    const switched = await switchRole(req);
    expect(switched.status).toBe(200);
    const cookie = switched.cookies.get(COOKIE_NAME)?.value;
    const boardRequest = new NextRequest("http://localhost/my-share", { headers: { cookie: `${COOKIE_NAME}=${cookie}` } });
    expect(await getSession(boardRequest)).toMatchObject({ role: "shareholder", groupId: null, organizationId: 1 });

    const updated = await patchUser(as(ownerId, "owner", null, `${URL_NEW}/${id}`,
      json("PATCH", { roles: ["shareholder"], group_ids: [] })), { params: Promise.resolve({ id: String(id) }) });
    expect(updated.status).toBe(200);
    const after = await listUsers(as(ownerId, "owner", null, URL_NEW));
    expect((await after.json()).users).toContainEqual(expect.objectContaining({
      id, role: "shareholder", roles: ["shareholder"], group_id: null,
    }));
    expect(await getSession(boardRequest)).toBeNull();
  });

  it("creates a board-only account without a group and refuses protected role assignments", async () => {
    const account = { username: "board-only", password: "pw-123456", display_name: "عضو هیئت‌مدیره" };
    for (const roles of [[], ["shareholder", "platform_owner"], ["shareholder", "no-such-role"]]) {
      expect((await createUser(as(ownerId, "owner", null, URL_NEW, json("POST", { ...account, roles })))).status).toBe(400);
    }
    expect((await createUser(as(ownerId, "owner", null, URL_NEW, json("POST", {
      ...account, roles: ["shareholder"],
    })))).status).toBe(200);
  });

  it("resets a password and bumps token_version", async () => {
    const id = (await getDb().prepare("SELECT id FROM users WHERE username = 'newdrv'").get() as { id: number }).id;
    const before = await versionOf("newdrv");
    const res = await patchUser(
      as(ownerId, "owner", null, `${URL_NEW}/${id}`, json("PATCH", { password: "pw-fresh-1" })),
      { params: Promise.resolve({ id: String(id) }) } as never
    );
    expect(res.status).toBe(200);
    // The bump is the point: without it, a session issued before the reset stays valid
    // for up to 30 days, so resetting a password would not actually lock anyone out.
    expect(await versionOf("newdrv")).toBe(before + 1);
  });

  it("bumps token_version when deactivating", async () => {
    const id = (await getDb().prepare("SELECT id FROM users WHERE username = 'hashme'").get() as { id: number }).id;
    const before = await versionOf("hashme");
    await patchUser(
      as(ownerId, "owner", null, `${URL_NEW}/${id}`, json("PATCH", { active: false })),
      { params: Promise.resolve({ id: String(id) }) } as never
    );
    expect(await versionOf("hashme")).toBe(before + 1);
  });

  it("refuses to demote the last remaining owner", async () => {
    const db = getDb();
    await db.prepare("UPDATE users SET role = 'delivery_driver', group_id = ? WHERE username = 'second-owner'").run(east);
    const owners = await db.prepare("SELECT id FROM users WHERE role = 'owner' AND active = 1").all() as unknown as { id: number }[];
    expect(owners).toHaveLength(1);
    const res = await patchUser(
      as(ownerId, "owner", null, `${URL_NEW}/${owners[0].id}`, json("PATCH", { role: "group_manager", group_id: east })),
      { params: Promise.resolve({ id: String(owners[0].id) }) } as never
    );
    // Otherwise the app ends up with nobody who can administer it, and the only way back
    // is scripts/create-user.mjs over SSH.
    expect(res.status).toBe(409);
  });
});
