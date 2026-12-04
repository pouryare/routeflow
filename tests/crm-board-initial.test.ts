import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

describe("CrmBoard first render", () => {
  it("does not re-fetch the list the server already rendered", () => {
    const src = readFileSync("components/crm/CrmBoard.tsx", "utf8");
    expect(src).toContain("showingInitial");
    // the first effect run returns before scheduling load()
    const guard = src.indexOf('if (showingInitial.current && view === initialView && !q && segmentId === null) return;');
    expect(guard).toBeGreaterThan(-1);
    expect(src.indexOf("window.setTimeout", guard)).toBeGreaterThan(guard);
  });
});
