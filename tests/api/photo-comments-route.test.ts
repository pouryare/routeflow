import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const testDbPath = path.join(os.tmpdir(), `rf-photo-comments-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";

const { getDb } = await import("@/lib/db");
const { GET, POST } = await import("@/app/api/photos/[id]/comments/route");
const { NextRequest } = await import("next/server");
const { createSessionToken, COOKIE_NAME } = await import("@/lib/auth");
let owner = 0, ownPhoto = 0, otherPhoto = 0;
const ctx = (id: number) => ({ params: Promise.resolve({ id: String(id) }) }) as never;
const cookie = () => `${COOKIE_NAME}=${createSessionToken({ uid: owner, role: "owner", gid: null, oid: 1, tv: 0, name: "مالک" })}`;
const get = (id: number) => GET(new NextRequest("http://localhost/x", { headers: { cookie: cookie() } }), ctx(id));
const post = (id: number, body: string, clientKey: string) => POST(new NextRequest("http://localhost/x", {
  method: "POST", headers: { cookie: cookie(), "Content-Type": "application/json" }, body: JSON.stringify({ body, clientKey }),
}), ctx(id));

beforeAll(async () => {
  const db = getDb();
  const now = new Date().toISOString();
  await db.prepare("INSERT INTO organizations (id, name, slug, created_at) VALUES (2, ?, ?, ?)").run("شرکت دیگر", "photo-other", now);
  owner = Number((await db.prepare("INSERT INTO users (username,password_hash,display_name,role,active,created_at,organization_id) VALUES (?,?,?,'owner',1,?,1)")
    .run("photo-owner", "x:y", "مالک", now)).lastInsertRowid);
  const customer = db.prepare("INSERT INTO customers (customer_code,business_name,synced_at,organization_id) VALUES (?, ?, ?, ?)");
  const own = Number((await customer.run("P1", "مشتری", now, 1)).lastInsertRowid);
  const other = Number((await customer.run("P2", "مشتری دیگر", now, 2)).lastInsertRowid);
  const photo = db.prepare("INSERT INTO photos (entity_type,entity_id,file_stem,taken_at,created_at) VALUES ('customer',?,?,?,?)");
  ownPhoto = Number((await photo.run(own, "photo-thread-own", now, now)).lastInsertRowid);
  otherPhoto = Number((await photo.run(other, "photo-thread-other", now, now)).lastInsertRowid);
});
afterAll(() => { for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${suffix}`, { force: true }); });

describe("photo comments", () => {
  it("saves a retry once and preserves plain text", async () => {
    expect((await post(ownPhoto, "سلام <b>دنیا</b>", "photo-key-123")).status).toBe(200);
    expect((await post(ownPhoto, "سلام <b>دنیا</b>", "photo-key-123")).status).toBe(200);
    const response = await get(ownPhoto);
    const data = await response.json();
    expect(data.comments).toHaveLength(1);
    expect(data.comments[0].body).toBe("سلام <b>دنیا</b>");
  });
  it("refuses another company's photo and anonymous requests", async () => {
    expect((await get(otherPhoto)).status).toBe(404);
    expect((await post(otherPhoto, "متن", "photo-key-456")).status).toBe(404);
    expect((await GET(new NextRequest("http://localhost/x"), ctx(ownPhoto))).status).toBe(401);
  });
});
