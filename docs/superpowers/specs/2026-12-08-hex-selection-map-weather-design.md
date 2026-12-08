# Hex selection gestures + whole-map weather intelligence — design

Date: 2026-12-08 · Status: awaiting owner approval · Branch: `feat/hex-selection-map-weather` (to create)

## Intent and why

The shipped honeycomb works, but the owner found multi-select undiscoverable:
a browse tap only opens one cell's stats, painting hides behind a panel toggle
and applies only on release, and the selection renders as a thin outline with
no fill. The owner approved **Option A (unified gestures)** plus **selection
intelligence**, **saved-area upgrades**, and **whole-map weather/air features**
("i liked all of them").

## Goals / non-goals / anti-goals

Goals:
1. Tap toggles a hex cell into an accumulating selection; hold+slide (mobile)
   or Ctrl+drag (PC) paints; plain drag still pans. Live filled highlight.
2. Selection intelligence: live summary, grow-by-one-ring, filter/plan the
   working selection without saving, fit-to-selection, and a save-sheet
   checkbox that really assigns customers.
3. Saved-area upgrades: rename, clone, merge, deep-link, coverage stats.
4. Whole-map: today chip, time scrubber (day selector), recency halo on pins,
   next-stop route preview on the map, saved map views, measure/radius,
   offline-tile status badge.
5. Weather/air on the map: condition/air tint layer with day selector,
   driver briefing strip, best-window planner, pollution×zone warnings,
   seasonal foresight notes — all labelled honestly (model estimate, fetched-at).

Non-goals: box/lasso select, brush thickness, per-cell period compare API,
live sensor networks, new weather provider, changing role gates.

Anti-goals: breaking pad/pan, pin-hold fan, district editor, or any existing
map layer; showing stale weather as live; showing CAMS air as official.

## Approaches considered

- A. Unified gestures (chosen): tap = toggle, hold/Ctrl = paint, drag = pan.
  Smallest change matching the owner's mental model; no mode to discover.
- B. Modes + feedback only: less discoverable; rejected by owner.
- C. Full toolset (box/lasso/brush): powerful but heaviest mobile UI; deferred.

## Current state (audit, grounded)

- [`HexLayer`](../../components/coverage/HexLayer.tsx): `useHexStatsTap` (browse
  tap → stats popup only), `useHexPaintStroke` (paintMode-only, applies on
  release, no live preview), selection = amber line-only layer, saved area =
  violet line-only layer. `dragPan` disabled only in paint mode.
- [`HexSection`](../../components/coverage/HexSection.tsx): paint toggle in the
  right panel; save sheet's "move customers after save" checkbox only toasts
  (known gap from v0.3.11).
- [`CoverageMap`](../../components/CoverageMap.tsx): `hexSelected` state,
  `toggleHex/toggleHexMany/undoHexStroke`; active-area filter + plan-today
  banner; `data-map-control-shell` overlay region; `NextStopBar` mounted.
- Pin hold: [`usePinHold`](../../components/coverage/usePinHold.ts) +
  [`lib/pinFan`](../../lib/pinFan.ts) — 450 ms hold, 10 px slop, on the
  `customers` layer. Hex hold must not steal pin holds.
- Weather: [`lib/repo/weather.ts`](../../lib/repo/weather.ts) — keyless
  Open-Meteo, `weather_snapshots` keyed (round2 lat, round2 lng, date),
  `refreshOrgForecast` covers ~60 customer cells × today/+1/+2,
  `snapshotFor`, `snapshotsInRange`, `runWeatherAdjustment` (tenant-resolved
  capacity factors, cold-chain cap). Conditions: six codes in
  [`lib/weather/conditions.ts`](../../lib/weather/conditions.ts); Persian labels
  + severity order in [`lib/weather/calendarForecast.ts`](../../lib/weather/calendarForecast.ts).
- Air: [`lib/weather/openMeteoAir.ts`](../../lib/weather/openMeteoAir.ts) —
  CAMS via Open-Meteo, `parseAirQuality`, `dayAirBand`, labels MUST keep
  «تخمین». `fetchAirQuality` exists but results are **not stored**; no
  air table. Calendar uses it ephemerally today.
- Zones: [`lib/trafficZones.ts`](../../lib/trafficZones.ts) — طرح (permit) vs
  pollution ring (quota), different schedules.
- Layers: [`OVERLAYS`](../../lib/mapLayers.ts) — traffic_zone, low_emission,
  districts, customers, facilities, heatmap, hex, corridor. Layer prefs are
  per-device localStorage; manager-only hex gate via `MANAGE_ROLES`.

## UI blueprint (pourya_ui)

### Placement (per CLAUDE.md reachability rule)

- Roles: managers (`platform_owner`, `owner`, `group_manager`) for hex
  selection/saved areas (unchanged gate). Weather/today chip: any role that
  can open the coverage map; planning intelligence follows existing
  route-planner gates. No new nav destination; ≤2 taps from the map.
- Screen: coverage map. Gesture layer on the map canvas; floating selection
  toolbar inside `data-map-control-shell`, bottom-centre above `.bottomnav`
  safe-area; today chip top-start inside the same shell; day selector under
  the chip / in the layers panel; briefing strip in route planner + run sheet
  (existing surfaces, not a new page).
- Panel keeps metric/res controls and the saved-area list; the paint-mode
  toggle is removed (gestures replace it) — panel text updated.

### Gesture contract (the core fix)

| Gesture | Context | Result |
|---|---|---|
| Short tap (no hold, minimal drift) on a hex cell | hex layer on, not on a pin | Toggle that cell in/out of selection; filled+outlined immediately |
| Hold 450 ms (≤10 px drift), then slide | touch, hex on, not on a pin | Enter paint; crossed cells preview live (filled), commit on release as one undoable stroke |
| Ctrl held + pointer drag | mouse, hex on | Same paint stroke |
| Plain drag | hex on | Map pan (unchanged) |
| Hold + release without sliding | hex on, not on a pin | Stats popup for that cell (unchanged behaviour, now reachable without a mode) |
| Hold on a customer pin | pin layer | Existing pin fan wins; no hex action |
| Second finger / pinch | any | Cancel pending hold/paint; map zoom/pitch as today |

Rules:
- Browse tap toggles; stats move to hold-and-release and to a small ⓘ inside
  the selection toolbar per-cell? No — stats popup only via hold-and-release
  and via tapping a selected cell's count in the toolbar summary sheet.
  (Design decision: tap = toggle wins; stats remain one gesture away.)
- Paint stroke direction from first cell (add if unselected, remove if
  selected), applied live as preview, committed on release; one-stroke undo
  unchanged.
- While painting, `dragPan` disabled; re-enabled on release/cancel; also
  disabled during Ctrl-drag only.
- Keyboard: Ctrl+drag is pointer-only; add keyboard path — focus the map,
  arrow keys move a virtual cell cursor, Space toggles, Enter opens stats.
  (ARIA: canvas gets `aria-label` describing selection count; toolbar is
  real buttons.)
- Haptics/sound: obey `lib/fx.ts`; a soft tick on stroke commit only if
  sounds enabled. Reduced motion: no pulse animations.

### Floating selection toolbar (new, in control shell)

Appears when `hexSelected.size > 0`, bottom-centre, RTL, ≥44px targets,
clears `.bottomnav` + safe-area:
- Summary text: «N خانه» + live counts (customers inside, revenue 90d if the
  metric data is loaded) — count-up via existing Persian number formatting.
- Buttons (icon + label, verb-dictionary icons):
  - ذخیره (save icon) → existing save sheet (with real assign checkbox behaviour)
  - فیلتر مشتری‌ها (filter icon) → apply working selection as customer filter
    (same mechanism as active area, ephemeral, one tap to clear)
  - افزودن به برنامهٔ امروز (calendar-plus) → bulk endpoint, unchanged
  - یک ردیف بزرگ‌تر (expand icon if exists, else plus) → grow selection by
    grid ring (H3 `gridRing`) around each selected cell, capped at 2,000 cells
  - نما (eye/maximize) → fit bounds to selection
  - واگرد (refresh) → undo last stroke
  - پاک‌کردن (x) → clear selection (undoable via toast/toolbar reappear? No —
    clear is one tap but undo ref keeps last stroke; specify: clear-all is
    itself undoable once)
- On-map hint: when hex on and selection empty, a transient hint chip
  «برای انتخاب خانه‌ها لمسی نگه دارید و بکشید» near the toolbar anchor,
  dismissible, shown until first successful paint (per-device localStorage).

### Selection rendering

- Selected cells: filled amber (opacity ~0.35) + 2.5px amber outline —
  visible interior even where cells are empty. Live preview stroke uses the
  same style at higher opacity; committed selection slightly lower.
- Saved active area: violet FILL + outline (upgrade from line-only) so an
  area reads as a territory at a glance. Working selection and active area
  can coexist; area drawn under working selection.
- z-order: basemap → weather tint → hex metric fill → grid lines → saved
  area → selection → pins (pins always top/interactive).

### Right panel changes

- Remove paint toggle button + its help text; replace with gesture hint
  lines (tap/hold/Ctrl) and keep undo/clear/save reachable both in panel and
  toolbar (never gesture-only; panel buttons remain).
- Saved-area rows gain: rename (inline sheet reuse), clone, merge-into
  (pick target area), copy-link (deep link `?hexArea= id>`), coverage stats line (customers inside, visited-in-30d inside).
- Save sheet: after successful save with "move customers" checked (owner +
  group chosen), call the existing assign endpoint for the new area id and
  toast its result; on assign failure, area stays saved and the error names
  the retry (per-area assign button).

### State matrix (every new surface)

| Surface | Loading | Empty | Populated | Error | Disabled/unauthorized |
|---|---|---|---|---|---|
| Selection toolbar | n/a (local state) | hidden | count + actions | plan/filter errors toast, selection preserved | hidden entirely when hex off or role lacks hex |
| Working-selection filter | instant (local customers) | toast «مشتری‌ای در این محدوده نیست» | banner like active area with clear | n/a | must not leak customers outside the manager's scope — filter applies after existing `filteredCustomers` scoping |
| Grow-ring | instant (client H3) | n/a | selection grows, count updates | cap hit toast «سقف انتخاب پر شد» | hidden when selection empty |
| Today chip | skeleton dot | weather unavailable → «هواشناسی موجود نیست» muted | condition labels + air band (تخمین) + طرح active now | fetch fail → muted chip, map unaffected | visible to all map roles; numbers follow existing weather read gates |
| Day selector | — | days beyond stored snapshots marked «داده‌ای نیست» | tint updates per day | refresh button (manager) spins, error toast | read-only for non-managers |
| Weather tint layer | previous day stays until new loads | unknown cells un-tinted (never fake-blue) | per-cell worst condition colour + legend | stale banner «اطلاعات قدیمی است — بروزرسانی» | layer toggle in layers panel; off by default |
| Briefing strip | skeleton lines | neutral «هوای امروز مناسب است» only when data says clear | conditions + capacity % + cold-chain warning | missing snapshot → no strip (never invent) | follows route-planner roles |
| Saved-area upgrades | row spinners | — | rename/clone/merge/link/stats inline | 404 toast, list unchanged; merge conflict reloads list | non-creator sees shared areas read-only (no rename/delete/merge-write) |
| Recency halo | — | never-visited = neutral ring | ring colour by last visit/order age | no coords → no ring | legend entry in map keys |
| Route preview | computing spinner | no stops → hidden | ordered path + totals | solver fail → list-only fallback | driver own runs only (existing gates) |
| Measure/radius | — | no centre picked → hint | radius km chip draggable, counts inside | counts scoped like map | managers for debt sums; counts-only for others per existing map gates |
| Offline badge | — | unknown → hidden | «این ناحیه آفلاین آماده است» | tile pack too large → explain + suggest smaller area | per-device only |

### Workflows (UI traces)

1. Happy paint: hex on → hold 450 ms on empty cell → slight vibration if fx
   on → slide across 12 cells (live amber fill) → release → toolbar shows
   «۱۲ خانه · ۴۳ مشتری» → tap افزودن به برنامهٔ امروز → toast added/skipped →
   selection persists for save/filter.
2. Tap toggle: tap cell A (fills), tap cell B (fills), tap A again (unfills);
   undo restores last stroke/tap.
3. PC paint: Ctrl+drag paints; without Ctrl the same drag pans. Hint text
   teaches both.
4. Filter without saving: paint → فیلتر مشتری‌ها → map shows only inside
   customers + clear banner; clearing restores.
5. Save+assign: paint → ذخیره → name/shared/group + move checkbox (owner) →
   save ok → assign runs → toast «N مشتری منتقل شد» or error with retry.
6. Area upgrades: rename inline; clone creates «نام (کپی)»; merge picks a
   second area (same res required) and unions cells into the target (creator
   only on both); copy-link opens the map with `?hexArea=<id>` loading that
   area if visible to the caller, else a «دسترسی ندارید» notice.
7. Weather day: layers → هواشناسی → pick فردا → tint repaints from stored
   snapshots; missing day shows marked-empty state + manager refresh.
8. Briefing: route planner date with rain → strip shows condition +
   effective stops; frozen into run as today (unchanged server behaviour).

### Failure modelling — UI (pre-mortem / post-mortem / red-team)

Pre-mortem (future failures):
- Hold-to-paint feels like lag when the user wanted to pan: mitigate with
  450 ms threshold matching pin hold, immediate visual tick at threshold,
  and pan remaining the default gesture; measure in browser pass.
- Toolbar covers pins at bottom: place above bottomnav, max-width, collapses
  to count+save on narrow heights; pins remain tappable around it.
- Colour-only weather tint misleads colour-blind users: legend with labels +
  worst-condition icon in chip; never colour alone (repo rule).
- Grow-ring explodes at res 7 viewport-wide selections: cap 2,000 cells with
  toast; ring computed client-side chunked, no server call.

Post-mortem (simulated incidents):
- Paint stroke committed but filter applied to stale customer list → filter
  derives from current `customers` state each render; counts recomputed from
  the same derived list (single source).
- Deep-link to a private area of another manager → API returns 404-equivalent
  shape; UI shows دسترسی ندارید, does not reveal the area exists.
- Refresh weather returns partial cells → unknown cells stay un-tinted and
  chip says «برخی نواحی داده ندارند»; never interpolate silently.

Red-team (UI probes):
- Rapid tap/hold alternation, second-finger pinch mid-paint → stroke cancels,
  selection unchanged (spec'd), undo stack not corrupted.
- Hold starting on a pin then sliding onto hex cells → pin fan wins; hex
  paint must not also start (hit-test order: pins first).
- Zoomed to res 8 at city level (grid refused >4,000 cells) → hex gestures
  inert with the existing zoom hint; no phantom selection.
- RTL mirroring errors in toolbar order → test at 390×844 RTL screenshot.

## Backend blueprint (pourya_backend)

### Invariants (never violated, client or server)

- Hex areas: manager-only (`MANAGE_ROLES`); tenant-scoped by
  `organization_id`; private areas visible only to creator; shared to org
  managers; writes (rename/delete/merge/clone) creator-only; territory move
  owner-only. Cell lists validated server-side (res 7/8, valid H3 ids, ≤2,000).
- Working-selection filter/plan: plan endpoint keeps per-customer
  `canReachEntity` pre-check; filter is client-side over already-scoped data.
- Weather snapshots are global (no org column — a forecast for a lat/lng is
  not tenant data); capacity factors stay tenant-resolved as today.
- Air data is CAMS model output: every API/UI surface labels «تخمین مدل» and
  carries `fetched_at`; stale (>6 h for today view) is marked stale, never
  silently presented as live.
- No endpoint returns rows outside the caller's tenant/visibility scope;
  invisible resources answer 404-shaped, not 403, where existence is the leak.

### API changes

1. `PATCH /api/map/hex-areas` (new) — rename one area.
   - Manager role; body `{ id, name }`; name trimmed 1–80 (same rule as POST).
   - Creator-only: invisible or non-creator → 404-shaped error.
   - Updates `name`, `updated_at`; returns `{ ok: true, area }` (cells unchanged).
2. `POST /api/map/hex-areas` extensions — clone + merge via explicit actions
   on the same collection route to avoid route sprawl:
   - Clone: `{ action: "clone", id }` → new row, name «نام (کپی)» (truncated
     to 80), same visibility/group/cells; creator = caller. Transactional
     copy (area + cells in one tx). Returns 201 `{ ok, id }`.
   - Merge: `{ action: "merge", into_id, from_id }` → union of cells into
     `into_id` (creator must own both; same `res` required, else 400 Persian
     error); `from_id` area is **not** deleted (merge = union copy, delete
     stays explicit) — safer and reversible. One tx: insert missing cells
     (`ON CONFLICT DO NOTHING`), cap 2,000 → 400 with rollback.
   - Existing create body stays backward-compatible (no `action` = create).
3. `GET /api/map/hex-areas?stats=1` (extension) — coverage stats per visible
   area: customers inside (by cell membership over scoped customers with
   coords), visited-in-30d inside. Computed in repo with one join over
   `hex_area_cells` × customers-at-res (client sends nothing; server computes
   cell per customer via existing H3 helper in SQL? No — customers don't store
   h3. Compute in repo by fetching scoped customers' lat/lng + area cells and
   mapping in memory, capped by existing customer query limits; document the
   shortcut). Stats are best-effort counts, labelled as of fetch time.
   - Alternative accepted in design: stats computed client-side from already
     loaded customers (zero server cost, always consistent with the map).
     **Decision for implementation: client-side first** (reuse
     `latLngToCellSafe` membership test the filter already uses); server
     endpoint only if counts must include customers the map didn't load.
4. Weather map feed: `GET /api/map/weather?date=YYYY-MM-DD` (new, manager+read
   roles per map gates — read is opener-level like the existing weather read).
   - Returns stored snapshot rows for that date (all cells), each with
     `conditions[]` (server-classified via `conditionsFor`), plus `fetched_at`
     per row aggregated as `oldest_fetched_at`; unknown cells are simply
     absent (client renders un-tinted), never fabricated.
   - Date validated ISO; range today−1 … today+16 else 400. No external call
     inside the read (stored data only) — refresh stays the existing
     manager-only `POST /api/sales/weather/refresh`, extended to accept
     `days: 7` so the scrubber range can be pre-fetched.
   - Cache: response is date-keyed; client caches per date in memory only.
5. Air feed: persist what `fetchAirQuality` already parses.
   - New table `air_snapshots` (lat_r, lng_r, forecast_date, pm2_5, pm10,
     aqi, band, fetched_at; unique per cell+date) — expand-only migration,
     global table (no `organization_id`, exempt like `weather_snapshots`
     with a written reason), RLS not applicable (no org column) — mirrors
     weather_snapshots treatment; grants to `routeflow_app`.
   - `refreshOrgForecast` also refreshes air for the same cells/days
     (best-effort: air failure never fails weather, existing rule).
   - `GET /api/map/air?date=` returns stored bands + concentrations +
     `fetched_at`; every payload includes `model: "cams-estimate"` and the UI
     renders «تخمین مدل CAMS» from `AIR_BAND_LABEL_FA` constants.
   - Band computed server-side by `dayAirBand` at write time (single rule).
6. Briefing/best-window: pure helpers over stored daily snapshots +
   `weatherAdjustment` (existing). Best-window v1 = daily granularity:
   per-day worst condition + capacity factors for the run's centroid (already
   frozen at plan time). Hourly best-window is explicitly deferred (needs
   hourly storage — out of scope).
7. Pollution×zone warning: pure client/server-shared helper combining
   `dayAirBand` + zone membership of run centroid + existing zone schedules;
   wording from one constants file; no new data.

### Schema changes

- `air_snapshots` (above), expand-only, squawk-clean, Kysely types regenerated.
- `hex_areas`: no new columns (rename uses `name`+`updated_at`; clone/merge
  are row operations). Index exists on `(organization_id, created_by)`;
  merge/clone read cells by PK — sufficient.
- No change to `hex_area_cells`, `weather_snapshots`, `capacity_factors`.

### Transactions & concurrency

- Clone/merge: single `db.tx`; merge checks res equality and both-creator
  inside the tx (re-read rows) to avoid TOCTOU on simultaneous edits.
- Rename: single UPDATE … WHERE id AND created_by (creator check in SQL).
- Assign-after-save (UI-triggered second call) stays two requests; if assign
  fails the area remains saved (documented, retry via per-area button).
  Server-side combined endpoint rejected: assign has its own owner-only
  semantics and audit, keep separate.
- Weather/air refresh: external fetch outside any tx (existing pattern);
  upserts idempotent per cell+date.

### Error model

- 400 Persian messages for validation (house style), 404-shaped for
  invisible/non-owned areas, 403 only for role-gate failures that reveal
  nothing per-resource. Weather endpoints: missing data is a 200 with empty
  sets + `fetched_at: null`, never a 500; upstream failure on refresh keeps
  stored rows and reports `written: 0` (existing contract).

### Failure modelling — backend

Pre-mortem: air refresh doubles external calls per sweep → keep cell count
cap (60) and 3-day default; scrubber 7-day refresh is manager-triggered only.
Merge of two 2,000-cell areas silently exceeding cap → tx rollback + 400.
Stats-by-membership over all customers grows slow → client-side decision
above avoids a server hot path entirely.

Post-mortem: partial air write (some cells) → band missing renders as
«داده‌ای نیست», never interpolated. Clone tx interrupted mid-cells → tx
rollback, no orphan area (same guarantee as create today).

Red-team: clone/merge another tenant's area id → visibility check in tx →
404-shaped. Merge areas of different res → 400. Oversized payloads → existing
2,000-cell + JSON parse guards. Weather date abuse (`date=..%2F..`) → strict
ISO regex + range check. Air endpoint must never be wired to present CAMS as
official — label constant asserted by existing air tests.

## Whole-map quick wins (in scope, UI-led)

- Today chip (weather worst condition + air band تخمین + طرح active) — from
  the new weather/air feeds for the viewport centre cell.
- Day scrubber: امروز/فردا/+۳/+۶ chips driving weather tint + zone-active
  state; beyond stored range shows marked-empty + refresh.
- Recency halo: ring on customer pins by last visit/order recency buckets
  (data already on the map client); legend + colour-blind-safe shapes
  (ring dash patterns differ per bucket, not colour alone).
- Next-stop route preview: ordered polyline through today's planned stops
  (existing plan data + routing order), tap stop → customer panel.
- Saved map views: reuse `saved_views` scope pattern with a map scope —
  store camera+layers+filters per user; one-tap restore from layers panel.
- Measure/radius: centre tap + radius chips (۱/۲/۵ km), counts inside via
  local customer set; debt sums only where existing gates allow.
- Offline badge: read existing tile-pack/cache state if present; else a
  static «نقشهٔ این ناحیه آفلاین دانلود نشده» affordance linking to the
  existing offline flow — verify during implementation, build only if a
  real hook exists (no fake status).

## Tutorials, copy, what's-new

- Update `page-map-hex` tutorial: tap/hold/Ctrl gestures, toolbar actions.
- New `data-tour` ids: `hex:toolbar`, `hex:grow`, `map:weather-chip`,
  `map:day-scrubber`; Persian `text` + romanized `say`.
- Voice clips regenerated for changed steps (same PR).
- What's-new line for gesture change (behaviour change people will notice).
- Button-icon dictionary: every new button wears its verb's icon
  (calendar-plus, save, filter, refresh, x, trash, eye) — CI-enforced.

## Verification criteria (pourya step 6)

Automated:
- Gesture model unit tests: tap toggle accumulation, hold threshold timing
  (injectable clock), stroke add/remove direction, pinch cancel, pin-priority.
- Pure helpers: grow-ring (≤ cap, dedupe), selection membership/counts,
  weather cell→condition mapping (unknown stays unknown), air band passthrough.
- Repo/API tests: rename/clone/merge (ownership, res mismatch, cap rollback,
  cross-tenant invisible), weather feed (date validation, empty-not-error),
  air persistence upsert + stale labelling payload.
- Existing nets must stay green: architecture ratchet, mobile rules,
  button-icons/a11y, tenancy/RLS (new table registered or exempt with reason),
  kysely-codegen verify, check-migrations.
Browser (owner rule, disposable DB, 390×844 RTL + desktop):
- Reproduce first: touch hold-paint + Ctrl-drag paint on the current build,
  then verify the fix: tap accumulates 2+ cells with fill, hold paints,
  plain drag pans, pin hold intact, toolbar actions, weather tint for
  today/tomorrow, chip + scrubber, light+dark screenshots inspected.

## Cross-cutting resolutions

- UI optimistic paint vs backend: selection is client-only until save/plan;
  plan endpoint revalidates reach per customer (existing) — no optimistic
  server state to reconcile.
- Weather freshness vs UI honesty: feeds carry `fetched_at`; UI marks stale
  instead of hiding; refresh remains manager-triggered (no client-triggered
  external fetch from read endpoints).
- Air "live prediction" wording: CAMS is a model forecast/reanalysis — UI
  copies say پیش‌بینی/تخمین, never رسمی/زنده قطعی.
