import { getDb } from "@/lib/db";
import { districtIdForPoint, recomputeCustomerGroups } from "@/lib/groups";
import { hexCenter } from "@/lib/h3";
import { latLngToCell } from "h3-js";

/** Saved hexagonal areas: a manager paints H3 cells on the coverage map, names the
 *  set, and reuses it. An area is personal by default (only its saver sees it);
 *  shared areas are visible to every manager in the organization. `group_id` is a
 *  territory tag only — moving customers into that group is a separate, explicit,
 *  owner-only action (assignAreaCustomers), never a side effect of saving. */

import type { HexArea, HexAreaVisibility } from "@/lib/hexGrid";

export type { HexArea, HexAreaVisibility };

interface HexAreaRow {
  id: number;
  name: string;
  res: number;
  visibility: HexAreaVisibility;
  group_id: number | null;
  created_by: number;
}

const AREA_COLS = "id, name, res, visibility, group_id, created_by";

/** Every area this caller may see: their own, plus shared ones in the organization.
 *  A platform_owner acting on no organization reads across tenants (orgScopeId). */
export async function listHexAreas(organizationId: number | null, userId: number): Promise<HexArea[]> {
  const db = getDb();
  const own = organizationId === null
    ? await db.prepare(`SELECT ${AREA_COLS} FROM hex_areas WHERE created_by = ? ORDER BY created_at, id`).all(userId)
    : await db.prepare(
        `SELECT ${AREA_COLS} FROM hex_areas
          WHERE organization_id = ? AND (created_by = ? OR visibility = 'shared')
          ORDER BY created_at, id`,
      ).all(organizationId, userId);
  const rows = own as unknown as HexAreaRow[];
  if (rows.length === 0) return [];
  const ids = rows.map((r) => Number(r.id));
  const cellRows = (await db
    .prepare(`SELECT area_id, h3 FROM hex_area_cells WHERE area_id IN (${ids.map(() => "?").join(",")}) ORDER BY area_id, h3`)
    .all(...ids)) as { area_id: number; h3: string }[];
  const byArea = new Map<number, string[]>();
  for (const c of cellRows) {
    const list = byArea.get(Number(c.area_id)) ?? [];
    list.push(c.h3);
    byArea.set(Number(c.area_id), list);
  }
  return rows.map((r) => ({
    id: Number(r.id),
    name: r.name,
    res: Number(r.res),
    visibility: r.visibility,
    group_id: r.group_id === null ? null : Number(r.group_id),
    created_by: Number(r.created_by),
    cells: byArea.get(Number(r.id)) ?? [],
  }));
}

async function insertCells(db: ReturnType<typeof getDb>, areaId: number, cells: string[]): Promise<void> {
  const stmt = db.prepare("INSERT INTO hex_area_cells (area_id, h3) VALUES (?, ?)");
  for (const h3 of cells) await stmt.run(areaId, h3);
}

/** Creates an area and its cells in one transaction, so a half-written area can
 *  never exist. The name is trimmed and length-checked by the caller (route). */
export async function createHexArea(
  organizationId: number,
  actor: { name: string; id: number },
  input: { name: string; res: number; visibility: HexAreaVisibility; group_id: number | null; cells: string[] },
): Promise<number> {
  const db = getDb();
  let areaId = 0;
  await db.tx(async () => {
    const res = await db
      .prepare(
        `INSERT INTO hex_areas (organization_id, created_by, name, res, visibility, group_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(organizationId, actor.id, input.name, input.res, input.visibility, input.group_id);
    areaId = Number(res.lastInsertRowid);
    await insertCells(db, areaId, input.cells);
    // No activity_log row: there is no 'hex_area' entity type, and borrowing
    // 'district' would pollute a district's history with a foreign id. shortcut:
    // add the entity type when areas get their own history view.
  });
  return areaId;
}

/** The row plus its cells, or undefined when the area does not exist or is not
 *  visible to this caller. Callers turn undefined into a 404, never a 403. */
export async function findVisibleHexArea(
  organizationId: number | null,
  userId: number,
  id: number,
): Promise<HexArea | undefined> {
  const areas = await listHexAreas(organizationId, userId);
  return areas.find((a) => a.id === id);
}

/** Deletes an area (cells cascade). Only ever called after the route has proven
 *  the caller owns the area — shared edits stay with the saver. */
export async function deleteHexArea(id: number): Promise<void> {
  const db = getDb();
  await db.tx(async () => {
    await db.prepare("DELETE FROM hex_area_cells WHERE area_id = ?").run(id);
    await db.prepare("DELETE FROM hex_areas WHERE id = ?").run(id);
  });
}

/** The cell at a customer's stored location, for the area-membership test. */
export function customerHexCell(lat: number, lng: number, res: number): string {
  return String(latLngToCell(lat, lng, res));
}

/** Moves territory to `groupId` for every district intersecting the area's cells,
 *  then rebuilds the customer group cache. Owner-only (enforced by the route,
 *  mirroring /api/districts/bulk).
 *
 *  customers.group_id is a cache derived from district→group claims, rebuilt
 *  wholesale by recomputeCustomerGroups after every territory change — writing
 *  it directly would be silently undone by the next recompute (imports run one
 *  too). So the move happens where territory actually lives: on the districts
 *  under the painted cells. A district is taken when any of the area's cell
 *  centers falls inside it (the same point-in-polygon classification
 *  lib/groups.ts uses), which keeps the test cheap and exactly consistent with
 *  how customers are classified.
 *
 *  `moved` counts customers whose group actually changed (the recompute's own
 *  count, surfaced verbatim — the same number /api/districts/bulk reports as
 *  `regrouped`). `regrouped` is kept as that same count for response parity. */
export async function assignAreaCustomers(
  area: HexArea,
  groupId: number | null,
  _actor: { name: string; id: number },
  organizationId: number | null,
): Promise<{ moved: number; regrouped: number }> {
  void _actor; // parity with districtsAdmin's signature; no activity entity type yet (see createHexArea)
  const db = getDb();
  // shortcut: districtIdForPoint re-reads all boundaries per center. Areas are
  // capped at 2000 cells and this is an owner-only occasional action; batch it
  // if it ever shows up in a profile.
  const districtIds = new Set<number>();
  for (const h3 of area.cells) {
    const { lat, lng } = hexCenter(h3);
    const did = await districtIdForPoint(db, lat, lng);
    if (did !== null) districtIds.add(did);
  }
  let moved = 0;
  if (districtIds.size > 0) {
    await db.tx(async () => {
      const stmt = db.prepare("UPDATE districts SET group_id = ? WHERE id = ?");
      for (const did of districtIds) await stmt.run(groupId, did);
    });
    moved = await recomputeCustomerGroups(db, organizationId);
  }
  return { moved, regrouped: moved };
}
