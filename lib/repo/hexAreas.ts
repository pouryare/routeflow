import { getDb } from "@/lib/db";
import { districtIdForPoint, recomputeCustomerGroups } from "@/lib/groups";
import { hexCenter } from "@/lib/h3";
import { HEX_AREA_MAX_CELLS } from "@/lib/hexGrid";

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
    ? await db.prepare(`SELECT ${AREA_COLS} FROM hex_areas WHERE organization_id IS NOT NULL AND created_by = ? ORDER BY created_at, id`).all(userId)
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

/** Renames the caller's own area. The creator check lives in the UPDATE itself,
 *  so a non-owner (or a missing row) simply matches nothing — false, no leak. */
export async function renameHexArea(id: number, creatorId: number, name: string): Promise<boolean> {
  const db = getDb();
  const res = await db
    .prepare("UPDATE hex_areas SET name = ?, updated_at = now() WHERE id = ? AND created_by = ?")
    .run(name, id, creatorId);
  return Number(res.changes ?? 0) > 0;
}

/** Copies a visible area to the caller: same cells, visibility and group tag,
 *  creator becomes the caller, name gains « (کپی)». One transaction, so a
 *  copy can never exist half-written. Null when the source is not visible. */
export async function cloneHexArea(
  id: number,
  caller: { id: number; name: string },
  organizationId: number | null,
): Promise<number | null> {
  const source = await findVisibleHexArea(organizationId, caller.id, id);
  if (!source) return null;
  const db = getDb();
  let copyId = 0;
  await db.tx(async () => {
    // The copy lives in the caller's organization: a platform owner acting on
    // no organization copies into the source's own org (their areas, read back).
    const homeOrg = organizationId ?? (await db.prepare("SELECT organization_id FROM hex_areas WHERE id = ?").get(source.id) as { organization_id: number }).organization_id;
    const res = await db
      .prepare(
        `INSERT INTO hex_areas (organization_id, created_by, name, res, visibility, group_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(homeOrg, caller.id, `${source.name} (کپی)`.slice(0, 80), source.res, source.visibility, source.group_id);
    copyId = Number(res.lastInsertRowid);
    await insertCells(db, copyId, source.cells);
  });
  return copyId;
}

/** Unions `fromId`'s cells into `intoId`. The caller must have created both
 *  areas; resolutions must match; the 2,000-cell cap rolls the whole merge
 *  back. The source area is kept — delete stays an explicit act. */
export async function mergeHexAreas(
  intoId: number,
  fromId: number,
  creatorId: number,
): Promise<{ added: number; total: number } | { error: "res-mismatch" | "cap" | "not-found" }> {
  const db = getDb();
  let outcome: { added: number; total: number } | { error: "res-mismatch" | "cap" | "not-found" } = { error: "not-found" };
  await db.tx(async () => {
    const rows = (await db
      .prepare("SELECT id, res, created_by FROM hex_areas WHERE id IN (?, ?) AND created_by = ?")
      .all(intoId, fromId, creatorId)) as unknown as { id: number; res: number; created_by: number }[];
    const into = rows.find((r) => Number(r.id) === intoId);
    const from = rows.find((r) => Number(r.id) === fromId);
    if (!into || !from) {
      outcome = { error: "not-found" };
      return;
    }
    if (Number(into.res) !== Number(from.res)) {
      outcome = { error: "res-mismatch" };
      return;
    }
    const intoCells = (await db.prepare("SELECT h3 FROM hex_area_cells WHERE area_id = ?").all(intoId)) as { h3: string }[];
    const fromCells = (await db.prepare("SELECT h3 FROM hex_area_cells WHERE area_id = ?").all(fromId)) as { h3: string }[];
    const have = new Set(intoCells.map((c) => c.h3));
    const fresh = fromCells.map((c) => c.h3).filter((h3) => !have.has(h3));
    if (have.size + fresh.length > HEX_AREA_MAX_CELLS) {
      outcome = { error: "cap" };
      return;
    }
    await insertCells(db, intoId, fresh);
    await db.prepare("UPDATE hex_areas SET updated_at = now() WHERE id = ?").run(intoId);
    outcome = { added: fresh.length, total: have.size + fresh.length };
  });
  return outcome;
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
