import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const testDbPath = path.join(os.tmpdir(), `coverage-test-mapkeys-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret-mapkeys";

const { getDb } = await import("@/lib/db");
const { createSessionToken, COOKIE_NAME } = await import("@/lib/auth");
const { NextRequest } = await import("next/server");

afterAll(() => {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${suffix}`, { force: true });
  delete process.env.ROUTEFLOW_STADIA_API_KEY;
  delete process.env.CONTACT_EMAIL;
});

type ReqInit = NonNullable<ConstructorParameters<typeof NextRequest>[1]>;

let ownerId = 0;
let plainOwnerId = 0;

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  const u = db.prepare(
    "INSERT INTO users (username, password_hash, display_name, role, group_id, active, created_at, organization_id) VALUES (?, ?, ?, ?, ?, 1, ?, 1)"
  );
  ownerId = Number((await u.run("platform", "x:y", "مالک سامانه", "platform_owner", null, now)).lastInsertRowid);
  // A company owner (not platform): the session role comes from this DB row, so the
  // refusal tests must mint tokens for this user, not just claim a different role.
  plainOwnerId = Number((await u.run("company-owner", "x:y", "مدیر شرکت", "owner", null, now)).lastInsertRowid);
});

function as(role: string, url: string, init: ReqInit = {}) {
  const uid = role === "platform_owner" ? ownerId : plainOwnerId;
  const token = createSessionToken({ uid, role: role as never, gid: null, oid: 1, tv: 0, name: "t" });
  return new NextRequest(url, { ...init, headers: { ...(init.headers ?? {}), cookie: `${COOKIE_NAME}=${token}` } });
}

const json = (method: string, payload: unknown): ReqInit =>
  ({ method, body: JSON.stringify(payload), headers: { "Content-Type": "application/json" } });

const { GET, POST, DELETE } = await import("@/app/api/admin/map/keys/route");
const { POST: testKey } = await import("@/app/api/admin/map/keys/test/route");
const KEYS_URL = "http://localhost/api/admin/map/keys";
const TEST_URL = "http://localhost/api/admin/map/keys/test";

type KeysBody = {
  ok: boolean;
  error?: string;
  keys?: Record<string, { configured: boolean; source: string; last4: string | null }>;
  contactEmail?: string | null;
  alive?: boolean;
};

const body = async (res: Response): Promise<KeysBody> => (await res.json()) as KeysBody;

describe("GET /api/admin/map/keys", () => {
  it("refuses non-platform-owners", async () => {
    const res = await GET(as("owner", KEYS_URL));
    expect(res.status).toBe(403);
  });

  it("reports nothing configured on a fresh install", async () => {
    delete process.env.ROUTEFLOW_STADIA_API_KEY;
    const res = await GET(as("platform_owner", KEYS_URL));
    expect(res.status).toBe(200);
    const j = await body(res);
    expect(j.keys?.stadia).toMatchObject({ configured: false, source: "none", last4: null });
    expect(j.keys?.protomaps.source).toBe("none");
  });

  it("reports the env copy as the source when only env is set", async () => {
    process.env.ROUTEFLOW_STADIA_API_KEY = "env-stadia-key-1234";
    const j = await body(await GET(as("platform_owner", KEYS_URL)));
    expect(j.keys?.stadia).toMatchObject({ configured: true, source: "env", last4: "1234" });
    delete process.env.ROUTEFLOW_STADIA_API_KEY;
  });
});

describe("POST /api/admin/map/keys", () => {
  it("rejects invalid values without writing a row", async () => {
    for (const value of ["short", "has space in it", 42, null]) {
      const res = await POST(as("platform_owner", KEYS_URL, json("POST", { slot: "stadia", value })));
      expect(res.status, String(value)).toBe(400);
    }
    const res = await POST(as("platform_owner", KEYS_URL, json("POST", { slot: "bogus", value: "valid-key-1234" })));
    expect(res.status).toBe(400);
    const row = await getDb().prepare("SELECT 1 FROM platform_secrets WHERE key = 'map_stadia_key'").get();
    expect(row).toBeUndefined();
  });

  it("seals a valid key and reports only the masked state", async () => {
    const plain = "fc88-secret-stadia-key-90d0";
    const res = await POST(as("platform_owner", KEYS_URL, json("POST", { slot: "stadia", value: plain })));
    const j = await body(res);
    expect(res.status).toBe(200);
    expect(j.keys?.stadia).toMatchObject({ configured: true, source: "db", last4: "90d0" });
    expect(JSON.stringify(j)).not.toContain(plain);

    const row = (await getDb()
      .prepare("SELECT sealed, last4, updated_by FROM platform_secrets WHERE key = 'map_stadia_key'")
      .get()) as { sealed: string; last4: string; updated_by: number };
    expect(row.last4).toBe("90d0");
    expect(row.updated_by).toBe(ownerId);
    expect(row.sealed).not.toContain(plain);

    const { mapKeyValues } = await import("@/lib/repo/mapKeys");
    expect(await mapKeyValues().then((v) => v.stadia)).toBe(plain);
  });

  it("panel value wins over env, and clearing falls back to env", async () => {
    process.env.ROUTEFLOW_STADIA_API_KEY = "env-key-7777";
    const { mapKeyValues } = await import("@/lib/repo/mapKeys");
    expect(await mapKeyValues().then((v) => v.stadia)).toBe("fc88-secret-stadia-key-90d0"); // panel first

    const res = await DELETE(as("platform_owner", KEYS_URL, json("DELETE", { slot: "stadia" })));
    expect(res.status).toBe(200);
    const j = await body(res);
    expect(j.keys?.stadia).toMatchObject({ configured: true, source: "env", last4: "7777" });
    expect(await mapKeyValues().then((v) => v.stadia)).toBe("env-key-7777");
    delete process.env.ROUTEFLOW_STADIA_API_KEY;
  });

  it("clearing with nothing left reports unconfigured", async () => {
    const j = await body(await GET(as("platform_owner", KEYS_URL)));
    expect(j.keys?.stadia.source).toBe("none");
  });
});

describe("broken seal (master secret changed)", () => {
  it("reports source 'broken' and the resolver falls back to env", async () => {
    const db = getDb();
    await db
      .prepare("INSERT INTO platform_secrets (key, sealed, last4, updated_by) VALUES ('map_stadia_key', 'not-a-real-seal', 'zzzz', ?) ON CONFLICT (key) DO UPDATE SET sealed = excluded.sealed, last4 = excluded.last4")
      .run(ownerId);
    process.env.ROUTEFLOW_STADIA_API_KEY = "env-fallback-5555";
    const j = await body(await GET(as("platform_owner", KEYS_URL)));
    expect(j.keys?.stadia).toMatchObject({ configured: true, source: "env", last4: "5555" });
    const { mapKeyValues } = await import("@/lib/repo/mapKeys");
    expect(await mapKeyValues().then((v) => v.stadia)).toBe("env-fallback-5555");
    delete process.env.ROUTEFLOW_STADIA_API_KEY;
    const j2 = await body(await GET(as("platform_owner", KEYS_URL)));
    expect(j2.keys?.stadia).toMatchObject({ configured: false, source: "broken" });
  });
});

describe("POST /api/admin/map/keys/test", () => {
  it("answers alive only for a real PNG tile and never echoes the body", async () => {
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
    vi.stubGlobal("fetch", vi.fn(async () =>
      new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } })));
    const ok = await body(await testKey(as("platform_owner", TEST_URL, json("POST", { slot: "stadia", value: "candidate-key-1234" }))));
    expect(ok).toMatchObject({ ok: true, alive: true });

    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 401 })));
    const dead = await body(await testKey(as("platform_owner", TEST_URL, json("POST", { slot: "stadia", value: "candidate-key-1234" }))));
    expect(dead).toMatchObject({ ok: true, alive: false });
    expect(JSON.stringify(dead)).not.toContain("nope");
    vi.unstubAllGlobals();
  });

  it("refuses non-platform-owners", async () => {
    const res = await testKey(as("owner", TEST_URL, json("POST", { slot: "stadia", value: "candidate-key-1234" })));
    expect(res.status).toBe(403);
  });
});
