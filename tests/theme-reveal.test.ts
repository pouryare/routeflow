import { describe, expect, it } from "vitest";
import { circleClips, circleFrames, pressPoint, revealFrames, returnPoint, routeCircleClips } from "@/lib/pressReveal";

const viewport = { left: 0, top: 0, width: 390, height: 844 };

describe("press reveals", () => {
  it("keeps a real press at (0,0) and fades for keyboard activation", () => {
    expect(pressPoint({ detail: 1, clientX: 0, clientY: 0 })).toEqual({ x: 0, y: 0 });
    const key = pressPoint({ detail: 0, clientX: 0, clientY: 0 });
    expect(revealFrames(key, viewport)).toEqual([{ opacity: 0 }, { opacity: 1 }]);
  });

  it("uses the precise point, including outside a scrolled content region", () => {
    const bounds = { left: 10, top: 50, width: 300, height: 200 };
    const point = { x: 8, y: 12 };
    const frames = circleFrames(point, bounds);
    expect(frames).toEqual([
      { clipPath: "circle(0px at -2px -38px)" },
      { clipPath: `circle(${Math.hypot(302, 238)}px at -2px -38px)` },
    ]);
    expect(circleFrames(point, bounds, true)).toEqual(frames.reverse());
  });

  it("covers the visible strip of a long, scrolled route snapshot", () => {
    const page = { left: 0, top: -300, width: 390, height: 3000 };
    const strip = { left: 0, top: 64, width: 390, height: 700 };
    expect(circleClips({ x: 10, y: 800 }, page, strip)).toEqual({
      closed: "circle(0px at 10px 1100px)",
      open: `circle(${Math.hypot(380, 736)}px at 10px 1100px)`,
    });
  });

  it("starts a bottom-bar tap at the visible edge of a scrolled route", () => {
    const page = { left: 20, top: -300, width: 350, height: 3000 };
    const strip = { left: 0, top: 64, width: 390, height: 700 };
    expect(routeCircleClips({ x: 10, y: 800 }, page, strip)).toEqual({
      closed: "circle(0px at 0px 1064px)",
      open: `circle(${Math.hypot(350, 700)}px at 0px 1064px)`,
    });
  });

  it("fades when the thumbnail has been removed", () => {
    expect(returnPoint({ point: { x: 1, y: 1 }, dx: 1, dy: 1, element: { isConnected: false } as HTMLElement })).toBeNull();
  });
});
