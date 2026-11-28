import { describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const testDbPath = path.join(
  os.tmpdir(),
  `rf-academy-repo-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";

const { getDb } = await import("@/lib/db");
const {
  objectionCardFor,
  listObjectionCards,
  upsertObjectionCard,
  academyManifest,
  markLessonDone,
  lessonProgress,
} = await import("@/lib/repo/academy");

afterAll(() => {
  for (const s of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${s}`, { force: true });
});

let uid = 0;

beforeEach(async () => {
  const db = getDb();
  await db.exec("DELETE FROM objection_cards WHERE organization_id IS NOT NULL; DELETE FROM lesson_progress; DELETE FROM users WHERE id>0;");
  await db.prepare("INSERT INTO organizations (id,name,slug,created_at) VALUES (2,'B','b',?) ON CONFLICT DO NOTHING").run(
    new Date().toISOString()
  );
  uid = Number(
    (await db.prepare("INSERT INTO users (username,password_hash,display_name,role,created_at,organization_id) VALUES ('a','x','م','phone_sales',?,1)").run(new Date().toISOString())).lastInsertRowid
  );
});

describe("academy repo", () => {
  it("objectionCardFor returns the starter for a known code", async () => {
    const c = await objectionCardFor(1, "PRICE_OBJECTION");
    expect(c?.script_fa).toContain("قیمت");
  });

  it("a tenant override wins over the starter", async () => {
    await upsertObjectionCard(1, { outcome_code: "PRICE_OBJECTION", title_fa: "خودمان", script_fa: "متن اختصاصی" });
    expect((await objectionCardFor(1, "PRICE_OBJECTION"))?.script_fa).toBe("متن اختصاصی");
    // org 2 still sees the default
    expect((await objectionCardFor(2, "PRICE_OBJECTION"))?.script_fa).toContain("قیمت");
  });

  it("a customer_type-specific card beats a generic one", async () => {
    await upsertObjectionCard(1, {
      outcome_code: "PRICE_OBJECTION",
      customer_type: "RESTAURANT",
      title_fa: "رستوران",
      script_fa: "برای رستوران",
    });
    expect((await objectionCardFor(1, "PRICE_OBJECTION", "RESTAURANT"))?.script_fa).toBe("برای رستوران");
    expect((await objectionCardFor(1, "PRICE_OBJECTION", "HOTEL"))?.customer_type).toBeNull();
  });

  it("markLessonDone is idempotent and lessonProgress reflects it", async () => {
    await markLessonDone(1, uid, "02-phone-sales");
    await markLessonDone(1, uid, "02-phone-sales");
    const p = await lessonProgress(1, uid);
    expect(p).toHaveLength(1);
    expect(p[0].lesson_slug).toBe("02-phone-sales");
    // Rows reach a Client Component on /learning/academy — must be plain objects.
    expect(Object.getPrototypeOf(p[0])).toBe(Object.prototype);
  });

  it("every shipped lesson in the manifest has a text file with a title, and slugs are unique", () => {
    const m = academyManifest();
    expect(m.length).toBeGreaterThanOrEqual(10);
    expect(new Set(m.map((x) => x.slug)).size).toBe(m.length);
    for (const x of m) {
      const text = fs.readFileSync(path.join(process.cwd(), "content", "academy", x.slug, "index.mdx"), "utf8");
      expect(text.startsWith("# "), x.slug).toBe(true);
    }
  });

  it("markLessonDone refuses a lesson that does not exist", async () => {
    await expect(markLessonDone(1, uid, "no-such-lesson")).rejects.toThrow();
    await expect(markLessonDone(1, uid, "c-99999")).rejects.toThrow();
  });

  it("listObjectionCards returns one row per (code, type)", async () => {
    const all = await listObjectionCards(1);
    expect(all.length).toBeGreaterThanOrEqual(8);
    expect(new Set(all.map((c) => c.outcome_code)).size).toBeGreaterThanOrEqual(8);
    // Same boundary crossing — every card must be a plain object, not a node:sqlite row.
    for (const c of all) expect(Object.getPrototypeOf(c)).toBe(Object.prototype);
  });
});
