import { describe, it, expect } from "vitest";
import { latLngToCell } from "h3-js";
import {
  createHexGestureMachine,
  HEX_HOLD_MS,
  HEX_HOLD_SLOP_PX,
  type HexGestureEvent,
} from "@/lib/hexGestures";
import { customersInCells, growHexSelection } from "@/lib/hexGrid";

/** Real H3 cells around Tehran, so the machine and grow-ring run on live ids. */
const A = String(latLngToCell(35.6892, 51.389, 8));
const B = String(latLngToCell(35.7, 51.41, 8));
const C = String(latLngToCell(35.71, 51.43, 8));

const down = (at: number, cell: string | null, opts: { ctrl?: boolean; onPin?: boolean } = {}): HexGestureEvent => ({
  type: "down",
  at,
  cell,
  ctrl: opts.ctrl ?? false,
  onPin: opts.onPin ?? false,
});
const move = (at: number, cell: string | null, distPx: number): HexGestureEvent => ({ type: "move", at, cell, distPx });
const up = (at: number, cell: string | null, distPx: number): HexGestureEvent => ({ type: "up", at, cell, distPx });
const tick = (at: number): HexGestureEvent => ({ type: "tick", at });

describe("hex gesture machine", () => {
  it("mirrors the pin-hold timing constants", () => {
    expect(HEX_HOLD_MS).toBe(450);
    expect(HEX_HOLD_SLOP_PX).toBe(10);
  });

  it("a short tap toggles the cell", () => {
    const m = createHexGestureMachine(new Set());
    expect(m.handle(down(0, A))).toEqual({ kind: "none" });
    expect(m.handle(up(120, A, 2))).toEqual({ kind: "toggle", cell: A });
  });

  it("a tap on an already-selected cell toggles it off", () => {
    const m = createHexGestureMachine(new Set([A]));
    m.handle(down(0, A));
    expect(m.handle(up(120, A, 1))).toEqual({ kind: "toggle", cell: A });
  });

  it("hold then slide previews crossed cells and commits once on release", () => {
    const m = createHexGestureMachine(new Set());
    expect(m.handle(down(0, A))).toEqual({ kind: "none" });
    expect(m.handle(tick(HEX_HOLD_MS))).toEqual({ kind: "preview", cells: [A], mode: "add" });
    expect(m.handle(move(HEX_HOLD_MS + 50, B, 30))).toEqual({ kind: "preview", cells: [A, B], mode: "add" });
    expect(m.handle(up(HEX_HOLD_MS + 120, B, 42))).toEqual({ kind: "commit", cells: [A, B], mode: "add" });
  });

  it("hold starting on a selected cell paints a remove stroke", () => {
    const m = createHexGestureMachine(new Set([A, B]));
    m.handle(down(0, A));
    expect(m.handle(tick(HEX_HOLD_MS))).toEqual({ kind: "preview", cells: [A], mode: "remove" });
    expect(m.handle(move(600, B, 25))).toEqual({ kind: "preview", cells: [A, B], mode: "remove" });
    expect(m.handle(up(650, B, 30))).toEqual({ kind: "commit", cells: [A, B], mode: "remove" });
  });

  it("Ctrl+drag paints immediately, no hold needed", () => {
    const m = createHexGestureMachine(new Set());
    expect(m.handle(down(0, A, { ctrl: true }))).toEqual({ kind: "preview", cells: [A], mode: "add" });
    expect(m.handle(move(80, B, 20))).toEqual({ kind: "preview", cells: [A, B], mode: "add" });
    expect(m.handle(up(140, B, 26))).toEqual({ kind: "commit", cells: [A, B], mode: "add" });
  });

  it("moving beyond slop before the hold threshold cancels to the map pan", () => {
    const m = createHexGestureMachine(new Set());
    m.handle(down(0, A));
    expect(m.handle(move(100, B, HEX_HOLD_SLOP_PX + 5))).toEqual({ kind: "none" });
    expect(m.handle(up(160, B, 40))).toEqual({ kind: "none" });
  });

  it("a press on a customer pin is owned by the pin fan, never the hex", () => {
    const m = createHexGestureMachine(new Set());
    expect(m.handle(down(0, A, { onPin: true }))).toEqual({ kind: "none" });
    expect(m.handle(tick(HEX_HOLD_MS + 5))).toEqual({ kind: "none" });
    expect(m.handle(up(HEX_HOLD_MS + 60, A, 1))).toEqual({ kind: "none" });
  });

  it("hold and release without sliding asks for stats on the start cell", () => {
    const m = createHexGestureMachine(new Set());
    m.handle(down(0, A));
    m.handle(tick(HEX_HOLD_MS));
    expect(m.handle(up(HEX_HOLD_MS + 90, A, 3))).toEqual({ kind: "stats", cell: A });
  });

  it("cancel mid-paint discards the stroke with no commit", () => {
    const m = createHexGestureMachine(new Set());
    m.handle(down(0, A, { ctrl: true }));
    m.handle(move(60, B, 18));
    expect(m.handle({ type: "cancel" })).toEqual({ kind: "none" });
    expect(m.handle(up(120, B, 30))).toEqual({ kind: "none" });
  });

  it("down on no cell (outside the grid) never toggles or paints", () => {
    const m = createHexGestureMachine(new Set());
    expect(m.handle(down(0, null))).toEqual({ kind: "none" });
    expect(m.handle(up(100, A, 2))).toEqual({ kind: "none" });
  });
});

describe("customersInCells", () => {
  const inside = { id: 1, lat: 35.6892, lng: 51.389 };
  const outside = { id: 2, lat: 36.2, lng: 52.0 };
  const noCoords = { id: 3, lat: null, lng: null };

  it("includes customers inside the cells and excludes the rest", () => {
    const cells = new Set([String(latLngToCell(inside.lat, inside.lng, 8))]);
    expect(customersInCells([inside, outside, noCoords], cells, 8).map((c) => c.id)).toEqual([1]);
  });

  it("respects the requested resolution", () => {
    const cells7 = new Set([String(latLngToCell(inside.lat, inside.lng, 7))]);
    expect(customersInCells([inside], cells7, 7).map((c) => c.id)).toEqual([1]);
    expect(customersInCells([inside], cells7, 8).map((c) => c.id)).toEqual([]);
  });

  it("an empty cell set matches nobody", () => {
    expect(customersInCells([inside, outside], new Set(), 8)).toEqual([]);
  });
});

describe("growHexSelection", () => {
  it("adds the one-cell ring around the selection", () => {
    const grown = growHexSelection(new Set([A]));
    expect(grown.has(A)).toBe(true);
    expect(grown.size).toBeGreaterThan(1);
    expect(grown.size).toBeLessThanOrEqual(7);
  });

  it("dedupes rings of adjacent cells", () => {
    const grown = growHexSelection(new Set([A, B]));
    const once = growHexSelection(grown);
    expect(once.size).toBeGreaterThanOrEqual(grown.size);
    for (const c of grown) expect(once.has(c)).toBe(true);
  });

  it("respects the cap", () => {
    const capped = growHexSelection(new Set([A]), 3);
    expect(capped.size).toBeLessThanOrEqual(3);
    expect(capped.has(A)).toBe(true);
  });

  it("growing an empty selection stays empty", () => {
    expect(growHexSelection(new Set()).size).toBe(0);
  });

  it("does not mutate its input", () => {
    const input = new Set([A]);
    growHexSelection(input);
    expect([...input]).toEqual([A]);
  });
});
