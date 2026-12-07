import path from "node:path";
import fs from "node:fs/promises";
import { PMTiles, type Source } from "pmtiles";
import type { MapSettings } from "@/lib/repo/mapSettings";

/** The basemap's vector tiles, read out of one Protomaps PMTiles file on this server.
 *
 *  Tiles come from our own host so no map request leaves the country (owner's decision,
 *  2026-10-28). The phone never sees the PMTiles file: it asks for plain /z/x/y tiles, so
 *  the CDN caches each small tile like any other file and no Range request has to cross
 *  it (Arvan only caches whole files up to 100 MB, and caching a file per byte range is
 *  not documented). The file covers Tehran province (owner's choice, 2026-10-28).
 *  Building and refreshing it: docs/map-tiles.md. */
export const MAP_TILES_FILE =
  process.env.ROUTEFLOW_MAP_TILES ?? path.join(process.cwd(), "data", "map", "basemap.pmtiles");

/** Deepest zoom stored in the file. MapLibre over-zooms the z15 tiles past this. */
const MAP_TILES_MAX_ZOOM = 15;

/** Deepest zoom the raster deep-zoom source serves; past it the client over-zooms. */
export const MAP_RASTER_MAX_ZOOM = 19;

/** OSMF tile policy: identify the app and a contact. CONTACT_EMAIL comes from the
 *  server env/secrets (same var lib/resolveMapsLink.ts uses); unset stays honest. */
function tileUserAgent(): string {
  return `RouteFlow/1.0 (+map tiles; contact: ${process.env.CONTACT_EMAIL?.trim() || "unset"})`;
}

/** z/x/y from the URL, or null when it is not a tile this file could hold. */
export function parseTileCoord(z: string, x: string, y: string): { z: number; x: number; y: number } | null {
  if (![z, x, y].every((s) => /^\d{1,6}$/.test(s))) return null;
  const c = { z: Number(z), x: Number(x), y: Number(y) };
  if (c.z > MAP_RASTER_MAX_ZOOM) return null;
  const n = 2 ** c.z;
  return c.x < n && c.y < n ? c : null;
}

/** Reads byte ranges of the local file. The handle stays open for the life of the
 *  process; replacing the file means restarting the app (docs/map-tiles.md). */
function fileSource(file: string): Source {
  const handle = fs.open(file, "r");
  handle.catch(() => {}); // a missing file surfaces from getBytes, not as an unhandled rejection
  return {
    getKey: () => file,
    async getBytes(offset, length) {
      const buf = Buffer.alloc(length);
      const { bytesRead } = await (await handle).read(buf, 0, length, offset);
      return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead) };
    },
  };
}

/** One open archive per file path, so a runtime change of `tilesPath` (settings, tests) is
 *  honoured without leaking handles. The handle stays open for the life of the process. */
const archives = new Map<string, PMTiles>();

/** The tile's protobuf bytes from the local archive at `file`, or null when it has no tile
 *  there. Throws when the file is missing. */
export async function readTile(z: number, x: number, y: number, file: string = MAP_TILES_FILE): Promise<Buffer | null> {
  let archive = archives.get(file);
  if (!archive) {
    archive = new PMTiles(fileSource(file));
    archives.set(file, archive);
  }
  try {
    const tile = await archive.getZxy(z, x, y);
    return tile ? Buffer.from(tile.data) : null;
  } catch (err) {
    archives.delete(file); // a missing file is retried on the next request, after it is copied in
    throw err;
  }
}

/** The outcome of resolving one tile: bytes, a genuine miss (204), or neither source could
 *  satisfy the request (503). */
export type TileResult =
  | { kind: "tile"; bytes: Buffer }
  | { kind: "miss" }
  | { kind: "unavailable"; reason: string };

/** Online tile URL for z/x/y, or null when no online source is configured. */
function onlineUrl(template: string, z: number, x: number, y: number): string | null {
  if (!template) return null;
  return template.replace("{z}", String(z)).replace("{x}", String(x)).replace("{y}", String(y));
}

/** Fetches one online tile. Returns bytes, or null on any failure (network, HTTP, wrong
 *  content-type, empty body) so the caller can fall back. A 404 is a genuine miss, not a
 *  failure — but the local archive is the authority on misses, so we treat it as a miss. */
async function readOnline(url: string): Promise<Buffer | "miss" | null> {
  try {
    const res = await fetch(url, { headers: { "User-Agent": tileUserAgent() }, signal: AbortSignal.timeout(3000) });
    if (res.status === 404 || res.status === 204) return "miss";
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    // Both names name the same Mapbox Vector Tile bytes: Protomaps-style hosts say
    // x-protobuf, OpenFreeMap and VersaTiles say vnd.mapbox-vector-tile.
    if (!type.includes("application/x-protobuf") && !type.includes("application/vnd.mapbox-vector-tile")) return null; // an HTML error page is not a tile
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length ? buf : null;
  } catch {
    return null;
  }
}

/** Resolves one tile through the configured policy (online-first default, local-first opt-in).
 *  Never throws: a missing local file and an unreachable online source both become
 *  "unavailable", and a genuine miss stays "miss". */
export async function resolveTile(
  z: number,
  x: number,
  y: number,
  settings: MapSettings
): Promise<TileResult> {
  const local = async (): Promise<TileResult> => {
    try {
      const tile = await readTile(z, x, y, settings.tilesPath);
      return tile ? { kind: "tile", bytes: tile } : { kind: "miss" };
    } catch (err) {
      return { kind: "unavailable", reason: `local: ${(err as Error).message}` };
    }
  };
  const online = async (): Promise<TileResult> => {
    const url = onlineUrl(settings.onlineTiles, z, x, y);
    if (!url) return { kind: "unavailable", reason: "online: no source configured" };
    const got = await readOnline(url);
    if (got === "miss") return { kind: "miss" };
    if (got) return { kind: "tile", bytes: got };
    return { kind: "unavailable", reason: `online: ${url}` };
  };

  if (settings.mode === "local-first") {
    const first = await local();
    return first.kind === "miss" ? await online() : first;
  }
  const first = await online();
  // An online miss is not proof the local archive lacks the tile: dated provider
  // builds rotate away (404), while the retained archive still holds the tile.
  // Only an online tile short-circuits the local fallback.
  return first.kind === "tile" ? first : await local();
}

/** The online vector candidates for z <= 15, panel choice first so a deliberate pick
 *  wins ties, then the other hosted source, then the keyed Protomaps API (same
 *  planetiler schema; only present when ROUTEFLOW_PROTOMAPS_API_KEY is set in the
 *  server's secrets, never hard-coded). */
export function onlineCandidates(settings: MapSettings): string[] {
  const urls = [settings.onlineTiles];
  for (const u of [
    "https://tiles.openfreemap.org/planet/20261122_124456_pt/{z}/{x}/{y}.pbf",
    "https://tiles.versatiles.org/tiles/osm/{z}/{x}/{y}.pbf",
  ]) urls.push(u);
  const key = settings.protomapsKey?.trim();
  if (key) urls.push(`https://api.protomaps.com/tiles/v3/{z}/{x}/{y}.mvt?key=${key}`);
  return [...new Set(urls.filter(Boolean))];
}

/** Raster deep-zoom tile URLs for z > 15: the two OSM hosts verified reachable
 *  from production, plus Stadia (osm_bright) when ROUTEFLOW_STADIA_API_KEY is
 *  set in the server's secrets, never hard-coded. Tried in order; the caller
 *  staggers them so a healthy first host never costs a second request. */
export function rasterHostUrls(z: number, x: number, y: number, settings?: Pick<MapSettings, "stadiaKey">): string[] {
  const urls = [
    `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    `https://tile.openstreetmap.de/${z}/${x}/${y}.png`,
  ];
  const stadia = settings?.stadiaKey?.trim() ?? process.env.ROUTEFLOW_STADIA_API_KEY?.trim();
  if (stadia) urls.push(`https://tiles.stadiamaps.com/tiles/osm_bright/${z}/${x}/${y}.png?api_key=${stadia}`);
  return urls;
}

/** First real tile back wins. With staggerMs > 0 attempts start one after another
 *  (the next only once the delay passes) so a healthy first host costs exactly one
 *  request - the OSMF tile policy forbids double-fetching the same tile. Null only
 *  wins once nothing live remains, so one provider miss cannot blank a tile another
 *  provider holds. */
async function raceTile<T>(attempts: (() => Promise<T | null>)[], staggerMs = 0): Promise<T | null> {
  if (!attempts.length) return null;
  if (staggerMs <= 0) {
    return new Promise((resolve) => {
      let pending = attempts.length;
      let settled = false;
      for (const attempt of attempts) {
        void attempt().then((got) => {
          if (settled) return;
          if (got !== null) { settled = true; resolve(got); return; }
          pending -= 1;
          if (!pending) { settled = true; resolve(null); }
        });
      }
    });
  }
  return new Promise((resolve) => {
    let settled = false;
    let remaining = attempts.length;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (v: T | null) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(v);
    };
    const launch = (i: number) => {
      if (settled) return;
      void attempts[i]().then((got) => {
        if (settled) return;
        if (got !== null) { finish(got); return; }
        remaining -= 1;
        if (!remaining) finish(null);
      });
      if (i + 1 < attempts.length) timer = setTimeout(() => launch(i + 1), staggerMs);
    };
    launch(0);
  });
}

/**
 * One tile for the route, across every source this server holds:
 *  - z <= 15 (vector): panel policy first (resolveTile), and if that cannot serve
 *    the tile, a best-of race across all online vector candidates and the local
 *    archive. OpenFreeMap/VersaTiles stop at z14 and Protomaps at z15, so at z15
 *    only the keyed API and the archive can answer.
 *  - z > 15 (raster): no vector source carries real detail there, so the tile is
 *    a raster PNG from rasterHostUrls, staggered. The client fades the vector basemap
 *    out above 15, so the two never double-draw.
 * The `raster` flag tells the route which Content-Type to answer with.
 */
export type MapTileResult =
  | { kind: "tile"; bytes: Buffer; raster?: boolean }
  | { kind: "miss" }
  | { kind: "unavailable"; reason: string };

export async function resolveMapTile(
  z: number,
  x: number,
  y: number,
  settings: MapSettings
): Promise<MapTileResult> {
  if (z > MAP_TILES_MAX_ZOOM) {
    // Staggered (300ms): a healthy first host must not cost a second request.
    const got = await raceTile<Buffer>(rasterHostUrls(z, x, y, settings).map((url) => async () => {
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": tileUserAgent() },
          signal: AbortSignal.timeout(3000),
        });
        if (!res.ok || !(res.headers.get("content-type") ?? "").includes("image/png")) return null;
        const buf = Buffer.from(await res.arrayBuffer());
        return buf.length ? buf : null;
      } catch { return null; }
    }), 300);
    return got ? { kind: "tile", bytes: got, raster: true } : { kind: "unavailable", reason: `raster: ${z}/${x}/${y}` };
  }

  const first = await resolveTile(z, x, y, settings);
  if (first.kind !== "unavailable") return first;

  const racers: (() => Promise<Buffer | null>)[] = onlineCandidates(settings).map((template) => async () => {
    const url = onlineUrl(template, z, x, y);
    if (!url) return null;
    try {
      const res = await fetch(url, { headers: { "User-Agent": tileUserAgent() }, signal: AbortSignal.timeout(3000) });
      if (!res.ok) return null;
      const type = res.headers.get("content-type") ?? "";
      if (!type.includes("application/x-protobuf") && !type.includes("application/vnd.mapbox-vector-tile")) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      return buf.length ? buf : null;
    } catch { return null; }
  });
  racers.push(async () => {
    const got = await readTile(z, x, y, settings.tilesPath).catch(() => null);
    return got && got.length ? got : null;
  });
  // Staggered like the raster path: panel-pick first, next candidate only after
  // 300ms without an answer, so a rescue costs one extra request, not four.
  const raced = await raceTile<Buffer>(racers, 300);
  if (raced) return { kind: "tile", bytes: raced };
  // Nothing live anywhere: keep a genuine local miss a miss, else unavailable.
  const localGot = await (async (): Promise<TileResult> => {
    try {
      const tile = await readTile(z, x, y, settings.tilesPath);
      return tile ? { kind: "tile", bytes: tile } : { kind: "miss" };
    } catch (err) {
      return { kind: "unavailable", reason: `local: ${(err as Error).message}` };
    }
  })();
  return localGot.kind === "miss" ? first : localGot;
}
