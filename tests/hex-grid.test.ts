import { describe, expect, it } from "vitest";
import { latLngToCell } from "h3-js";
import {
  addHexCells,
  hexCellsForBounds,
  isHexCellId,
  parseHexCellList,
  toggleHexCell,
} from "@/lib/hexGrid";

const TEHRAN = { west: 51.3, south: 35.6, east: 51.55, north: 35.8 };

describe("hexCellsForBounds", () => {
  it("tiles the whole viewport at a fixed resolution, including empty cells", () => {
    const cells = hexCellsForBounds(TEHRAN, 8);
    expect(cells).not.toBeNull();
    expect(cells!.length).toBeGreaterThan(50);
    // The cell holding a known point is inside the fill.
    const here = String(latLngToCell(35.7, 51.4, 8));
    expect(cells).toContain(here);
    for (const c of cells!) expect(isHexCellId(c)).toBe(true);
  });

  it("returns null when the viewport is too large to draw (zoomed far out)", () => {
    const huge = { west: 44, south: 29, east: 63, north: 40 };
    expect(hexCellsForBounds(huge, 8)).toBeNull();
  });

  it("rejects inverted or non-finite bounds", () => {
    expect(hexCellsForBounds({ west: 52, south: 35, east: 51, north: 36 }, 8)).toBeNull();
    expect(hexCellsForBounds({ west: NaN, south: 35, east: 52, north: 36 }, 8)).toBeNull();
  });
});

describe("isHexCellId / parseHexCellList", () => {
  it("accepts real res 7/8 cells and rejects junk", () => {
    const c7 = String(latLngToCell(35.7, 51.4, 7));
    const c8 = String(latLngToCell(35.7, 51.4, 8));
    const c9 = String(latLngToCell(35.7, 51.4, 9));
    expect(isHexCellId(c7)).toBe(true);
    expect(isHexCellId(c8)).toBe(true);
    expect(isHexCellId(c9)).toBe(false);
    expect(isHexCellId("not-a-cell")).toBe(false);
    expect(isHexCellId(123)).toBe(false);
    expect(isHexCellId(null)).toBe(false);
  });

  it("dedupes, and refuses empty or invalid lists with a Persian message", () => {
    const c8 = String(latLngToCell(35.7, 51.4, 8));
    expect(parseHexCellList([c8, c8])).toEqual([c8]);
    expect(() => parseHexCellList([])).toThrow("انتخاب کنید");
    expect(() => parseHexCellList(["bogus"])).toThrow("نامعتبر");
    expect(() => parseHexCellList("nope")).toThrow("انتخاب کنید");
  });
});

describe("paint helpers", () => {
  it("toggles one cell in and out without mutating the input", () => {
    const a = String(latLngToCell(35.7, 51.4, 8));
    const empty = new Set<string>();
    const one = toggleHexCell(empty, a);
    expect(one).toContain(a);
    expect(empty.size).toBe(0);
    expect(toggleHexCell(one, a).size).toBe(0);
  });

  it("adds a stroke of cells at once", () => {
    const a = String(latLngToCell(35.7, 51.4, 8));
    const b = String(latLngToCell(35.72, 51.42, 8));
    const next = addHexCells(new Set([a]), [b]);
    expect(next).toEqual(new Set([a, b]));
  });
});
