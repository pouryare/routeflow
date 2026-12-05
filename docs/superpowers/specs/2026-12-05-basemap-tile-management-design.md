# Basemap tile management design

Date: 2026-12-05

## Intent

The deployed map is blank because `/api/map/tiles/...` returns 503: the server cannot read the PMTiles archive at the path resolved by `MAP_TILES_FILE`. The platform owner needs an end-to-end way to keep `data/map/basemap.pmtiles` present and current without committing map data to GitHub.

The tile API must support configurable runtime resolution. The default is online-first: try the configured online tile source and fall back to the retained local archive when the source is unreachable. `ROUTEFLOW_MAP_MODE=local-first` must force local resolution for verification and for deployments that disable the online path.

While the server can reach the foreign source, refresh should keep the Tehran extract current. If access is revoked or refresh fails, the system must retain the most recently valid archive and continue serving it. When access returns, refresh resumes automatically.

## Goals

- Add a platform-owner-only Basemap tile management section to the dashboard.
- Download the current archive from a platform-owner-only route.
- Persist runtime policy in PostgreSQL using the existing `platform_settings` pattern, with environment defaults.
- Default to `online-first`; support `local-first` without changing code.
- Preserve 204 for a genuine miss and 503 only when neither online nor retained local can satisfy a request.
- Keep `/data/map/` gitignored and never commit map archives.
- Refresh weekly with `pmtiles extract`, using configurable source, bbox, and maxzoom.
- Atomically replace the archive only after successful validation; retain the last good file on failure.
- Expose the active mode, source, archive path, refresh schedule, and last-good state in the dashboard.
- Add tests for online-first, local-first, source changes, retained fallback, refresh success, and dashboard persistence.

## Non-goals

- No map data in git.
- No browser requests to foreign tile hosts; the browser always calls this server's `/api/map/tiles/{z}/{x}/{y}`.
- No new scheduler framework; use systemd and the existing sweep-token pattern.
- No automatic service restart from a web request.

## Approaches

1. **Chosen: PostgreSQL platform settings plus extract refresher.** Store runtime overrides in `platform_settings`, seeded from environment variables. The resolver reads the policy through a repo helper. The refresh script extracts from a configurable source into a temp file, validates it, and atomically replaces the archive.
2. File-based settings under `/data/map/`. Rejected because the repo already has a platform settings table and file persistence duplicates backup, validation, and test paths.
3. Direct archive download refresh. Simpler, but requires a separately hosted complete archive and loses the documented extract flow.

The owner selected approach 1.

## Configuration and persistence

Environment variables provide defaults and first-boot seeds:

- `ROUTEFLOW_MAP_MODE`: `online-first` (default) or `local-first`.
- `ROUTEFLOW_MAP_ONLINE_TILES`: online `/z/x/y` tile URL template used by the resolver. Required for online-first.
- `ROUTEFLOW_MAP_SOURCE`: refresh source for `pmtiles extract`; defaults to the documented Protomaps build URL.
- `ROUTEFLOW_MAP_REFRESH_SOURCE`: optional distinct refresh source; defaults to `ROUTEFLOW_MAP_SOURCE`.
- `ROUTEFLOW_MAP_TILES`: archive path; otherwise `path.join(process.cwd(), "data", "map", "basemap.pmtiles")`.
- `ROUTEFLOW_MAP_BBOX`: local extract bbox. Default `50.3,34.8,53.2,36.4`.
- `ROUTEFLOW_MAP_MAXZOOM`: local maxzoom. Default `15`.
- `ROUTEFLOW_MAP_REFRESH_SCHEDULE`: documented weekly systemd schedule; the timer is installed by `deploy/routeflow`.
- `ROUTEFLOW_PMTILES_BIN`: optional pmtiles binary path.
- `SWEEP_TOKEN`: existing cron token.

Persist runtime overrides in `platform_settings` with keys prefixed `map_`:

- `map_mode`
- `map_online_tiles`
- `map_refresh_source`
- `map_tiles_path`
- `map_bbox`
- `map_maxzoom`

The existing `platform_settings` table is not tenant-scoped, already granted to `routeflow_app`, and already used by [`setPlatformSetting()`](lib/repo/companyDomains.ts:61). No migration is required for the key/value table itself. A migration is required only if the implementation chooses a dedicated validated settings table instead.

Environment values seed missing keys through a system-scope write. Saved values win afterward. All values are validated before saving. `platform_settings.value` is limited to 200 characters, so validation must reject longer URLs and paths.

## Tile resolver

`lib/mapTiles.ts` will expose a resolver used by the unchanged route:

- `online-first`: fetch the configured online tile URL; on network, HTTP, content-type, or empty-body failure, use `readTile()` from the retained local archive.
- `local-first`: use `readTile()` first; try online only if local misses or is unavailable.
- Return 204 only for a genuine miss from the selected resolution path.
- Return 503 only when neither source can satisfy the request.
- Preserve `Content-Type: application/x-protobuf`, cache headers, and existing route shape.
- Log resolver failures with mode, source, and reason.

The resolver must not treat a 200 HTML error page as a tile. Require `content-type: application/x-protobuf` or a nonempty protobuf payload before returning online bytes.

## Refresh and cron

`scripts/refresh-basemap.mjs` will:

1. Load persisted policy merged with environment defaults.
2. Resolve the destination archive path.
3. Create a temp file in the destination directory.
4. Run `pmtiles extract <refresh-source> <temp> --bbox=<bbox> --maxzoom=<maxzoom>`.
5. Validate with `pmtiles show <temp>`.
6. fsync and atomically rename over the destination.
7. On failure, delete temp, retain the existing archive, and exit non-zero.

`POST /api/admin/map/refresh` accepts either a platform-owner session or `x-sweep-token`. It runs the refresher and returns status. Add `map` to `scripts/run-sweeps.mjs` and a weekly systemd service/timer in `deploy/routeflow`.

A successful replacement requires `systemctl restart routeflow` before `readTile()` uses the new archive. The dashboard must say this plainly.

## Dashboard

On `/admin/status`, for platform owners only, add a Basemap tile management card with:

- Active mode and online tile source.
- Archive path, size, modified time, and last-good state.
- Refresh source, bbox, maxzoom, schedule, and cron endpoint/token presence.
- Download button to `GET /api/admin/map/download`.
- Refresh now button to `POST /api/admin/map/refresh`.
- Runtime policy controls for mode, online tile URL, refresh source, archive path, bbox, and maxzoom, saved through a platform-owner-only settings route.

`GET /api/admin/map/download` requires a platform owner, streams the archive as an attachment, and sends `Cache-Control: no-store`.

## Security and operations

- Preserve `/data/map/` in `.gitignore`.
- Do not write archives under tracked directories.
- Use atomic replacement and retained last-good fallback.
- Restrict all routes and controls to platform owners with `requireRole` and, where appropriate, `withDbScope("all")`.
- Add the new sweep token path to `proxy.ts` only for `/api/admin/map/refresh`.
- Update `.env.example`, `docs/map-tiles.md`, and deployment documentation.
- Ensure backup/restore includes `platform_settings`; no map archive backup is added to git.

## Tests

- Online-first serves online and falls back locally on network, HTTP, content-type, and empty-body failures.
- Local-first serves local and only falls back online on a local miss.
- Source changes alter resolver behavior.
- Retained fallback preserves the last good archive after failed refresh.
- Refresh success atomically replaces the archive and reports restart requirement.
- Dashboard settings persist in `platform_settings` across process restart and are platform-owner-only.
- `platform_settings` remains outside tenant isolation checks.
- Proxy and tenancy route tests cover the new API routes.