/** Basemap tile policy: the platform owner's runtime switches, persisted in platform_settings
 *  (db/migrations/1762800000000_company-domains.sql) and seeded from the environment.
 *
 *  Keys are prefixed map_ and share the table's 200-char value limit, so every value is validated
 *  before it is saved. Reads run on the tile route (no session), so callers wrap them in
 *  withDbScope("system").
 *
 *  Downloaded provinces are NOT stored here (the value limit is 200 chars): the on-disk
 *  archives plus their `.ver` sidecars are the source of truth. lib/mapArchives.ts reads them. */

import path from "node:path";
import { getDb } from "@/lib/db";
import { withDbScope } from "@/lib/database/scope";
import { DEFAULT_PROVIDER, isProviderId, type ProviderId } from "@/lib/mapProviders";
import { mapKeyValues } from "./mapKeys";

type MapMode = "online-first" | "local-first";

/** The policy the resolver and refresher read. Every field has an environment default. */
export interface MapSettings {
  mode: MapMode;
  /** Which provider the owner has chosen. No free-text URL. */
  provider: ProviderId;
  /** Online /z/x/y tile URL template; required for the online path. */
  onlineTiles: string;
  /** Local archive path read by readTile() (the combined/primary archive). */
  tilesPath: string;
  maxzoom: number;
  /** Sealed panel key when set, else the env copy, else null (lib/repo/mapKeys.ts).
   *  Not a platform_settings value: too secret and too long for that table. */
  protomapsKey: string | null;
  stadiaKey: string | null;
}

/** The documented local archive location, resolved against cwd the same way lib/mapTiles.ts and
 *  scripts/refresh-basemap.mjs do, so all three agree on one file. */
export const DEFAULT_TILES_PATH =
  process.env.ROUTEFLOW_MAP_TILES ?? path.join(process.cwd(), "data", "map", "basemap.pmtiles");

/** Where per-province archives live: data/map/provinces/<id>.pmtiles + <id>.pmtiles.ver. */
export const PROVINCES_DIR = path.join(path.dirname(DEFAULT_TILES_PATH), "provinces");

const DEFAULTS: MapSettings = {
  mode: "online-first",
  provider: DEFAULT_PROVIDER,
  onlineTiles: "",
  tilesPath: DEFAULT_TILES_PATH,
  maxzoom: 15,
  protomapsKey: null,
  stadiaKey: null,
};

const MAX = 200; // platform_settings.value is CHECK (length(value) <= 200)

function env(key: string): string | undefined {
  const v = process.env[key];
  return v === undefined || v.trim() === "" ? undefined : v.trim();
}

/** Throws when a value cannot be stored or would break the resolver/refresher. */
function check(field: string, value: string): string {
  const v = value.trim();
  if (v.length > MAX) throw new Error(`${field} is longer than ${MAX} characters`);
  return v;
}

function validate(s: MapSettings): MapSettings {
  if (s.mode !== "online-first" && s.mode !== "local-first") throw new Error("mode must be online-first or local-first");
  if (!isProviderId(s.provider)) throw new Error("provider must be openfreemap, versatiles, or protomaps");
  const maxzoom = Number(s.maxzoom);
  if (!Number.isInteger(maxzoom) || maxzoom < 0 || maxzoom > 30) throw new Error("maxzoom must be a whole number 0–30");
  if (s.onlineTiles && !/^https?:\/\//.test(s.onlineTiles)) throw new Error("online tiles must be an http(s) URL");
  return {
    mode: s.mode,
    provider: s.provider,
    onlineTiles: check("online tiles", s.onlineTiles),
    tilesPath: check("tiles path", s.tilesPath),
    maxzoom,
    // Keys are not validated/persisted here; mapSettings() overlays the sealed
    // values after validation so a settings save can never wipe a panel key.
    protomapsKey: s.protomapsKey ?? null,
    stadiaKey: s.stadiaKey ?? null,
  };
}

/** The environment defaults, with the archive path resolved to the documented location. */
function envDefaults(): MapSettings {
  return validate({
    mode: (env("ROUTEFLOW_MAP_MODE") as MapMode | undefined) ?? DEFAULTS.mode,
    provider: (env("ROUTEFLOW_MAP_PROVIDER") as ProviderId | undefined) ?? DEFAULTS.provider,
    onlineTiles: env("ROUTEFLOW_MAP_ONLINE_TILES") ?? DEFAULTS.onlineTiles,
    tilesPath: env("ROUTEFLOW_MAP_TILES") ?? DEFAULTS.tilesPath,
    maxzoom: Number(env("ROUTEFLOW_MAP_MAXZOOM") ?? DEFAULTS.maxzoom),
    protomapsKey: null,
    stadiaKey: null,
  });
}

const KEYS: Record<"mode" | "provider" | "onlineTiles" | "tilesPath" | "maxzoom", string> = {
  mode: "map_mode",
  provider: "map_provider",
  onlineTiles: "map_online_tiles",
  tilesPath: "map_tiles_path",
  maxzoom: "map_maxzoom",
};

/** Saved value if present, else the environment default. Never throws for a bad stored value:
 *  a corrupt row falls back to the default rather than taking the map down. */
/** The sealed panel keys (env fallback inside), overlaid last so a corrupt
 *  platform_settings row or a settings save can never drop a configured key. */
async function withKeys(s: MapSettings): Promise<MapSettings> {
  const keys = await mapKeyValues().catch(() => ({ protomaps: null, stadia: null }));
  return { ...s, protomapsKey: keys.protomaps, stadiaKey: keys.stadia };
}

export async function mapSettings(): Promise<MapSettings> {
  const base = envDefaults();
  const rows = await withDbScope("system", () =>
    getDb().prepare(`SELECT key, value FROM platform_settings WHERE key LIKE 'map_%'`).all()
  ) as { key: string; value: string }[];
  const saved = new Map(rows.map((r) => [r.key, r.value]));
  try {
    return await withKeys(validate({
      mode: (saved.get(KEYS.mode) as MapMode | undefined) ?? base.mode,
      provider: (saved.get(KEYS.provider) as ProviderId | undefined) ?? base.provider,
      onlineTiles: saved.get(KEYS.onlineTiles) ?? base.onlineTiles,
      tilesPath: saved.get(KEYS.tilesPath) ?? base.tilesPath,
      maxzoom: Number(saved.get(KEYS.maxzoom) ?? base.maxzoom),
      protomapsKey: base.protomapsKey,
      stadiaKey: base.stadiaKey,
    }));
  } catch {
    return withKeys(base);
  }
}

/** Persist a validated patch. Throws on an invalid value so the route can answer 400. */
export async function saveMapSettings(patch: Partial<Record<keyof MapSettings, unknown>>): Promise<MapSettings> {
  // Panel keys are never writable through settings: strip them so a patch (or a
  // hostile client) cannot plant or wipe a sealed key via this route.
  const { protomapsKey: _p, stadiaKey: _s, ...safePatch } = patch;
  const next = validate({ ...(await mapSettings()), ...safePatch } as MapSettings);
  await withDbScope("system", async () => {
    for (const field of Object.keys(KEYS) as (keyof typeof KEYS)[]) {
      const value = String(next[field]);
      await getDb()
        .prepare("INSERT INTO platform_settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value")
        .run(KEYS[field], value);
    }
  });
  return next;
}