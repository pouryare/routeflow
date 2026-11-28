import { motionAllowed, pressPoint } from "@/lib/pressReveal";

export function pulsePin(event: MouseEvent) {
  if (!(event.target instanceof Element) || !motionAllowed()) return;
  const map = event.target.closest<HTMLElement>(".maplibregl-map");
  if (!map) return;
  map.querySelector(".pin-press-ring")?.remove();

  const point = pressPoint(event);
  const pin = event.target.getBoundingClientRect();
  const bounds = map.getBoundingClientRect();
  const ring = document.createElement("span");
  ring.className = "pin-press-ring";
  ring.setAttribute("aria-hidden", "true");
  ring.style.left = `${(point?.x ?? pin.left + pin.width / 2) - bounds.left}px`;
  ring.style.top = `${(point?.y ?? pin.top + pin.height / 2) - bounds.top}px`;
  map.append(ring);
  const frames = point ? [{ scale: 0.1, opacity: 1 }, { scale: 1, opacity: 0 }] : [{ opacity: 1 }, { opacity: 0 }];
  const pulse = ring.animate(frames, { duration: 240, easing: "ease-out" });
  void pulse.finished.then(() => ring.remove(), () => ring.remove());
}
