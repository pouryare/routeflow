import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync("app/globals.css", "utf8");

it("holds both ends of the circular route snapshot animation", () => {
  expect(css).toMatch(/\[data-route-reveal="circle"\]::view-transition-new\(route-content\) \{\s*animation: route-circle 220ms ease-out both;/);
  expect(css).toMatch(/\[data-route-reveal-waiting\]::view-transition-new\(route-content\) \{\s*animation-play-state: paused;/);
});

it("keeps the outgoing light snapshot clipped as the circle closes", () => {
  expect(css).toMatch(/\[data-theme-reveal="shrink"\]::view-transition-old\(root\) \{\s*z-index: 1;\s*animation: theme-circle 560ms ease-out reverse both;/);
});

describe("no entrance animation holds a transform after it ends", () => {
  /* The same trap in every other place it was set. Board cards, the map's customer panel,
     modal cards, sidebar items and toasts all entered with a transform keyframe filled
     `both`, which leaves `transform: translate(0)` / `scale(1)` applied forever and turns
     each of them into the containing block of any position:fixed child. An entrance
     ends on the element's resting style, so `backwards` is all it needs; exits keep `both`
     to hold the hidden frame until they unmount. */
  const css = readFileSync("app/globals.css", "utf8");
  const moves = new Set(
    Array.from(css.matchAll(/@keyframes\s+([\w-]+-in)\s*\{([\s\S]*?)\n\}/g))
      .filter((m) => /transform|translate|scale/.test(m[2]))
      .map((m) => m[1]),
  );

  it("finds the entrance keyframes it guards", () => {
    expect(moves.size).toBeGreaterThan(3);
  });

  it("fills none of them forwards", () => {
    const bad = Array.from(css.matchAll(/animation:\s*([\w-]+)([^;}]*)/g))
      .filter((m) => moves.has(m[1]) && /\b(both|forwards)\b/.test(m[2]))
      .map((m) => m[0].trim());
    expect(bad, `entrance animations that keep their transform: ${bad.join(" | ")}`).toEqual([]);
  });
});
