import type { NextConfig } from "next";
import { PHASE_DEVELOPMENT_SERVER } from "next/constants";

// Pragmatic CSP, not a strict nonce-based one: this app's login page ships one
// inline <style> keyframe and Next's own hydration/RSC payloads rely on inline
// <script> tags, so script-src/style-src keep 'unsafe-inline' rather than chasing a
// nonce wired through proxy.ts -- still meaningfully narrows the attack surface by
// blocking arbitrary *external* script/resource injection, which is the actual risk
// for an app that renders user-entered notes/captions.
//
// Map tiles, sprites and label fonts all come from this server (lib/mapTiles.ts), so no
// map host is listed. connect-src still names the two foreign services the app calls:
// OSRM for road routes and Nominatim for address search.
/* React's development build rebuilds server call stacks with eval(); without it every dev
   page logs an error. Keyed on Next's own phase, not on NODE_ENV: a dev server spawned by
   the test runner inherits NODE_ENV=test, which silently dropped the flag. Production
   never evals, so production never gets it. */
const csp = (dev: boolean) => [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  /* MapLibre compiles its shaders in a web worker created from a blob: URL, so worker-src
     has to allow blob: or the map fails to initialise. It is not a general
     script-src loosening -- worker-src is its own directive and does not fall back to
     script-src once stated. */
  "worker-src 'self' blob:",
  "connect-src 'self' https://router.project-osrm.org https://nominatim.openstreetmap.org",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

// The moved pages in docs/navigation-route-map.md. Keep old bookmarks and saved URLs
// working while every destination continues through its own role and tenant checks.
const legacyPagePaths: [string, string][] = [
  ["/driver", "/work/route"],
  ["/sales/pocket", "/work/pocket"],
  ["/sales/tasks", "/work/tasks"],
  ["/sales/today", "/work/today"],
  ["/gallery", "/crm/gallery"],
  ["/leads", "/crm/map-pins"],
  ["/map", "/crm/coverage-map"],
  ["/sales/admin/rating-tags", "/crm/rating-tags"],
  ["/sales/complaints", "/crm/complaints"],
  ["/sales/data-quality", "/crm/data-quality"],
  ["/print/price-list", "/sales/catalogue/print"],
  ["/sales/admin/discounts", "/sales/discounts"],
  ["/facilities", "/operations/facilities"],
  ["/planner", "/operations/route-planner"],
  ["/print/run/:id", "/operations/runs/:id/print"],
  ["/sales/batches", "/operations/batches"],
  ["/sales/hours", "/operations/hours"],
  ["/sales/routing", "/operations/routing"],
  ["/sales/schedule", "/operations/schedule"],
  ["/sales/stock", "/operations/stock"],
  ["/sales/stock/buy-list", "/operations/stock/buy-list"],
  ["/sales/stock/on-date", "/operations/stock/on-date"],
  ["/sales/stock/orders", "/operations/stock/orders"],
  ["/my-expenses", "/finance/my-expenses"],
  ["/sales/cheques", "/finance/cheques"],
  ["/sales/cheques/slips/:id", "/finance/cheques/slips/:id"],
  ["/sales/commission", "/finance/commission"],
  ["/sales/commission/month", "/finance/commission/month"],
  ["/sales/payments", "/finance/payments"],
  ["/my-share", "/reports/board"],
  ["/report", "/reports/coverage"],
  ["/sales", "/reports/sales-summary"],
  ["/sales/dashboard", "/reports/sales"],
  ["/sales/forecast", "/reports/forecast"],
  ["/sales/lead-sources", "/reports/lead-sources"],
  ["/sales/reasons", "/reports/reasons"],
  ["/sales/admin/groups", "/people/groups"],
  ["/sales/admin/users", "/people/users"],
  ["/sales/admin/companies", "/admin/companies"],
  ["/sales/admin/data", "/admin/data"],
  ["/sales/admin/holidays", "/admin/holidays"],
  ["/sales/admin/logins", "/admin/logins"],
  ["/sales/admin/rules", "/admin/rules"],
  ["/sales/admin/status", "/admin/status"],
  ["/sales/admin/storage", "/admin/storage"],
  ["/sales/academy", "/learning/academy"],
  ["/sales/academy/lesson/:slug", "/learning/academy/lesson/:slug"],
  ["/sales/academy/manage", "/learning/academy/manage"],
];

const nextConfig = (phase: string): NextConfig => ({
  /* The release tarball ships .next/standalone (server.js plus only the traced node_modules), so the
     server needs no npm install and no SWC to read this file. `next start` still works for CI and dev. */
  output: "standalone",
  // Avatars, cache entries, and held uploads belong to the running instance.
  outputFileTracingExcludes: {
    "/*": ["./data/photos/avatars/**/*", "./data/cache/files/**/*", "./data/held/**/*"],
  },
  /* The background worker's queue library is loaded by Node at run time, not bundled (lib/worker.ts). */
  serverExternalPackages: ["pg-boss"],
  async redirects() {
    return legacyPagePaths.map(([source, destination]) => ({ source, destination, permanent: true }));
  },
  async headers() {
    const CSP = csp(phase === PHASE_DEVELOPMENT_SERVER);
    return [
      {
        source: "/(.*)",
        headers: [
          { key: "Content-Security-Policy", value: CSP },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
      {
        // Files under public/ are served with max-age=0 by default, so the map was
        // re-fetching this 13KB reference boundary on every single load. It's fixed
        // survey data with no version stamp in its URL, hence a day of hard caching
        // plus a week of stale-while-revalidate rather than "immutable" -- a bad copy
        // ages out on its own instead of being stuck in a browser forever.
        source: "/tehran-city-boundary.geojson",
        headers: [
          { key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=604800" },
        ],
      },
    ];
  },
});

export default nextConfig;
