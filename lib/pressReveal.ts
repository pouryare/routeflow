import type { Point } from "./flyTo";

type Press = Pick<MouseEvent, "clientX" | "clientY" | "detail">;

export function pressPoint(event: Press): Point | null {
  return event.detail === 0 ? null : { x: event.clientX, y: event.clientY };
}

export function motionAllowed() {
  return typeof document !== "undefined" && typeof Element.prototype.animate === "function" &&
    document.documentElement.dataset.fx !== "off" &&
    typeof matchMedia === "function" && !matchMedia("(prefers-reduced-motion: reduce)").matches;
}

type Bounds = Pick<DOMRect, "left" | "top" | "width" | "height">;

export function circleFrames(point: Point, bounds: Bounds, closing = false): Keyframe[] {
  const x = point.x - bounds.left;
  const y = point.y - bounds.top;
  const radius = Math.hypot(Math.max(x, bounds.width - x), Math.max(y, bounds.height - y));
  const at = `at ${x}px ${y}px`;
  const frames = [{ clipPath: `circle(0px ${at})` }, { clipPath: `circle(${radius}px ${at})` }];
  return closing ? frames.reverse() : frames;
}

export function revealFrames(point: Point | null, bounds: Bounds, closing = false): Keyframe[] {
  if (point) return circleFrames(point, bounds, closing);
  return [{ opacity: closing ? 1 : 0 }, { opacity: closing ? 0 : 1 }];
}

// Store the press separately from its offset: lazy loading can move the thumbnail before opening.
export function photoOrigin(event: Press & { currentTarget: HTMLElement }) {
  const point = pressPoint(event);
  if (!point) return null;
  const element = event.currentTarget;
  const rect = element.getBoundingClientRect();
  return { point, element, dx: point.x - rect.left, dy: point.y - rect.top };
}

export type PhotoOrigin = ReturnType<typeof photoOrigin>;

export function returnPoint(origin: PhotoOrigin) {
  if (!origin?.element.isConnected) return null;
  const rect = origin.element.getBoundingClientRect();
  const x = rect.left + origin.dx;
  const y = rect.top + origin.dy;
  if (origin.dx >= rect.width || origin.dy >= rect.height || x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) return null;
  // The thumbnail can be inside a scrolled sheet even while its box overlaps the viewport.
  for (let parent = origin.element.parentElement; parent; parent = parent.parentElement) {
    const style = getComputedStyle(parent);
    if (style.overflowX === "visible" && style.overflowY === "visible") continue;
    const clip = parent.getBoundingClientRect();
    if (style.overflowX !== "visible" && (x < clip.left || x >= clip.right)) return null;
    if (style.overflowY !== "visible" && (y < clip.top || y >= clip.bottom)) return null;
  }
  return { x, y };
}
