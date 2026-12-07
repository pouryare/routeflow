# Map tiles: our own basemap

Every map in RouteFlow draws its background from this server. No map request goes to a foreign tile host (owner's decision, 2026-10-28; `docs/decisions.md` 10.1).

## How it fits together

| Piece | Where | What it does |
|---|---|---|
| Tile file | `data/map/basemap.pmtiles` (or `ROUTEFLOW_MAP_TILES`) | One Protomaps PMTiles file holding Tehran province's vector tiles, zoom 0 to 15. Not in git. |
| Tile route | `app/api/map/tiles/[z]/[x]/[y]/route.ts`, `lib/mapTiles.ts` | Reads one tile out of the file and answers it gzipped, `Cache-Control: public, max-age=604800`. 204 where the file has no tile, 503 when the file is missing. Public and cookie-free, so a CDN can cache it. |
| Style | `lib/mapStyle.ts` | Protomaps' style (`@protomaps/basemaps`) with Persian names (`name:fa`) in the app's Peyda font. Seven looks in `lib/mapLayers.ts`. |
| Fonts | `public/fonts/PeydaFaNumWeb-*.woff2` | Read by MapLibre through the style's `font-faces`; no glyph server. |
| Sprites | `public/map/sprites/` | Protomaps' v4 icon sheets (light and dark), from `protomaps/basemaps-assets`. |
| Picker thumbnails | `public/basemap-thumbs/` | Drawn by `scripts/gen-basemap-thumbs.mjs` from the running app. |

The phone never downloads the PMTiles file. It asks for small `/z/x/y` tiles like any web map, and the service worker keeps the ones it has seen (`public/sw.js`, cache `map-tiles-v4`).

## Making the file

The extract is cut from the Protomaps daily planet build, which is a foreign host, so do this once on a machine that can reach it, then copy the result to the server.

1. Install the `pmtiles` command (one Go binary, BSD licence) from <https://github.com/protomaps/go-pmtiles/releases>. On a RouteFlow server this is done for you: `routeflow install` and `routeflow upgrade` run `ensure_pmtiles`, which drops the binary in `/usr/local/bin/pmtiles` and records `ROUTEFLOW_PMTILES_BIN` in the secrets, so the Basemap card's build works with no manual step.
2. Pick a build date from <https://maps.protomaps.com/builds/> and cut Tehran province:

   ```bash
   pmtiles extract https://build.protomaps.com/20261027.pmtiles basemap.pmtiles \
     --bbox=50.3,34.8,53.2,36.4 --maxzoom=15
   ```

   The box is Tehran province with a margin. Only the needed byte ranges are downloaded, not the whole planet.
3. Check it: `pmtiles show basemap.pmtiles` should report zoom 0 to 15 and the box above. Write the file size into this page the first time (it has not been measured yet).

## Putting it on the server

1. Copy the file to the server, for example `scp basemap.pmtiles server:/srv/routeflow/data/map/basemap.pmtiles`.
2. If it lives anywhere other than `data/map/basemap.pmtiles` under the app's folder, set `ROUTEFLOW_MAP_TILES=/full/path/basemap.pmtiles` in the app's environment.
3. Restart the app. The file is held open for the life of the process, so a replaced file is only seen after a restart.
4. Check: `curl -sI https://<host>/api/map/tiles/15/21064/12900` answers 200 with `content-type: application/x-protobuf`.
5. Redraw the picker thumbnails from the real file and commit them: `node --experimental-strip-types scripts/gen-basemap-thumbs.mjs https://<host>` (or against `npm run dev`). The ones in the repo were drawn from a test file.

## Arvan CDN

- Cache `/api/map/tiles/*` and `/map/sprites/*` by path. The route sets `Cache-Control: public, max-age=604800` and sends no cookie, and Arvan caches it like any static file.
- Each tile is a few kilobytes, far under Arvan's 100 MB cache limit per file. That limit is why the tiles are cut out on the server instead of the phone reading the PMTiles file by byte range through the CDN.
- The response varies by `Accept-Encoding` (gzip or not). Keep that header in the cache key, or let Arvan store the gzip copy only.
- After replacing the file, purge `/api/map/tiles/*` on the CDN, or wait out the 7 days.

## Resolution policy: online-first, local-first

The tile route resolves each tile through a policy the platform owner sets on `/admin/status` (saved in `platform_settings`, seeded from the environment):

- `online-first` (default): try `ROUTEFLOW_MAP_ONLINE_TILES` (an `/z/x/y` URL template) first; on any network, HTTP, content-type, or empty-body failure, fall back to the retained local archive. A 200 HTML error page is never served as a tile.
- `local-first`: read the local archive first; try online only on a local miss.

A genuine miss (open sea, outside the extract) is `204`; `503` only when neither source can serve the tile. The browser always calls this server — no map request goes to a foreign host directly.

Deep zoom (z>15) is raster: no vector source above carries real detail there, so the tile route proxies raster PNGs tried in order (staggered, so a healthy first host costs one request) across tile.openstreetmap.org, tile.openstreetmap.de, and Stadia `osm_bright` when `ROUTEFLOW_STADIA_API_KEY` is set in the server secrets. Raster fetches identify the app with the `CONTACT_EMAIL` env value, per the OSMF tile policy. The deep source carries the extra Stadia/OpenMapTiles credit.

## Map API keys

The two keyed candidates (Protomaps vector ≤15, Stadia raster >15) can be managed from the basemap card's «کلیدهای سرویس نقشه» section: the owner pastes a key, tests it against one real tile, and saves it sealed in `platform_secrets` (AES-256-GCM under `SESSION_SECRET`, purpose `map-keys`) — live immediately, no restart. The page shows only masked state (configured? last 4? panel vs server env?); the full key is never returned. Writes require the authenticator step-up (`owner_settings`). Precedence: panel value, then the env copy (`ROUTEFLOW_PROTOMAPS_API_KEY` / `ROUTEFLOW_STADIA_API_KEY` via `routeflow secrets set`), then none. If `SESSION_SECRET` rotates, sealed keys stop opening: the resolver falls back to env and the card prompts to re-enter. `CONTACT_EMAIL` (tile User-Agent identity) stays env-only and is shown read-only in the same section.

## Managing it from the dashboard

On `/admin/status` (platform owner only) the Basemap card shows the active mode, the archive path/size, and the refresh source, and offers:

- **دانلود فایل** — `GET /api/admin/map/download` streams `basemap.pmtiles` as an attachment.
- **بازسازی اکنون** — `POST /api/admin/map/refresh` runs the extract now (platform-owner session or `x-sweep-token`).
- The policy fields (mode, online tiles, refresh source, path, bbox, maxzoom) save through `POST /api/admin/map/settings`.

A replaced archive is only read after `systemctl restart routeflow`: `readTile()` holds the old file open for the life of the process. The card says this after a refresh.

`scripts/refresh-basemap.mjs` reads only the environment, not `platform_settings`; drive it through `POST /api/admin/map/refresh` (or the weekly timer) so the owner's saved source and path are used. Running the script by hand ignores them.

## Refreshing

OpenStreetMap changes slowly for our purposes. The install writes `routeflow-map.timer` (weekly, `scripts/run-sweeps.mjs map`), which runs `scripts/refresh-basemap.mjs`: `pmtiles extract` from the configured source into a temp file, `pmtiles show` to validate, then an atomic rename over `data/map/basemap.pmtiles`. On failure the temp file is deleted and the last good archive is kept. After a refresh, restart the app and purge the CDN. Phones pick the new tiles up as their cached ones age out; bump `TILE_CACHE` in `public/sw.js` to force it.

## Credit

The data is © OpenStreetMap contributors under the ODbL, and the style is Protomaps'. Both are credited in the map's corner (`OSM_ATTRIBUTION` in `lib/mapStyle.ts`). Keep that credit when changing the map.

## Still foreign

Routes (`lib/osrm.ts`, `router.project-osrm.org`) and address search (`components/searchbox/searchBoxStore.ts`, `nominatim.openstreetmap.org`) still call public foreign servers. Self-hosting OSRM and Nominatim on the same Tehran extract is the next step (`docs/decisions.md` 10.2).
