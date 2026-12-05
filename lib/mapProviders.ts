/** Basemap sources the platform owner chooses between, and how each one's newest build is
 *  resolved. No free-text URL: the owner picks a source, the server works out the latest
 *  version itself and verifies it really exists before use.
 *
 *  Two kinds of source, kept distinct on purpose (owner's decision):
 *   - ONLINE sources (OpenFreeMap, VersaTiles): a live /z/x/y endpoint the resolver fetches
 *     per tile. They are NOT PMTiles archives and cannot be cut per-province.
 *   - OFFLINE source (Protomaps): a clustered PMTiles planet. The server cuts the needed
 *     province bbox out of it with `pmtiles extract` (scripts/refresh-basemap.mjs), so the
 *     retained local archive is always available as the fallback — kept fresh by the
 *     refresh cron regardless of which ONLINE source is currently selected. */
export type ProviderId = "openfreemap" | "versatiles" | "protomaps";

/** Which kind of source a provider is. Online = live tiles; offline = extractable archive. */
export type ProviderKind = "online" | "offline";

export interface ProviderVersion {
  /** A stable identifier for the build, shown in the UI and stamped beside the archive. */
  version: string;
  /** The planet .pmtiles URL to extract from (offline), or the online base (online). */
  url: string;
}

export interface Provider {
  id: ProviderId;
  label: string;
  kind: ProviderKind;
  /** True when the planet file is clustered and so supports `pmtiles extract` bbox cuts.
   *  Only the offline source is clustered; online sources are live endpoints. */
  requiresClustered: boolean;
  /** Online /z/x/y PBF template for online-first mode, or "" for the offline archive. */
  tileTemplate: string;
  /** Resolve the newest build that actually exists, or null when none can be reached. */
  latest: () => Promise<ProviderVersion | null>;
}

const TIMEOUT_MS = 8000;

/** HEAD a URL, treating 200/206 as "exists". Returns the response or null. */
async function head(url: string): Promise<Response | null> {
  try {
    const res = await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok || res.status === 206 ? res : null;
  } catch {
    return null;
  }
}

/** The build date from a Last-Modified header, as YYYYMMDD, or null. */
function lastModifiedDate(res: Response): string | null {
  const lm = res.headers.get("last-modified");
  if (!lm) return null;
  const d = new Date(lm);
  if (Number.isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10).replace(/-/g, "");
}

/** OpenFreeMap (online): a single always-current endpoint. Its Last-Modified is the build
 *  date, which is the version we stamp and compare. */
async function openFreeMapLatest(): Promise<ProviderVersion | null> {
  const url = "https://tiles.openfreemap.org/planet/latest.pmtiles";
  const res = await head(url);
  if (!res) return null;
  return { version: lastModifiedDate(res) ?? "latest", url };
}

/** VersaTiles (online): a live /z/x/y endpoint. There is no static clustered PMTiles planet
 *  to HEAD, so the version is the current date (the cron keeps the offline fallback fresh
 *  regardless). An explicit ROUTEFLOW_VERSATILES_URL overrides the base. */
async function versaTilesLatest(): Promise<ProviderVersion | null> {
  const base = process.env.ROUTEFLOW_VERSATILES_URL?.trim() || "https://tiles.versatiles.org/tiles/osm";
  const res = await head(`${base}/{z}/{x}/{y}.pbf`.replace("{z}", "0").replace("{x}", "0").replace("{y}", "0"));
  const version = new Date().toISOString().slice(0, 10).replace(/-/g, "");
  return res ? { version, url: base } : null;
}

/** Protomaps (offline): the daily clustered PMTiles planet build at
 *  https://build.protomaps.com/YYYYMMDD.pmtiles (zoom 0–15, ODbL). An explicit
 *  ROUTEFLOW_OFFLINE_PLANET_URL overrides the host (e.g. a self-hosted clustered planet);
 *  otherwise we walk back from today to the newest dated build that exists (only ~a week is
 *  guaranteed kept). The date is the version we stamp and compare. */
async function protomapsLatest(): Promise<ProviderVersion | null> {
  const override = process.env.ROUTEFLOW_OFFLINE_PLANET_URL?.trim();
  if (override) {
    const res = await head(override);
    if (!res) return null;
    return { version: lastModifiedDate(res) ?? "latest", url: override };
  }
  const dayMs = 86_400_000;
  const now = Date.now();
  for (let back = 0; back < 8; back++) {
    const date = new Date(now - back * dayMs).toISOString().slice(0, 10).replace(/-/g, "");
    const url = `https://build.protomaps.com/${date}.pmtiles`;
    const res = await head(url);
    if (res) return { version: date, url };
  }
  return null;
}

export const PROVIDERS: Record<ProviderId, Provider> = {
  // ONLINE sources: live /z/x/y endpoints, used by the resolver in online-first mode.
  openfreemap: {
    id: "openfreemap",
    label: "OpenFreeMap",
    kind: "online",
    requiresClustered: false,
    tileTemplate: "https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf",
    latest: openFreeMapLatest,
  },
  versatiles: {
    id: "versatiles",
    label: "VersaTiles",
    kind: "online",
    requiresClustered: false,
    tileTemplate:
      process.env.ROUTEFLOW_VERSATILES_TILES ?? "https://tiles.versatiles.org/tiles/osm/{z}/{x}/{y}.pbf",
    latest: versaTilesLatest,
  },
  // OFFLINE source: a clustered planet cut per-province with `pmtiles extract`. The refresh
  // cron runs this regardless of the selected online source, so the fallback stays fresh.
  protomaps: {
    id: "protomaps",
    label: "Protomaps",
    kind: "offline",
    requiresClustered: true,
    tileTemplate: "",
    latest: protomapsLatest,
  },
};

export const PROVIDER_IDS: ProviderId[] = ["openfreemap", "versatiles", "protomaps"];

/** The online source the owner has selected (defaults to OpenFreeMap). */
export const ONLINE_PROVIDER_IDS: ProviderId[] = ["openfreemap", "versatiles"];

/** The offline archive source, refreshed by cron to keep the local fallback current. */
export const OFFLINE_PROVIDER_ID: ProviderId = "protomaps";

export function isProviderId(value: unknown): value is ProviderId {
  return value === "openfreemap" || value === "versatiles" || value === "protomaps";
}

export const DEFAULT_PROVIDER: ProviderId = "openfreemap";