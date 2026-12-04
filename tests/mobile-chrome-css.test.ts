import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const css = readFileSync("app/globals.css", "utf8");

describe("the shared shell", () => {
  it("reserves space for the mini rail independently of the docked panel", () => {
    expect(css).toMatch(/\.meridian \.app:has\(> \.app-navigation\) \{\s*--navigation-width: 54px/);
    expect(css).toMatch(/@media \(width >= 1024px\) \{\s*\.meridian \.app:has\(> \.app-navigation\[data-expanded="true"\]\) \{ --navigation-width: 212px; \}/);
  });
  it("keeps the create action floating above the safe area", () => {
    expect(css).toMatch(/\.meridian \.qa-fab \{[^}]*position: fixed[^}]*env\(safe-area-inset-bottom\)/);
    expect(css).toContain(".meridian .app:has(.crm-create) > .qa-fab { display: none; }");
  });
  it("the sticky action is a normal button on a desk", () => {
    expect(css).toContain(".meridian .sticky-action { padding: 8px 0; }");
  });
});

describe("found in a real 375px browser run", () => {
  it("a one-column answer list fills its sheet (it shrank to 108px inside the flex column)", () => {
    expect(css).toMatch(/\.tf-grid\.one \{[^}]*width: 100%/);
  });
  it("a chip row never widens its parent (the leads page went 952px wide and blank)", () => {
    expect(css).toMatch(/\.meridian \.filterchips \{ min-width: 0; max-width: 100%; \}/);
  });
  it("the floating «+ ثبت» button steps aside on a page with its own sticky primary bar", () => {
    expect(css).toMatch(/\.meridian:has\(\[data-has-primary-bar\]\) \.qa-fab \{ display: none; \}/);
  });
});

describe("order pipeline cards on a phone", () => {
  it("do not block touch scrolling (touch-action none was for the desktop drag)", () => {
    expect(css).toMatch(/@media \(max-width: 767\.98px\) \{\s*\.meridian \.board\.pipe \.task \{ touch-action: pan-y; \}/);
  });
});
