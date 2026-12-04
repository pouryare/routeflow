import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("the page section label", () => {
  it("names the active menu group in the shell breadcrumb", () => {
    const src = readFileSync("components/meridian/AppNavigation.tsx", "utf8");
    expect(src).toMatch(/const activeGroup = sections\.find/);
    expect(src).toContain("<span>{activeGroup.label}</span>");
    expect(readFileSync("components/meridian/PageHeaderCard.tsx", "utf8")).not.toContain("phc__tabs");
  });
  it("no page keeps an English label above its Persian title", () => {
    for (const f of ["operations/route-planner", "crm/map-pins", "reports/coverage", "crm/gallery", "operations/facilities"]) {
      const src = readFileSync(`app/(shell)/${f}/page.tsx`, "utf8");
      expect(src).not.toMatch(/uppercase tracking-\[0\.12em\]/);
      expect(src).not.toMatch(/Route Planner|Prospect Locations|Coverage Report|>\s*Gallery\s*<|Our Sites/);
    }
  });
});
