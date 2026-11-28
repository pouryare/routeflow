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

export function circleClips(point: Point, bounds: Bounds, visible = bounds) {
  const x = point.x - bounds.left;
  const y = point.y - bounds.top;
  const radius = Math.hypot(
    Math.max(Math.abs(point.x - visible.left), Math.abs(point.x - visible.left - visible.width)),
    Math.max(Math.abs(point.y - visible.top), Math.abs(point.y - visible.top - visible.height)),
  );
  const at = `at ${x}px ${y}px`;
  return { closed: `circle(0px ${at})`, open: `circle(${radius}px ${at})` };
}

export function routeCircleClips(point: Point, page: Bounds, strip: Bounds) {
  const left = Math.max(page.left, strip.left);
  const top = Math.max(page.top, strip.top);
  const right = Math.max(left, Math.min(page.left + page.width, strip.left + strip.width));
  const bottom = Math.max(top, Math.min(page.top + page.height, strip.top + strip.height));
  return circleClips({
    x: Math.max(left, Math.min(right, point.x)),
    y: Math.max(top, Math.min(bottom, point.y)),
  }, page, { left, top, width: right - left, height: bottom - top });
}

export function circleFrames(point: Point, bounds: Bounds, closing = false): Keyframe[] {
  const { closed, open } = circleClips(point, bounds);
  const frames = [{ clipPath: closed }, { clipPath: open }];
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
