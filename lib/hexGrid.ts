import { getResolution, gridRing, isValidCell, polygonToCells } from "h3-js";
import { isHexRes, latLngToCellSafe } from "@/lib/h3";

/** Pure H3 helpers for the honeycomb grid layer: which cells fill the viewport,
 *  which cells a saved area holds, and whether a stored cell id is trustworthy. */

interface ViewportBounds {
  west: number;
  south: number;
  east: number;
  north: number;
}

/** A saved hexagonal area, as the API returns it. Lives here rather than in
 *  lib/repo/hexAreas.ts so client components can name the type without
 *  importing the database module — the same reason lib/database/types.ts
 *  exists beside lib/db.ts. */
export type HexAreaVisibility = "private" | "shared";

export interface HexArea {
  id: number;
  name: string;
  res: number;
  visibility: HexAreaVisibility;
  group_id: number | null;
  created_by: number;
  cells: string[];
}

/** Hard ceiling on grid cells drawn at once. At res 8 a whole city at zoom 11 is
 *  ~1-2k cells; past this the grid would melt into mush and the paint would stall
 *  the phone, so the layer draws nothing and the panel says to zoom in. */
const HEX_VIEWPORT_MAX_CELLS = 4000;

/** Every cell intersecting the viewport, at one fixed resolution — the full
 *  honeycomb plate, including cells with no data in them. Returns null when the
 *  viewport holds more than the ceiling (too zoomed out to be useful).
 *  `h3-js` polygonToCells wants GeoJSON order [lng, lat] with isGeoJson=true.
 *  The ceiling is estimated from the bounds area BEFORE enumerating: a
 *  country-sized viewport at res 8 is millions of cells, and asking h3-js to
 *  list them all just to refuse them would freeze the phone first. */
export function hexCellsForBounds(bounds: ViewportBounds, res: number): string[] | null {
  const { west, south, east, north } = bounds;
  if (![west, south, east, north].every(Number.isFinite)) return null;
  if (west >= east || south >= north) return null;
  // Rough km² of the box (111 km per degree latitude; longitude shrinks by cos).
  const midLatRad = ((south + north) / 2) * (Math.PI / 180);
  const km2 = (east - west) * 111 * Math.cos(midLatRad) * (north - south) * 111;
  const cellKm2 = res === 7 ? 5.16 : 0.74;
  if (km2 / cellKm2 > HEX_VIEWPORT_MAX_CELLS * 1.5) return null;
  const ring = polygonToCells(
    [
      [west, south],
      [east, south],
      [east, north],
      [west, north],
      [west, south],
    ],
    res,
    true,
  );
  if (ring.length > HEX_VIEWPORT_MAX_CELLS) return null;
  return ring.map(String);
}

/** A stored cell id is trustworthy only if h3-js accepts it as a cell at one of
 *  the two resolutions this app draws. Anything else is refused at the API
 *  boundary rather than stored and blown up on later. */
export function isHexCellId(v: unknown): v is string {
  return typeof v === "string" && /^[0-9a-f]{15}$/.test(v) && isValidCell(v) && isHexRes(getResolution(v));
}

/** Dedupes and validates a client-supplied cell list; throws a Persian message
 *  the API can return verbatim. Caps the area size so one save can't write
 *  unbounded rows. */
export const HEX_AREA_MAX_CELLS = 2000;

export function parseHexCellList(v: unknown): string[] {
  if (!Array.isArray(v) || v.length === 0) throw new Error("حداقل یک خانه انتخاب کنید");
  const unique = [...new Set(v)];
  if (unique.length > HEX_AREA_MAX_CELLS) throw new Error("تعداد خانه‌ها بیش از حد مجاز است");
  for (const c of unique) {
    if (!isHexCellId(c)) throw new Error("شناسهٔ خانه نامعتبر است");
  }
  return unique;
}

/** Toggle helpers for the paint mode, pure so they can be unit-tested without a map. */
export function toggleHexCell(selected: ReadonlySet<string>, h3: string): Set<string> {
  const next = new Set(selected);
  if (next.has(h3)) next.delete(h3);
  else next.add(h3);
  return next;
}

export function addHexCells(selected: ReadonlySet<string>, cells: Iterable<string>): Set<string> {
  const next = new Set(selected);
  for (const c of cells) next.add(c);
  return next;
}

/** The customers whose stored location falls in one of `cells` at `res`.
 *  The one membership rule behind the working-selection filter, the toolbar
 *  count, and saved-area coverage — everywhere must agree. */
export function customersInCells<T extends { lat: number | null; lng: number | null }>(
  customers: readonly T[],
  cells: ReadonlySet<string>,
  res: number,
): T[] {
  if (cells.size === 0) return [];
  return customers.filter((c) => {
    if (!c.lat || !c.lng) return false;
    const cell = latLngToCellSafe(c.lat, c.lng, res);
    return cell !== null && cells.has(cell);
  });
}

/** The selection plus the one-cell ring around every selected cell — padding a
 *  painted territory by a street. Capped so a viewport-wide selection cannot
 *  grow without bound; the caller toasts when the cap bites. */
export function growHexSelection(cells: ReadonlySet<string> | Iterable<string>, cap: number = HEX_AREA_MAX_CELLS): Set<string> {
  const next = new Set(cells);
  if (next.size === 0) return next;
  for (const h3 of [...next]) {
    for (const n of gridRing(h3, 1)) {
      const id = String(n);
      if (next.size >= cap) return next;
      next.add(id);
    }
  }
  return next;
}
