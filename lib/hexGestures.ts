/** The hex selection gesture machine: pure, timer-free, DOM-free.
 *
 *  The map component feeds pointer events in with timestamps and performs the
 *  actions out. One state per press:
 *  - idle: nothing held.
 *  - armed: a touch press that may still become a tap, a hold-paint, or the
 *    map's own pan (drift beyond slop before the hold threshold).
 *  - painting: hold threshold reached (or Ctrl held from the start); crossed
 *    cells preview live and commit once on release.
 *  A press that starts on a customer pin is never ours: the pin fan owns it.
 *  Holding still and releasing without sliding asks for the cell's stats. */

export const HEX_HOLD_MS = 450;
export const HEX_HOLD_SLOP_PX = 10;

export type HexGestureEvent =
  | { type: "down"; at: number; cell: string | null; ctrl: boolean; onPin: boolean }
  | { type: "tick"; at: number }
  | { type: "move"; at: number; cell: string | null; distPx: number }
  | { type: "up"; at: number; cell: string | null; distPx: number }
  | { type: "cancel" };

export type HexGestureAction =
  | { kind: "toggle"; cell: string }
  | { kind: "preview"; cells: string[]; mode: "add" | "remove" }
  | { kind: "commit"; cells: string[]; mode: "add" | "remove" }
  | { kind: "stats"; cell: string }
  | { kind: "none" };

type Phase =
  | { kind: "idle" }
  | { kind: "armed"; at: number; startCell: string }
  | { kind: "painting"; mode: "add" | "remove"; cells: Set<string>; slid: boolean };

const NONE: HexGestureAction = { kind: "none" };

export function createHexGestureMachine(selected: ReadonlySet<string>): {
  handle(e: HexGestureEvent): HexGestureAction;
  reset(): void;
} {
  let phase: Phase = { kind: "idle" };

  const startPaint = (cell: string): HexGestureAction => {
    const mode = selected.has(cell) ? "remove" : "add";
    phase = { kind: "painting", mode, cells: new Set([cell]), slid: false };
    return { kind: "preview", cells: [cell], mode };
  };

  const crossed = (cell: string | null): HexGestureAction => {
    if (phase.kind !== "painting") return NONE;
    if (cell) {
      phase.cells.add(cell);
      if (phase.cells.size > 1) phase.slid = true;
    }
    return { kind: "preview", cells: [...phase.cells], mode: phase.mode };
  };

  const handle = (e: HexGestureEvent): HexGestureAction => {
    switch (e.type) {
      case "down": {
        if (e.onPin || !e.cell) {
          phase = { kind: "idle" };
          return NONE;
        }
        if (e.ctrl) return startPaint(e.cell);
        phase = { kind: "armed", at: e.at, startCell: e.cell };
        return NONE;
      }
      case "tick": {
        if (phase.kind !== "armed") return NONE;
        if (e.at - phase.at < HEX_HOLD_MS) return NONE;
        return startPaint(phase.startCell);
      }
      case "move": {
        if (phase.kind === "painting") return crossed(e.cell);
        if (phase.kind === "armed") {
          if (e.at - phase.at >= HEX_HOLD_MS) {
            startPaint(phase.startCell);
            return crossed(e.cell);
          }
          if (e.distPx > HEX_HOLD_SLOP_PX) {
            phase = { kind: "idle" };
            return NONE;
          }
        }
        return NONE;
      }
      case "up": {
        if (phase.kind === "painting") {
          const done = phase;
          phase = { kind: "idle" };
          if (!done.slid) return { kind: "stats", cell: [...done.cells][0] };
          return { kind: "commit", cells: [...done.cells], mode: done.mode };
        }
        if (phase.kind === "armed") {
          const startCell = phase.startCell;
          const held = e.at - phase.at >= HEX_HOLD_MS;
          phase = { kind: "idle" };
          if (held) return { kind: "stats", cell: startCell };
          if (e.distPx <= HEX_HOLD_SLOP_PX) return { kind: "toggle", cell: startCell };
        }
        return NONE;
      }
      case "cancel": {
        phase = { kind: "idle" };
        return NONE;
      }
    }
  };

  return {
    handle,
    reset: () => {
      phase = { kind: "idle" };
    },
  };
}
