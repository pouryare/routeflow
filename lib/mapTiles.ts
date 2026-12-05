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
export const MAP_TILES_MAX_ZOOM = 15;

/** z/x/y from the URL, or null when it is not a tile this file could hold. */
export function parseTileCoord(z: string, x: string, y: string): { z: number; x: number; y: number } | null {
  if (![z, x, y].every((s) => /^\d{1,6}$/.test(s))) return null;
  const c = { z: Number(z), x: Number(x), y: Number(y) };
  if (c.z > MAP_TILES_MAX_ZOOM) return null;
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
    const res = await fetch(url, { headers: { "User-Agent": "RouteFlow/1.0 (+map tiles)" }, signal: AbortSignal.timeout(3000) });
    if (res.status === 404 || res.status === 204) return "miss";
    if (!res.ok) return null;
    const type = res.headers.get("content-type") ?? "";
    if (!type.includes("application/x-protobuf")) return null; // an HTML error page is not a tile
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
  return first.kind === "unavailable" ? await local() : first;
}