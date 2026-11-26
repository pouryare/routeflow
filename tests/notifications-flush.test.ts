import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const testDbPath = path.join(os.tmpdir(), `rf-notif-flush-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";
// Real VAPID keypair: web-push's setVapidDetails (called by configureWebPush) validates
// key length, so placeholder strings don't survive the config gate.
process.env.VAPID_PUBLIC_KEY = "BFWiwwb5DfLL_MysabPmu20nSz5q9FyiF50ojDhtf5tmLXmcwCX0da48WAAZDKF868kRHg6hNcRUHQIHyMb5maI";
process.env.VAPID_PRIVATE_KEY = "2bVFR1q4Om90wgUkI0Jmi5lfHPF_1WSM4qkpKuzJo50";
process.env.VAPID_SUBJECT = "mailto:x@x";
process.env.TELEGRAM_BOT_TOKEN = "t";

// The Bot API wrappers are the seam: a flush must never reach the network.
vi.mock("@/lib/telegram", () => ({
  telegramConfigured: () => true,
  sendTelegram: vi.fn(),
  editTelegram: vi.fn(),
}));

// Keep real VAPID validation while replacing the outbound transport.
vi.mock("web-push", async (importOriginal) => {
  const real = await importOriginal<typeof import("web-push")>();
  return { ...real, sendNotification: vi.fn<typeof real.sendNotification>() };
});

const { getDb } = await import("@/lib/db");
const { sendTelegram, editTelegram } = await import("@/lib/telegram");
const { webpush } = await import("@/lib/push");
const { flushNotifications } = await import("@/lib/repo/notifications");

const tgSend = vi.mocked(sendTelegram);
const tgEdit = vi.mocked(editTelegram);
const pushSend = vi.mocked(webpush.sendNotification);

afterAll(() => {
  for (const s of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${s}`, { force: true });
});

const ORG = 1;
const CHAT = "55384695";
const MIN = 60_000;
/** Every case is anchored here and moves in whole minutes, so the 2-min debounce and the
 *  10-min edit window are crossed deliberately rather than by wall-clock luck. */
const T0 = Date.parse("2026-03-01T10:00:00.000Z");
const at = (ms: number) => new Date(ms).toISOString();
/** The same Asia/Tehran HH:MM the flush computes. Pinned to the zone rather than mirroring
 *  `new Date()`'s default: a helper that copies whatever the implementation does cannot
 *  catch the implementation using the wrong clock. */
const hhmm = (ms: number) =>
  new Date(ms).toLocaleTimeString("en-GB", { hour12: false, timeZone: "Asia/Tehran" }).slice(0, 5);

const TITLE_A = "سفارش تأیید شد";
const TITLE_B = "تحویل ناموفق";

let uid = 0;

/** A pref row on both channels, so the cases do not ride on the catalogue defaults. */
async function routeLoud(typeCode: string): Promise<void> {
  const now = new Date().toISOString();
  for (const ch of ["push", "telegram"]) {
    await getDb()
      .prepare(
        "INSERT INTO notification_prefs (user_id, type_code, channel, enabled, updated_at) VALUES (?,?,?,1,?) ON CONFLICT (user_id, type_code, channel) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at"
      )
      .run(uid, typeCode, ch, now);
  }
}

async function addNotif(o: {
  type: string;
  group: string;
  title: string;
  body?: string | null;
  priority?: string;
  at: number;
}): Promise<number> {
  return Number(
    (await getDb()
      .prepare(
        `INSERT INTO notifications
           (organization_id, user_id, type_code, title_fa, body_fa, group_key, priority, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(ORG, uid, o.type, o.title, o.body ?? null, o.group, o.priority ?? "NORMAL", at(o.at))).lastInsertRowid
  );
}

async function connectPush(): Promise<number> {
  return Number(
    (await getDb()
      .prepare("INSERT INTO push_subscriptions (endpoint, p256dh, auth, created_at, user_id) VALUES (?,?,?,?,?)")
      .run("https://push.example/e1", "p", "a", new Date().toISOString(), uid)).lastInsertRowid
  );
}

async function setQuiet(channel: "push" | "telegram", start: string, end: string, criticalBreaks: 0 | 1): Promise<void> {
  await getDb()
    .prepare(
      `INSERT INTO notification_channels
         (user_id, channel, enabled, quiet_start, quiet_end, critical_breaks_quiet, updated_at)
       VALUES (?, ?, 1, ?, ?, ?, ?)
       ON CONFLICT (user_id, channel) DO UPDATE SET enabled = excluded.enabled, quiet_start = excluded.quiet_start,
         quiet_end = excluded.quiet_end, critical_breaks_quiet = excluded.critical_breaks_quiet, updated_at = excluded.updated_at`
    )
    .run(uid, channel, start, end, criticalBreaks, new Date().toISOString());
}

async function unflushed(col: "push_flushed_at" | "tg_flushed_at"): Promise<number> {
  return (await getDb().prepare(`SELECT COUNT(*) c FROM notifications WHERE ${col} IS NULL`).get() as { c: number }).c;
}
async function subCount(): Promise<number> {
  return (await getDb().prepare("SELECT COUNT(*) c FROM push_subscriptions").get() as { c: number }).c;
}
async function deliveries(): Promise<{ id: number; channel: string; flushed_at: string; notification_ids_json: string; provider_ref: string | null; target: string | null }[]> {
  return await getDb()
    .prepare("SELECT id, channel, flushed_at, notification_ids_json, provider_ref, target FROM notification_deliveries ORDER BY id")
    .all() as { id: number; channel: string; flushed_at: string; notification_ids_json: string; provider_ref: string | null; target: string | null }[];
}

beforeEach(async () => {
  const db = getDb();
  await db.exec(
    "PRAGMA foreign_keys=OFF; DELETE FROM users WHERE id>0; DELETE FROM notifications; DELETE FROM notification_prefs; DELETE FROM notification_channels; DELETE FROM notification_deliveries; DELETE FROM push_subscriptions; PRAGMA foreign_keys=ON;"
  );
  uid = Number(
    (await db
      .prepare(
        "INSERT INTO users (username, password_hash, display_name, role, active, created_at, organization_id) VALUES (?, 'x:y', 'ک', 'phone_sales', 1, ?, 1)"
      )
      .run(`u${Date.now()}${Math.random().toString(36).slice(2)}`, new Date().toISOString())).lastInsertRowid
  );
  await db.prepare("UPDATE users SET telegram_chat_id = ? WHERE id = ?").run(CHAT, uid);
  for (const t of ["order.confirmed", "delivery.failed", "task.escalated"]) await routeLoud(t);

  vi.clearAllMocks();
  tgSend.mockResolvedValue({ message_id: 777 });
  tgEdit.mockResolvedValue(true);
  pushSend.mockResolvedValue({ statusCode: 201, body: "", headers: {} });
});

describe("flushNotifications", () => {
  it("debounces a fresh burst, then flushes it as one message", async () => {
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await addNotif({ type: "delivery.failed", group: "order:2", title: TITLE_B, at: T0 });

    const early = await flushNotifications(ORG, at(T0 + 30_000));
    expect(early).toEqual({ sent: 0, edited: 0, held: 0 });
    expect(tgSend).not.toHaveBeenCalled();
    expect(await unflushed("tg_flushed_at")).toBe(2);

    const late = await flushNotifications(ORG, at(T0 + 3 * MIN));
    expect(late).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(tgSend.mock.calls[0][0]).toBe(CHAT);
    const text = tgSend.mock.calls[0][1];
    expect(text).toContain(TITLE_A);
    expect(text).toContain(TITLE_B);
    expect(await unflushed("tg_flushed_at")).toBe(0);

    const d = await deliveries();
    expect(d.length).toBe(1);
    expect(d[0]).toMatchObject({ channel: "telegram", provider_ref: "777", target: CHAT, flushed_at: at(T0 + 3 * MIN) });
  });

  it("bundles by group_key into one digest: counts, ` · ` join, and the 4-group cap", async () => {
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await addNotif({ type: "delivery.failed", group: "order:2", title: TITLE_B, body: "سفارش ب", at: T0 });
    for (const g of ["order:3", "order:4", "order:5", "order:6"]) {
      await addNotif({ type: "delivery.failed", group: g, title: TITLE_B, at: T0 });
    }

    const r = await flushNotifications(ORG, at(T0 + 3 * MIN));
    expect(r).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(tgSend).toHaveBeenCalledTimes(1);
    // 6 groups -> the first 4 lines, then the overflow tail. A group of 2 leads with «۲ »;
    // a group of 1 is its own title (+ « — body» when it has one).
    expect(tgSend.mock.calls[0][1]).toBe(
      `۲ ${TITLE_A} · ${TITLE_B} — سفارش ب · ${TITLE_B} · ${TITLE_B} · و ۲ مورد دیگر`
    );
  });

  it("edits the last message in place inside the edit window and unions the ids", async () => {
    const a = await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await flushNotifications(ORG, at(T0 + 3 * MIN));
    expect(tgSend).toHaveBeenCalledTimes(1);

    const b = await addNotif({ type: "delivery.failed", group: "order:2", title: TITLE_B, at: T0 + 3 * MIN });
    const r = await flushNotifications(ORG, at(T0 + 8 * MIN));

    expect(r).toEqual({ sent: 0, edited: 1, held: 0 });
    expect(tgSend).toHaveBeenCalledTimes(1); // no second fresh send
    expect(tgEdit).toHaveBeenCalledTimes(1);
    expect(tgEdit.mock.calls[0][0]).toBe(CHAT);
    expect(tgEdit.mock.calls[0][1]).toBe(777);
    expect(tgEdit.mock.calls[0][2]).toContain(TITLE_B);

    const d = await deliveries();
    expect(d.length).toBe(1); // updated, not appended
    expect((JSON.parse(d[0].notification_ids_json) as number[]).sort()).toEqual([a, b].sort());
    expect(d[0].flushed_at).toBe(at(T0 + 8 * MIN));
    expect(await unflushed("tg_flushed_at")).toBe(0);
  });

  it("sends a fresh message once the last delivery is older than the edit window", async () => {
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await flushNotifications(ORG, at(T0 + 3 * MIN));

    await addNotif({ type: "delivery.failed", group: "order:2", title: TITLE_B, at: T0 + 3 * MIN });
    const r = await flushNotifications(ORG, at(T0 + 14 * MIN)); // 11 min after the delivery row

    expect(r).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(tgEdit).not.toHaveBeenCalled();
    expect(tgSend).toHaveBeenCalledTimes(2);
    expect((await deliveries()).length).toBe(2);
  });

  it("holds a batch during quiet hours and releases it after quiet_end", async () => {
    const T = T0 + 3 * MIN;
    await setQuiet("telegram", hhmm(T - 60 * MIN), hhmm(T + 60 * MIN), 1);
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await addNotif({ type: "delivery.failed", group: "order:2", title: TITLE_B, at: T0 });

    const quiet = await flushNotifications(ORG, at(T));
    expect(quiet).toEqual({ sent: 0, edited: 0, held: 2 });
    expect(tgSend).not.toHaveBeenCalled();
    expect(await unflushed("tg_flushed_at")).toBe(2);
    expect((await deliveries()).length).toBe(0);

    const released = await flushNotifications(ORG, at(T + 120 * MIN));
    expect(released).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(await unflushed("tg_flushed_at")).toBe(0);
  });

  it("lets a CRITICAL row break quiet hours, but only when critical_breaks_quiet is on", async () => {
    const T = T0 + 3 * MIN;
    await setQuiet("telegram", hhmm(T - 60 * MIN), hhmm(T + 60 * MIN), 1);
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });
    await addNotif({ type: "task.escalated", group: "task:9", title: "کار فوری", priority: "CRITICAL", at: T0 });

    const r = await flushNotifications(ORG, at(T));
    expect(r).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(await unflushed("tg_flushed_at")).toBe(0);

    // Same window, same CRITICAL priority, but the escape hatch switched off -> held.
    await setQuiet("telegram", hhmm(T - 60 * MIN), hhmm(T + 60 * MIN), 0);
    await addNotif({ type: "task.escalated", group: "task:10", title: "کار فوری", priority: "CRITICAL", at: T });
    const held = await flushNotifications(ORG, at(T + 3 * MIN));
    expect(held).toEqual({ sent: 0, edited: 0, held: 1 });
    expect(tgSend).toHaveBeenCalledTimes(1);
    expect(await unflushed("tg_flushed_at")).toBe(1);
  });

  it("deletes a subscription on a 410 and leaves push_flushed_at NULL", async () => {
    await connectPush();
    pushSend.mockRejectedValue(Object.assign(new Error("gone"), { statusCode: 410 }));
    await addNotif({ type: "delivery.failed", group: "order:1", title: TITLE_B, at: T0 });

    const r = await flushNotifications(ORG, at(T0 + 3 * MIN));

    expect(pushSend).toHaveBeenCalledTimes(1);
    expect(pushSend.mock.calls[0][0]).toEqual({
      endpoint: "https://push.example/e1",
      keys: { p256dh: "p", auth: "a" },
    });
    expect(JSON.parse(String(pushSend.mock.calls[0][1]))).toMatchObject({
      tag: "meridian-digest",
      url: "/notifications",
      body: TITLE_B,
    });
    expect(await subCount()).toBe(0); // the dead endpoint is gone
    expect(await unflushed("push_flushed_at")).toBe(1); // nothing landed on push
    expect((await deliveries()).every((d) => d.channel !== "push")).toBe(true);
    // telegram is independent and still went out
    expect(r).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(await unflushed("tg_flushed_at")).toBe(0);
  });

  it("stamps flushed_at per channel: telegram connected, push not", async () => {
    await addNotif({ type: "order.confirmed", group: "order:1", title: TITLE_A, at: T0 });

    const r = await flushNotifications(ORG, at(T0 + 3 * MIN));

    expect(r).toEqual({ sent: 1, edited: 0, held: 0 });
    expect(pushSend).not.toHaveBeenCalled();
    expect(await unflushed("push_flushed_at")).toBe(1);
    expect(await unflushed("tg_flushed_at")).toBe(0);
    expect((await deliveries()).map((d) => d.channel)).toEqual(["telegram"]);
  });
});
