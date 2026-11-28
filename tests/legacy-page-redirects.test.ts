import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import nextConfig from "../next.config";

it("redirects every moved page in the navigation map and preserves named parameters", async () => {
  const map = readFileSync("docs/navigation-route-map.md", "utf8");
  const entries = [...map.matchAll(/^\| `(\/[^\x60]+)` \| `(\/[^\x60]+)` \|/gm)];
  const pattern = (path: string) => path.replace(/\[([a-zA-Z][a-zA-Z0-9]*)\]/g, ":$1");
  const moved = entries.filter(([, from, to]) => from !== to).map(([, from, to]) => ({
    source: pattern(from), destination: pattern(to), permanent: true,
  }));
  expect(moved.length).toBeGreaterThan(0);
  expect(await nextConfig("phase-production-build").redirects?.()).toEqual(moved);
});
