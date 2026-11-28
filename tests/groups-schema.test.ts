import { describe, it, expect, beforeAll, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { tableInfo } from "./helpers/schema";

const testDbPath = path.join(os.tmpdir(), `coverage-test-groups-${Date.now()}-${Math.random().toString(36).slice(2)}.db`);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";

const { getDb, dbReady } = await import("@/lib/db");

afterAll(() => {
  for (const suffix of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${suffix}`, { force: true });
});

beforeAll(async () => {
  await dbReady();
});

async function cols(table: string): Promise<string[]> {
  return (await tableInfo(table) as unknown as { name: string }[]).map((c) => c.name);
}

describe("groups schema", () => {
  it("creates a groups table with the expected columns", async () => {
    // organization_id joined the list when the app became multi-tenant.
    expect((await cols("groups")).sort()).toEqual(
      // assign_mode and last_assigned_user_id: how a lead with no owner is handed out (S6).
      ["active", "assign_mode", "color", "created_at", "id", "last_assigned_user_id", "name", "organization_id", "slug"].sort()
    );
  });

  it("requires group names and slugs to be unique within one organisation", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    // organization_id stamped explicitly: the constraint this asserts is now
    // (organization_id, name), and two NULL organisations are not equal to each other
    // under SQLite's own uniqueness rules, so an unstamped insert would never collide.
    await db.prepare("INSERT INTO groups (name, slug, color, active, created_at, organization_id) VALUES (?, ?, ?, 1, ?, 1)")
      .run("گروه شرق", "east", "#2DE0E6", now);
    await expect((async () =>
      await db.prepare("INSERT INTO groups (name, slug, color, active, created_at, organization_id) VALUES (?, ?, ?, 1, ?, 1)")
        .run("گروه شرق", "east-2", "#fff", now))()).rejects.toThrow();
  });
});

describe("users rebuild", () => {
  it("carries the new identity columns", async () => {
    expect((await cols("users")).sort()).toEqual(
      // organization_id joined the list when the app became multi-tenant: a user belongs
      // to exactly one company, and every scoping decision reads it off this row.
      // telegram_chat_id / telegram_link_nonce joined with the Phase 2 loud channels:
      // the bound chat and the one-shot deep-link nonce that binds it.
      // avatar_url is nullable and optional: most accounts have no photo, and the avatar
      // component falls back to initials rather than inventing a face for them.
      // must_change_password (F35) marks a password an owner chose, to be replaced at next sign-in.
      // leave_until / leave_reason: a person away (S23).
      // can_teach is the «مربی» permission an owner can give (Academy, AC3).
      // additional_group_ids stores secondary group assignments.
      // direct_manager_id stores the account’s optional reporting relationship.
      ["active", "additional_group_ids", "avatar_stem", "avatar_url", "can_teach", "created_at", "direct_manager_id", "display_name", "group_id", "id", "last_active_at", "leave_delegate_id", "leave_reason", "leave_until", "location_consent_at", "must_change_password", "organization_id", "password_hash", "phone", "prefs_json", "role", "staff_code", "telegram_chat_id", "telegram_link_nonce", "token_version", "totp_enabled_at", "totp_last_step", "totp_secret", "username"].sort()
    );
  });

  it("rejects a role outside the three known values", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    await expect((async () =>
      await db.prepare("INSERT INTO users (username, password_hash, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)")
        .run("bad", "x:y", "Bad", "superuser", now))()).rejects.toThrow();
  });

  it("defaults active to 1 and token_version to 0", async () => {
    const db = getDb();
    const now = new Date().toISOString();
    await db.prepare("INSERT INTO users (username, password_hash, display_name, role, created_at) VALUES (?, ?, ?, ?, ?)")
      .run("driver1", "x:y", "یوسف", "delivery_driver", now);
    const row = await db.prepare("SELECT active, token_version FROM users WHERE username = 'driver1'").get() as {
      active: number; token_version: number;
    };
    expect(row.active).toBe(1);
    expect(row.token_version).toBe(0);
  });
});

describe("group_id columns", () => {
  it("adds group_id to districts and customers", async () => {
    expect(await cols("districts")).toContain("group_id");
    expect(await cols("customers")).toContain("group_id");
  });
});
