/** The two keyed map services' API keys, managed by the platform owner from «مدیریت نقشهٔ پایه».
 *
 *  Storage: sealed rows in platform_secrets (lib/auth.ts sealSecret, purpose 'map-keys'),
 *  the same lock TOTP secrets and storage passwords use. The panel value wins over the
 *  server env var (ROUTEFLOW_PROTOMAPS_API_KEY / ROUTEFLOW_STADIA_API_KEY, set with
 *  `routeflow secrets set`); clearing the panel value falls back to env. A sealed value
 *  that no longer opens (SESSION_SECRET rotated) reads as 'broken' for display and as
 *  absent for the resolver, so the map keeps the env/OSM fallback either way.
 *  Spec: docs/specs/map-api-keys-panel.md. */

import { openSecret, sealSecret } from "@/lib/auth";
import { getDb } from "@/lib/db";
import { withDbScope } from "@/lib/database/scope";

export type MapKeySlot = "protomaps" | "stadia";

const PURPOSE = "map-keys";
const ROW_KEY: Record<MapKeySlot, string> = {
  protomaps: "map_protomaps_key",
  stadia: "map_stadia_key",
};
const ENV_KEY: Record<MapKeySlot, string> = {
  protomaps: "ROUTEFLOW_PROTOMAPS_API_KEY",
  stadia: "ROUTEFLOW_STADIA_API_KEY",
};

export const isMapKeySlot = (v: unknown): v is MapKeySlot => v === "protomaps" || v === "stadia";

/** Shape check for a key about to be saved. Returns the trimmed key or a Persian error. */
export function checkMapKey(value: unknown): { ok: true; key: string } | { ok: false; error: string } {
  if (typeof value !== "string") return { ok: false, error: "کلید نامعتبر است" };
  const key = value.trim();
  if (key.length < 8 || key.length > 200 || /\s/.test(key) || /[\u0000-\u001f\u007f]/.test(key)) {
    return { ok: false, error: "کلید نامعتبر است" };
  }
  return { ok: true, key };
}

/** The env value for a slot (the server-drawer copy), or null. Internal: callers outside
 *  this module read the resolved value through mapKeyValues()/mapKeyState(). */
function envMapKey(slot: MapKeySlot): string | null {
  const v = process.env[ENV_KEY[slot]]?.trim();
  return v ? v : null;
}

interface KeyRow {
  key: string;
  sealed: string;
  last4: string;
  updated_by: number | null;
  updated_at: string;
}

const readRows = (): Promise<KeyRow[]> =>
  withDbScope("system", async () =>
    getDb()
      .prepare("SELECT key, sealed, last4, updated_by, updated_at FROM platform_secrets")
      .all()
  ) as unknown as Promise<KeyRow[]>;

const rowFor = (rows: KeyRow[], slot: MapKeySlot) => rows.find((r) => r.key === ROW_KEY[slot]);

/** The active key for a slot: panel value when it opens, else the env copy, else null. */
export async function mapKeyValue(slot: MapKeySlot): Promise<string | null> {
  const row = rowFor(await readRows().catch(() => []), slot);
  if (row) {
    const opened = openSecret(PURPOSE, row.sealed);
    if (opened) return opened;
  }
  return envMapKey(slot);
}

/** Both slots at once (settings resolution reads this once per tile request). */
export async function mapKeyValues(): Promise<Record<MapKeySlot, string | null>> {
  const rows = await readRows().catch(() => []);
  const pick = (slot: MapKeySlot): string | null => {
    const row = rowFor(rows, slot);
    if (row) {
      const opened = openSecret(PURPOSE, row.sealed);
      if (opened) return opened;
    }
    return envMapKey(slot);
  };
  return { protomaps: pick("protomaps"), stadia: pick("stadia") };
}

export type MapKeySource = "db" | "env" | "broken" | "none";

export interface MapKeyState {
  configured: boolean;
  source: MapKeySource;
  /** Last 4 characters for masked display; null when nothing is configured. */
  last4: string | null;
  updatedBy: number | null;
  updatedAt: string | null;
}

/** What the panel may show: source + masked hint only, never the value itself. */
export async function mapKeyState(): Promise<Record<MapKeySlot, MapKeyState>> {
  const rows = await readRows().catch(() => [] as KeyRow[]);
  const state = (slot: MapKeySlot): MapKeyState => {
    const row = rowFor(rows, slot);
    const env = envMapKey(slot);
    if (row) {
      const opened = openSecret(PURPOSE, row.sealed);
      if (opened) {
        return { configured: true, source: "db", last4: row.last4, updatedBy: row.updated_by, updatedAt: row.updated_at };
      }
      if (env) return { configured: true, source: "env", last4: env.slice(-4), updatedBy: null, updatedAt: row.updated_at };
      return { configured: false, source: "broken", last4: row.last4, updatedBy: row.updated_by, updatedAt: row.updated_at };
    }
    if (env) return { configured: true, source: "env", last4: env.slice(-4), updatedBy: null, updatedAt: null };
    return { configured: false, source: "none", last4: null, updatedBy: null, updatedAt: null };
  };
  return { protomaps: state("protomaps"), stadia: state("stadia") };
}

/** Seals and stores a validated key. The plain value never touches logs or responses. */
export async function saveMapKey(slot: MapKeySlot, plain: string, updatedBy: number): Promise<void> {
  await withDbScope("system", async () => {
    await getDb()
      .prepare(
        `INSERT INTO platform_secrets (key, sealed, last4, updated_by, updated_at)
         VALUES (?, ?, ?, ?, now())
         ON CONFLICT (key) DO UPDATE SET sealed = excluded.sealed, last4 = excluded.last4,
           updated_by = excluded.updated_by, updated_at = now()`
      )
      .run(ROW_KEY[slot], sealSecret(PURPOSE, plain), plain.slice(-4), updatedBy);
  });
}

/** Removes the panel value; the env copy (if any) resumes. Idempotent. */
export async function clearMapKey(slot: MapKeySlot): Promise<void> {
  await withDbScope("system", async () => {
    await getDb().prepare("DELETE FROM platform_secrets WHERE key = ?").run(ROW_KEY[slot]);
  });
}
