import { describe, expect, it } from "vitest";
import { latLngToCell } from "h3-js";
import { getDb } from "@/lib/db";
import {
  assignAreaCustomers,
  cloneHexArea,
  createHexArea,
  deleteHexArea,
  findVisibleHexArea,
  listHexAreas,
  mergeHexAreas,
  renameHexArea,
} from "@/lib/repo/hexAreas";

const cell = (lat: number, lng: number, res = 8) => String(latLngToCell(lat, lng, res));

async function seedUser(username: string, role: string): Promise<number> {
  const db = getDb();
  const r = await db
    .prepare(
      "INSERT INTO users (username, password_hash, display_name, role, created_at, organization_id) VALUES (?, 'x', ?, ?, now(), 1)",
    )
    .run(username, username, role);
  return Number(r.lastInsertRowid);
}

async function seedCustomer(code: string, groupId: number | null, lat: number, lng: number): Promise<number> {
  const db = getDb();
  const r = await db
    .prepare(
      "INSERT INTO customers (customer_code, business_name, lifecycle, synced_at, lat, lng, group_id, organization_id) VALUES (?, ?, 'active', now(), ?, ?, ?, 1)",
    )
    .run(code, code, lat, lng, groupId);
  return Number(r.lastInsertRowid);
}

describe("hex areas repo", () => {
  it("creates, lists own + shared, keeps private hidden, deletes own", async () => {
    const db = getDb();
    const owner = await seedUser("hx-owner", "owner");
    const other = await seedUser("hx-other", "group_manager");
    const g = Number(
      (await db.prepare("INSERT INTO groups (name, slug, created_at, organization_id) VALUES ('hxg','hx-g', now(), 1)").run()).lastInsertRowid,
    );
    const cells = [cell(35.7, 51.4), cell(35.72, 51.42)];

    const privId = await createHexArea(1, { name: "hx-owner", id: owner }, { name: "Private A", res: 8, visibility: "private", group_id: null, cells });
    const sharedId = await createHexArea(1, { name: "hx-owner", id: owner }, { name: "Shared A", res: 8, visibility: "shared", group_id: g, cells });

    const mine = await listHexAreas(1, owner);
    expect(mine.map((a) => a.id).sort()).toEqual([privId, sharedId].sort());
    const theirs = await listHexAreas(1, other);
    expect(theirs.map((a) => a.id)).toEqual([sharedId]);

    expect(await findVisibleHexArea(1, other, privId)).toBeUndefined();
    expect((await findVisibleHexArea(1, other, sharedId))?.cells).toEqual([...cells].sort());

    await deleteHexArea(sharedId);
    expect(await findVisibleHexArea(1, owner, sharedId)).toBeUndefined();
    const remaining = await db.prepare("SELECT COUNT(*) AS c FROM hex_area_cells WHERE area_id = ?").get(sharedId) as { c: number };
    expect(Number(remaining.c)).toBe(0);
  });

  it("renames only the creator's own area", async () => {
    const owner = await seedUser("hx-ren-owner", "owner");
    const other = await seedUser("hx-ren-other", "group_manager");
    const id = await createHexArea(1, { name: "hx-ren-owner", id: owner }, { name: "Old", res: 8, visibility: "shared", group_id: null, cells: [cell(35.7, 51.4)] });
    expect(await renameHexArea(id, other, "Hijacked")).toBe(false);
    expect((await findVisibleHexArea(1, owner, id))?.name).toBe("Old");
    expect(await renameHexArea(id, owner, "New name")).toBe(true);
    expect((await findVisibleHexArea(1, owner, id))?.name).toBe("New name");
    expect(await renameHexArea(999999, owner, "Ghost")).toBe(false);
  });

  it("clones cells, visibility and group to the caller; invisible areas clone to null", async () => {
    const db = getDb();
    const owner = await seedUser("hx-clone-owner", "owner");
    const other = await seedUser("hx-clone-other", "group_manager");
    const g = Number((await db.prepare("INSERT INTO groups (name, slug, created_at, organization_id) VALUES ('clg','hx-clg', now(), 1)").run()).lastInsertRowid);
    const cells = [cell(35.7, 51.4)];
    const sharedId = await createHexArea(1, { name: "hx-clone-owner", id: owner }, { name: "Base", res: 8, visibility: "shared", group_id: g, cells });
    const privId = await createHexArea(1, { name: "hx-clone-owner", id: owner }, { name: "Priv", res: 8, visibility: "private", group_id: null, cells });

    const cloneId = await cloneHexArea(sharedId, { id: other, name: "hx-clone-other" }, 1);
    expect(cloneId).not.toBeNull();
    const copy = await findVisibleHexArea(1, other, cloneId as number);
    expect(copy?.name).toContain("Base");
    expect(copy?.visibility).toBe("shared");
    expect(copy?.group_id).toBe(g);
    expect(copy?.created_by).toBe(other);
    expect(copy?.cells).toEqual(cells);
    expect(await cloneHexArea(privId, { id: other, name: "hx-clone-other" }, 1)).toBeNull();
  });

  it("merges cells into the target (creator of both), rejecting res mismatch and cap overflow", async () => {
    const db = getDb();
    const owner = await seedUser("hx-merge-owner", "owner");
    const other = await seedUser("hx-merge-other", "group_manager");
    const c1 = cell(35.7, 51.4);
    const c2 = cell(35.72, 51.42);
    const intoId = await createHexArea(1, { name: "hx-merge-owner", id: owner }, { name: "Into", res: 8, visibility: "private", group_id: null, cells: [c1] });
    const fromId = await createHexArea(1, { name: "hx-merge-owner", id: owner }, { name: "From", res: 8, visibility: "private", group_id: null, cells: [c2] });
    const res7Id = await createHexArea(1, { name: "hx-merge-owner", id: owner }, { name: "Coarse", res: 7, visibility: "private", group_id: null, cells: [cell(35.7, 51.4, 7)] });
    const foreignId = await createHexArea(1, { name: "hx-merge-other", id: other }, { name: "Foreign", res: 8, visibility: "private", group_id: null, cells: [c2] });

    expect(await mergeHexAreas(intoId, fromId, other)).toEqual({ error: "not-found" });
    expect(await mergeHexAreas(intoId, res7Id, owner)).toEqual({ error: "res-mismatch" });
    expect(await mergeHexAreas(intoId, foreignId, owner)).toEqual({ error: "not-found" });
    expect(await mergeHexAreas(intoId, fromId, owner)).toEqual({ added: 1, total: 2 });
    expect((await findVisibleHexArea(1, owner, intoId))?.cells.sort()).toEqual([c1, c2].sort());

    // Cap: a 2,000-cell target plus one new cell must roll back untouched.
    const { gridDisk } = await import("h3-js");
    const uniqueMany = gridDisk(cell(35.7, 51.4), 26).map(String).slice(0, 2000);
    const bigId = await createHexArea(1, { name: "hx-merge-owner", id: owner }, { name: "Big", res: 8, visibility: "private", group_id: null, cells: uniqueMany });
    const extraId = await createHexArea(1, { name: "hx-merge-owner", id: owner }, { name: "Extra", res: 8, visibility: "private", group_id: null, cells: [cell(30.0, 48.0)] });
    expect(await mergeHexAreas(bigId, extraId, owner)).toEqual({ error: "cap" });
    const bigCount = await db.prepare("SELECT COUNT(*) AS c FROM hex_area_cells WHERE area_id = ?").get(bigId) as { c: number };
    expect(Number(bigCount.c)).toBe(uniqueMany.length);
  });

  it("moves the districts under the area's cells, and their customers with them", async () => {
    const db = getDb();
    const owner = await seedUser("hx-assign", "owner");
    const g1 = Number((await db.prepare("INSERT INTO groups (name, slug, created_at, organization_id) VALUES ('from','hx-from', now(), 1)").run()).lastInsertRowid);
    const g2 = Number((await db.prepare("INSERT INTO groups (name, slug, created_at, organization_id) VALUES ('to','hx-to', now(), 1)").run()).lastInsertRowid);
    // A mahalle polygon covering the inside customer (35.7, 51.4), claimed by g1.
    const ring = [[51.3, 35.6], [51.5, 35.6], [51.5, 35.8], [51.3, 35.8], [51.3, 35.6]];
    const geojson = JSON.stringify({ type: "Polygon", coordinates: [ring] });
    const districtId = Number((await db.prepare(
      "INSERT INTO districts (name, level, parent_name, boundary_geojson, coverage_status, group_id, updated_at) VALUES ('hx-district','mahalle','', ?, 'unknown', ?, now())",
    ).run(geojson, g1)).lastInsertRowid);
    const inside = await seedCustomer("HX-IN", g1, 35.7, 51.4);
    await db.prepare("UPDATE customers SET district_id = ? WHERE id = ?").run(districtId, inside);
    const outside = await seedCustomer("HX-OUT", g1, 34.0, 50.0);
    const area = {
      id: 0,
      name: "Assign A",
      res: 8,
      visibility: "private" as const,
      group_id: g2,
      created_by: owner,
      cells: [cell(35.7, 51.4)],
    };
    const { moved } = await assignAreaCustomers(area, g2, { name: "hx-assign", id: owner }, 1);
    expect(moved).toBeGreaterThanOrEqual(1);
    const dAfter = await db.prepare("SELECT group_id FROM districts WHERE id = ?").get(districtId) as { group_id: number };
    expect(Number(dAfter.group_id)).toBe(g2);
    const after = (await db.prepare("SELECT id, group_id FROM customers WHERE id IN (?, ?) ORDER BY id").all(inside, outside)) as {
      id: number;
      group_id: number | null;
    }[];
    const byId = new Map(after.map((r) => [Number(r.id), r.group_id === null ? null : Number(r.group_id)]));
    expect(byId.get(inside)).toBe(g2);
    expect(byId.get(outside)).toBeNull();
  });
});
