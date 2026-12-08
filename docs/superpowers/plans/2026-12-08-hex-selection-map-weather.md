# Hex selection gestures + map weather intelligence Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the paint-mode hex selection with unified tap/hold/Ctrl gestures + live filled highlight + floating toolbar, add selection intelligence (summary, grow-ring, filter/plan without saving, fit, real save+assign), saved-area upgrades (rename/clone/merge/link), and a whole-map weather/air layer with day scrubber, today chip, briefing strip, recency halo, route preview, saved map views, and measure/radius.

**Architecture:** UI contract first (pourya_ui): a pure gesture state machine in `lib/hexGestures.ts` drives `HexLayer`; `CoverageMap` owns selection state + toolbar; weather tint is a new `WeatherLayer` fed by stored snapshots. Backend second (pourya_backend): hex-area PATCH/clone/merge, stored weather/air map feeds, expand-only `air_snapshots` migration. Whole-map quick wins last, each behind its existing gate.

**Tech Stack:** Next.js 16 / React / TypeScript, MapLibre GL via `@vis.gl/react-maplibre`, `h3-js` 4.5.0, PostgreSQL (Kysely/raw repo pattern), Vitest + Postgres test harness (`npm test --  file>`), ESLint, `npm run check:mobile`, `npm run check:architecture`, Playwright on a disposable DB.

**Spec:** `docs/superpowers/specs/2026-12-08-hex-selection-map-weather-design.md`

## Global Constraints

- Hex selection/areas stay manager-only (`MANAGE_ROLES`); every button shows only to roles whose API gate lets it through.
- `hex_areas` carries `organization_id`; `air_snapshots` is global (no org column) and must be exempted in `tests/tenancy-schema.test.ts` with a written reason, like `weather_snapshots`.
- New migration is expand-only (`-- rf: expand-only`), squawk-clean, Kysely types regenerated and committed; CI runs `kysely-codegen --verify`.
- Persistent writes only in `lib/repo/*` (architecture gate `dbImportsOutsideLib` = 0); no DB import in routes/components.
- Architecture ratchet must stay flat: longFunctions ≤ 63 baseline, unusedExports ≤ 207 — extract helpers/components instead of raising baselines; every new export must have a caller (tests count).
- Every button wears its verb-dictionary icon (`tests/button-icons.test.ts` + `tests/button-a11y.test.ts`): save→`save`, افزودن…به برنامه→`calendar-plus`, حذف→`trash`, فیلتر→`filter`, واگرد→`refresh`, پاک‌کردن→`x`, نمایش→`eye`. Grow-ring uses `plus`; fit uses `maximize`.
- Mobile rules: ≥44px targets, no `<select>`, no native date, sheets are `BottomSheet`, RTL Persian copy, tabular digits via `faNum`.
- CAMS air copy always says «تخمین» (`AIR_BAND_LABEL_FA`); weather surfaces carry `fetched_at` and mark stale instead of faking live data; unknown cells stay un-tinted.
- `pnpm-lock.yaml` stray file is never committed.
- One commit per task on `feat/hex-selection-map-weather`; PR #154 stays draft until all tasks done, then ready → CI → merge once (merge commit).

## Review Focus

1. **Hold-to-paint steals the pin fan or the pan.** A finger held on a customer pin fans pins; a slow pan looks like a hold. Expected: pins win on pins, pan stays default, hex paint only after 450 ms hold off-pin or Ctrl+drag. Pinned by Task 1 (gesture machine) + Task 9 (browser).
2. **Selection applied on release only / no live feedback.** Expected: crossed cells fill live during the stroke. Pinned by Task 1 preview events + Task 9 browser screenshots mid-stroke.
3. **Working-selection filter leaks out-of-scope customers.** Expected: filter only narrows the already-scoped list; plan endpoint still reach-checks. Pinned by Task 4 tests.
4. **Merge crosses tenants, resurrects deleted cells, or exceeds the 2,000 cap silently.** Expected: creator-only on both areas, same-res required, cap rolls back the whole tx. Pinned by Task 6 repo tests.
5. **Weather/air shown as live or official when stale or modelled.** Expected: `fetched_at` + «تخمین مدل CAMS» labels; stale banner; unknown cells un-tinted. Pinned by Task 7 feed tests + Task 9 browser.

---

### Task 1: Pure hex gesture state machine + grow-ring helpers

**Files:**
- Create: `lib/hexGestures.ts`
- Modify: `lib/hexGrid.ts` (add `growHexSelection`)
- Test: `tests/hex-gestures.test.ts`

**Interfaces:**
- Consumes: `toggleHexCell`, `addHexCells`, `isHexCellId` (`lib/hexGrid.ts`); `gridRing`, `gridDisk` from `h3-js`.
- Produces:
  - `export type HexGestureEvent = { type: "down"; at: number; cell: string | null; ctrl: boolean; onPin: boolean } | { type: "tick"; at: number } | { type: "move"; at: number; cell: string | null; distPx: number } | { type: "up"; at: number; cell: string | null; distPx: number } | { type: "cancel" }`
  - `export type HexGestureAction = { kind: "toggle"; cell: string } | { kind: "preview"; cells: string[]; mode: "add" | "remove" } | { kind: "commit"; cells: string[]; mode: "add" | "remove" } | { kind: "stats"; cell: string } | { kind: "none" }`
  - `export const HEX_HOLD_MS = 450` and `export const HEX_HOLD_SLOP_PX = 10` (mirror `HOLD_PIN_MS`/`HOLD_PIN_SLOP_PX` in `lib/pinFan.ts`)
  - `export function createHexGestureMachine(selected: ReadonlySet<string>): { handle(e: HexGestureEvent): HexGestureAction; reset(): void }`
  - `export function growHexSelection(cells: ReadonlySet<string> | Iterable<string>, cap?: number): Set<string>` in `lib/hexGrid.ts` (default cap 2000, the existing area cap)

Semantics (spec gesture table): onPin=true ignores everything (pin fan owns it);
Ctrl+down starts paint immediately; touch down arms a hold — up before
`HEX_HOLD_MS` with dist ≤ slop = `toggle`, tick/move past threshold enters
paint (mode from first cell's membership), up during paint = `commit`,
hold+release without crossing a new cell = `stats` for the start cell; `cancel`
(second finger / pointercancel) discards preview with `none`; moving beyond
slop before threshold cancels the hold (map pan owns the gesture).

- [ ] **Step 1: Write failing tests** in `tests/hex-gestures.test.ts`: tap toggles; tap on selected cell toggles off; hold+slide previews crossed cells then commits once; Ctrl+drag paints without hold; plain move beyond slop before threshold yields `none`; onPin yields `none` for down/up; hold-release yields `stats`; cancel mid-paint yields `none` and no commit; grow-ring adds ring-1 neighbours, dedupes, respects cap; grow of empty set is empty.
- [ ] **Step 2: Run** `DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/hex-gestures.test.ts` → FAIL (module missing).
- [ ] **Step 3: Implement** both files to the Interfaces above. No React, no DOM, no timers (the component feeds `tick`/`move` events; the machine compares `at` timestamps).
- [ ] **Step 4: Run** the same command → PASS. Also `npm run typecheck`.
- [ ] **Step 5: Commit** — `git add lib/hexGestures.ts lib/hexGrid.ts tests/hex-gestures.test.ts && git commit -m "Pure hex gesture machine (tap/hold/Ctrl) + grow-ring helper"`.

### Task 2: HexLayer unified gestures + live filled selection

**Files:**
- Modify: `components/coverage/HexLayer.tsx`
- Modify: `components/CoverageMap.tsx` (props/state wiring only)
- Test: `tests/hex-gestures.test.ts` extended (render-level smoke is Task 9 browser; keep unit here: preview application helpers if extracted)

**Interfaces:**
- Consumes: Task 1 machine; existing `hexFeatureCollection`; MapLibre events.
- Produces: `HexLayer` props change — remove `paintMode`; add `previewCells: ReadonlySet<string> | null`, `onGestureAction(a: HexGestureAction): void` replacing `onToggleCell/onToggleMany` for stroke commits (parent keeps toggleMany semantics). Keep `selectedCells`, `savedAreaCells/Res`, `cells/metric/res`, `onTooZoomedOut`.

Behaviour: canvas pointer handlers feed the machine (pointerdown/move/up/cancel
+ a 450 ms timer while armed + `map.unproject` → `latLngToCellSafe`);
`onPin` determined by `map.queryRenderedFeatures(point, { layers: ["customers"] })`
non-empty (guard layer absence). During paint: `dragPan.disable()` + pointer
capture; preview source renders stroke cells filled amber 0.5 opacity; on
`commit`, call parent once; on `toggle`, call parent toggle; on `stats`, set
picked popup. Selected + saved-area sources gain a fill layer under their
line layer (saved violet 0.18). Construction `shortcuts:` comment where the
pin query is best-effort: `shortcut: pin hit-test limited to rendered customers layer, upgrade if pins move layers`.

- [ ] **Step 1: Write failing tests:** extend `tests/hex-gestures.test.ts` only if a pure helper is extracted (e.g. preview-set merge); otherwise note browser coverage in Task 9 and assert via typecheck/eslint. Add a static-source test? No — existing nets (button/mobile/architecture) cover structure; do not invent a fake test.
- [ ] **Step 2: Run** `npm run typecheck` → FAIL (props mismatch) as the failing check.
- [ ] **Step 3: Implement** HexLayer + CoverageMap wiring; delete `useHexPaintStroke` paintMode branches and the old stats-tap registration (stats now come from the machine). Keep `useHexViewportCells` unchanged.
- [ ] **Step 4: Run** `npm run typecheck && npx eslint components/coverage/HexLayer.tsx components/CoverageMap.tsx && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/hex-grid.test.ts tests/hex-areas-repo.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add components/coverage/HexLayer.tsx components/CoverageMap.tsx tests/hex-gestures.test.ts && git commit -m "HexLayer: unified tap/hold/Ctrl gestures with live filled preview"`.

### Task 3: Floating selection toolbar + on-map hint

**Files:**
- Create: `components/coverage/HexSelectionBar.tsx`
- Modify: `components/CoverageMap.tsx` (mount inside `data-map-control-shell`, summary counts, grow/fit/clear/undo handlers)
- Test: `tests/button-icons.test.ts` + `tests/button-a11y.test.ts` (existing nets) and `tests/hex-gestures.test.ts` (grow already covered)

**Interfaces:**
- Consumes: `growHexSelection` (Task 1), `hexSelected` state, `filteredCustomers`, bulk plan endpoint, `faNum`.
- Produces: `HexSelectionBar` props `{ count, customerCount, revenue90d: number | null, onSave, onFilter, onPlanToday, onGrow, onFit, onUndo, onClear, planning }`; `data-tour="hex:toolbar"` on the bar; `data-tour="hex:grow"` on grow button. Hint chip component `HexGestureHint` in the same file with localStorage key `hex-gesture-hint-seen`.

Handlers live in CoverageMap: grow replaces selection with `growHexSelection` (toast if capped); fit uses map bounds of selected cell centers via the map ref already plumbed for fit-to-customers (reuse that pattern, do not add a second map handle); undo/clear reuse `undoHexStroke` + a clear-all that sets the undo ref to the cleared set (one-step undo)

- [ ] **Step 1: Write failing tests:** n/a new unit — rely on button nets; add assertions to `tests/hex-gestures.test.ts` for grow cap behaviour if not already there (see Task 1).
- [ ] **Step 2: Run** `npm run check:mobile` → FAIL expected if any target <44px (design forbids it; fix in place).
- [ ] **Step 3: Implement** `HexSelectionBar` (RTL, bottom-centre above `.bottomnav`, existing mapbtn/card tokens) + hint chip; wire handlers.
- [ ] **Step 4: Run** `npm run typecheck && npm run check:mobile && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/button-icons.test.ts tests/button-a11y.test.ts tests/hex-gestures.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add components/coverage/HexSelectionBar.tsx components/CoverageMap.tsx && git commit -m "Floating hex selection toolbar + gesture hint"`.

### Task 4: Working-selection filter (no save) + summary counts

**Files:**
- Modify: `components/CoverageMap.tsx` (`filteredCustomers`, banner)
- Modify: `components/coverage/HexSection.tsx` (remove paint toggle + help text, gesture hints, keep panel undo/clear/save)
- Test: `tests/hex-gestures.test.ts` (membership helper) — extract `customersInCells(customers, cells, res)` into `lib/hexGrid.ts` if not already pure there

**Interfaces:**
- Consumes: `latLngToCellSafe` (`lib/h3.ts`), scoped `customers` state.
- Produces: `export function customersInCells<T extends { lat: number | null; lng: number | null }>(customers: readonly T[], cells: ReadonlySet<string>, res: number): T[]` in `lib/hexGrid.ts`; CoverageMap state `hexFilterOn: boolean` OR-ed with the active-area filter (both must pass when both set — specify: intersection, banner shows both, clearing one keeps the other).

- [ ] **Step 1: Write failing tests:** `customersInCells` includes inside, excludes outside/coords-missing, res respected; empty cells → empty.
- [ ] **Step 2: Run** focused test → FAIL.
- [ ] **Step 3: Implement** helper + filter wiring + banner («نمایش همهٔ مشتری‌ها» clears working filter only) + HexSection panel copy updates (remove paint button, add gesture lines, keep `onUndoStroke/onClearSelection/onSaveArea`).
- [ ] **Step 4: Run** `npm run typecheck && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/hex-gestures.test.ts tests/hex-grid.test.ts tests/button-icons.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add lib/hexGrid.ts components/CoverageMap.tsx components/coverage/HexSection.tsx tests/hex-gestures.test.ts && git commit -m "Working-selection filter + remove paint-mode toggle"`.

### Task 5: Save-sheet checkbox really assigns (+ toolbar save parity)

**Files:**
- Modify: `components/CoverageMap.tsx` (`saveHexArea` returns created id)
- Modify: `components/coverage/HexSection.tsx` (`SaveHexAreaSheet` onSave returns id; after save, if moveCustomers && group → call assign, toast result; failure keeps area saved + error toast with retry hint)
- Test: `tests/hex-areas-repo.test.ts` (existing assign coverage) + typecheck

**Interfaces:**
- Produces: `onSaveArea(input): Promise<number | null>` (id on success); sheet calls existing `PUT /api/map/hex-areas { area_id }` via a new `onAssignAreaById(id)` prop plumbed from CoverageMap; toast strings: success «محدوده ذخیره و مشتری‌ها منتقل شدند», assign-fail «محدوده ذخیره شد ولی انتقال انجام نشد؛ از کنار محدوده دوباره تلاش کنید».

- [ ] **Step 1: Failing check:** `npm run typecheck` after changing the prop type first (TDD order: change signature, watch compile fail).
- [ ] **Step 2: Implement** plumbing; remove the old toast-only path in the sheet.
- [ ] **Step 3: Run** `npm run typecheck && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/hex-areas-repo.test.ts` → PASS.
- [ ] **Step 4: Commit** — `git add components/CoverageMap.tsx components/coverage/HexSection.tsx && git commit -m "Save sheet: move-customers checkbox really assigns"`.

### Task 6: Backend — hex-area rename/clone/merge (+ repo)

**Files:**
- Modify: `lib/repo/hexAreas.ts` (`renameHexArea`, `cloneHexArea`, `mergeHexAreas`)
- Modify: `app/api/map/hex-areas/route.ts` (`PATCH`, POST `action` clone/merge)
- Test: `tests/hex-areas-repo.test.ts` (extend), route assertions via repo tests (house pattern)

**Interfaces:**
- Produces:
  - `renameHexArea(id: number, creatorId: number, name: string): Promise<boolean>` (false = not owned/found)
  - `cloneHexArea(id: number, caller: { id: number; name: string }, organizationId: number | null): Promise<number | null>`
  - `mergeHexAreas(intoId: number, fromId: number, creatorId: number): Promise<{ added: number; total: number } | { error: "res-mismatch" | "cap" | "not-found" }>`
- Route: `PATCH { id, name }`; POST `{ action: "clone", id }` → 201 `{ ok, id }`; POST `{ action: "merge", into_id, from_id }` → `{ ok, added, total }`; all manager-gated, creator-only writes, 404-shaped for invisible/non-owned, 400 Persian for res mismatch/cap.

- [ ] **Step 1: Write failing tests:** rename own ok / other's fails; clone copies cells+visibility+group, new creator; clone invisible → null; merge unions deduped, rejects res mismatch, rejects cap overflow with total unchanged (rollback), rejects non-owned target/source, cross-org invisible.
- [ ] **Step 2: Run** `DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/hex-areas-repo.test.ts` → FAIL.
- [ ] **Step 3: Implement** repo fns (single tx for clone/merge; creator checks inside tx) + route branches.
- [ ] **Step 4: Run** same tests + `npm run typecheck && npx eslint lib/repo/hexAreas.ts app/api/map/hex-areas/route.ts` → PASS.
- [ ] **Step 5: Commit** — `git add lib/repo/hexAreas.ts app/api/map/hex-areas/route.ts tests/hex-areas-repo.test.ts && git commit -m "Hex areas: rename, clone, merge (creator-only, transactional)"`.

### Task 7: Backend — air_snapshots migration + weather/air map feeds

**Files:**
- Create: `db/migrations/1765000100000_air-snapshots.sql`
- Modify: `lib/repo/weather.ts` (`upsertAirSnapshot`, `airForDate`, extend `refreshOrgForecast` best-effort air, `weatherForDate`)
- Modify: `lib/database/pg-schema.d.ts` (regenerated)
- Modify: `tests/tenancy-schema.test.ts` (exempt `air_snapshots` with reason)
- Create: `app/api/map/weather/route.ts`, `app/api/map/air/route.ts`
- Test: `tests/weather-repo.test.ts` (extend), `tests/tenancy-schema.test.ts` (existing net)

**Interfaces:**
- Produces: `weatherForDate(dateIso: string): Promise<{ rows: Array<SnapshotRow & { conditions: ConditionCode[] }>; fetchedAt: string | null }>`; `airForDate(dateIso): Promise<{ rows: Array<{ lat_r, lng_r, pm2_5, pm10, aqi, band }>; fetchedAt: string | null; model: "cams-estimate" }>`; `upsertAirRow(input): Promise<void>`. Routes: `GET ?date=` ISO-validated, today−1…today+16 else 400; stored-only reads (no external fetch).

- [ ] **Step 1: Write failing tests:** air upsert idempotent per cell+date; `airForDate` returns band via `dayAirBand`; `weatherForDate` classifies conditions incl. calm day = `[]` (present, not missing); empty date → empty rows + null fetchedAt (not error); tenancy net passes with exemption.
- [ ] **Step 2: Run** `DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/weather-repo.test.ts tests/tenancy-schema.test.ts` → FAIL.
- [ ] **Step 3: Implement** migration (expand-only, grants, unique cell+date), regenerate types (`DATABASE_URL="postgres:///rf_template?host=/var/run/postgresql" npx kysely-codegen` after migrating the template copy — follow the repo's template flow in `scripts/pg/test-pg.mjs`), repo fns, refresh best-effort air, routes.
- [ ] **Step 4: Run** same tests + `npm run typecheck && node scripts/check-migrations.mjs` → PASS.
- [ ] **Step 5: Commit** — `git add db/migrations/1765000100000_air-snapshots.sql lib/repo/weather.ts lib/database/pg-schema.d.ts app/api/map/weather/route.ts app/api/map/air/route.ts tests/weather-repo.test.ts tests/tenancy-schema.test.ts && git commit -m "Air snapshots table + stored weather/air map feeds"`.

### Task 8: UI — weather layer, today chip, day scrubber, briefing strip

**Files:**
- Create: `components/coverage/WeatherLayer.tsx`, `components/coverage/MapWeatherChrome.tsx` (chip + scrubber)
- Modify: `lib/mapLayers.ts` (add `weather` overlay id? — No: weather tint is a sub-mode of the hex/data view; add overlay `weather` with icon `weather`, default off, group `data`)
- Modify: `components/CoverageMap.tsx` (mount layer + chrome, day state), `components/LayersPanel.tsx` only if the overlay list needs the new entry (it renders `OVERLAYS` — verify, no hardcode)
- Modify: route planner/run sheet briefing surface (find the existing weather notes render from `lib/repo/briefing.ts` consumers; add strip there, not a new page)
- Test: `tests/mapLayers.test.ts` (extend for new overlay), button nets

**Interfaces:**
- Consumes: Task 7 feeds; `conditionsFor` labels via `CONDITION_LABEL`/`worstCondition` (`lib/weather/calendarForecast.ts`); `AIR_BAND_LABEL_FA`.
- Produces: `WeatherLayer({ dateIso, beforeId })` tinting viewport cells by worst condition with legend colours defined in this file (rain `#3B82F6`, dust `#D97706`, fog `#6B7280`, heat `#DC2626`, snow `#7DD3FC`, wind `#0F766E` at 0.18 opacity, unknown un-tinted); chrome props `{ dateIso, setDateIso, chip, onRefresh }` with `data-tour="map:weather-chip"` / `map:day-scrubber`.

- [ ] **Step 1: Failing checks:** extend `tests/mapLayers.test.ts` for `weather` overlay parsing/defaults → FAIL first.
- [ ] **Step 2: Implement** overlay def + layer + chrome + briefing strip (reuse `runWeatherAdjustment` notes already frozen/displayed; strip shows condition labels + effective stops from existing plan payload — do not recompute server-side).
- [ ] **Step 3: Run** `npm run typecheck && npm run check:mobile && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/mapLayers.test.ts tests/button-icons.test.ts tests/button-a11y.test.ts` → PASS.
- [ ] **Step 4: Commit** — `git add components/coverage/WeatherLayer.tsx components/coverage/MapWeatherChrome.tsx components/CoverageMap.tsx lib/mapLayers.ts tests/mapLayers.test.ts <briefing files> && git commit -m "Map weather layer + today chip + day scrubber + briefing strip"`.

### Task 9: Whole-map quick wins — recency halo, route preview, saved views, measure, offline badge

**Files:**
- Modify: `components/coverage/CustomerLayer.tsx` (halo by recency bucket, dash differs per bucket)
- Modify: `components/NextStopBar.tsx` + `components/CoverageMap.tsx` (route polyline preview when bar expanded)
- Modify: `components/CoverageMap.tsx` + `lib/repo/savedViews.ts` (map scope `scope="map"` storing camera/layers/filter JSON)
- Create: `components/coverage/MeasureControl.tsx` (centre + radius chips, counts via `customersInCells`-style local hail-circle membership — implement `customersInRadius` pure helper in `lib/hexGrid.ts`? No: put in `lib/geo.ts` next to existing geo helpers after checking contents)
- Offline badge: only if a real tile-cache hook exists (search `serviceWorker`/cache usage first); otherwise skip with a PR note (spec allows).
- Test: pure-helper tests for radius membership + halo bucketing in `tests/hex-gestures.test.ts`? No — `tests/map-quickwins.test.ts` (new, small)

**Interfaces:**
- Produces: `customersInRadius<T>(customers, center, radiusKm): T[]` (haversine, coords required); `recencyBucket(lastVisitIso | null, nowIso): "recent" | "aging" | "dormant" | "never"` in `lib/geo.ts` beside the above if that file fits, else `lib/coverageRecency.ts`.

- [ ] **Step 1: Write failing tests:** radius inclusion/exclusion at boundary, missing coords excluded; bucket boundaries (≤30d recent, ≤90d aging, >90d dormant, null never).
- [ ] **Step 2: Run** focused test → FAIL.
- [ ] **Step 3: Implement** halo (dash per bucket), route preview polyline (existing stop order), saved map views (scope `map`, JSON payload, restore sets camera via existing map ref + layer prefs), measure control, offline badge-or-skip decision recorded in PR.
- [ ] **Step 4: Run** `npm run typecheck && npm run check:mobile && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/map-quickwins.test.ts tests/mapLayers.test.ts` → PASS.
- [ ] **Step 5: Commit** — `git add <files> && git commit -m "Whole-map quick wins: recency halo, route preview, saved views, measure"`.

### Task 10: Saved-area row upgrades UI + deep link

**Files:**
- Modify: `components/coverage/HexSection.tsx` (`HexAreaList`: rename sheet reuse, clone, merge picker, copy-link, coverage line via `customersInCells` over loaded customers)
- Modify: `components/CoverageMap.tsx` (read `?hexArea=` on mount; if area visible load it, else toast دسترسی ندارید; share-view link builder includes it when active)
- Test: covered by Task 6 repo tests + browser Task 12

**Interfaces:**
- Consumes: Task 6 endpoints; `customersInCells` (Task 4).

- [ ] **Step 1: Failing check:** `npm run typecheck` after prop changes.
- [ ] **Step 2: Implement** row actions (creator-only rendering for rename/clone/merge/delete; shared rows show load + coverage only), merge picker sheet (same-res areas only, disabled others with reason), copy-link, deep-link load.
- [ ] **Step 3: Run** `npm run typecheck && npx eslint components/coverage/HexSection.tsx components/CoverageMap.tsx && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/hex-areas-repo.test.ts tests/button-icons.test.ts` → PASS.
- [ ] **Step 4: Commit** — `git add components/coverage/HexSection.tsx components/CoverageMap.tsx && git commit -m "Saved-area upgrades UI: rename/clone/merge/link/coverage"`.

### Task 11: Tutorials, copy audit, what's-new, skeletons

**Files:**
- Modify: `lib/tutorials/content/pages.ts` (`page-map-hex` steps: gestures, toolbar, weather chip/scrubber `data-tour`s)
- Modify: `components/CoverageMap.tsx` / `HexSection.tsx` only for missing `data-tour` attributes (`hex:toolbar`, `hex:grow`, `map:weather-chip`, `map:day-scrubber`)
- Modify: what's-new source (find via search for the WhatsNewCard data) + run `npm run audit-copy` expectations if calendar catalogues are asserted
- Regenerate voice clips for changed steps (`npm run voice:tutorials` per repo flow; verify command's exact invocation in `package.json`)
- Skeletons: run capture only if rendered layout changed materially (`npm run skeletons:capture`); add `<!-- routeflow-ui-changed -->` already in PR body from creation — verify present.

- [ ] **Step 1: Failing check:** `DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/copyAudit.test.ts tests/vocabulary.test.ts` after copy changes if catalogues asserted → fix copy, don't edit catalogues by hand (they regenerate in test; restore unrelated drift like previous rounds).
- [ ] **Step 2: Implement** tutorial steps + data-tours + what's-new line + voice regen.
- [ ] **Step 3: Run** `npm run typecheck && DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test -- tests/copyAudit.test.ts tests/vocabulary.test.ts tests/userMessage.test.ts tests/copy-audit-arabic.test.ts` → PASS.
- [ ] **Step 4: Commit** — `git add lib/tutorials/content/pages.ts components/CoverageMap.tsx components/coverage/HexSection.tsx public/tutorials/voice <whatsnew files> && git commit -m "Tutorials + what's-new for hex gestures and map weather"`.

### Task 12: Full verification gate + browser pass (reproduce → fix → prove)

**Files:** (fixes only, as needed — each fix is its own commit on this branch)

- [ ] **Step 1: Local gates:** `npm run typecheck && npx eslint <touched> && npm run check:mobile && npm run check:architecture -- --check` (script is `node scripts/check-architecture.mjs --check`) `&& DATABASE_URL="postgres:///postgres?host=/var/run/postgresql" npm test` (full suite; shard run is long — run it, it caught copy-audit drift before).
- [ ] **Step 2: Reproduce-first browser check** on disposable DB (`scripts/preview.sh` flow / `rf_preview_hex` pattern from v0.3.11): login as manager at 390×844 RTL + desktop; BEFORE-fix baseline is already shipped v0.3.11 behaviour (documented), then verify on this branch: tap accumulates ≥2 cells with fill; hold+slide paints with live preview; Ctrl+drag paints on PC viewport; plain drag pans; pin hold fan intact; toolbar (save/filter/plan/grow/fit/undo/clear) works; weather tint today vs tomorrow; today chip + stale/missing states; light+dark screenshots inspected; no horizontal overflow.
- [ ] **Step 3: Fix what the browser shows** (each fix: failing observation → smallest change → re-run focused tests → commit).
- [ ] **Step 4: Push, mark PR ready, wait CI on final head** (`gh pr checks 154 --watch` equivalent polling), fix CI failures at the root (expected nets: ratchet, tenancy, button icons, kysely verify, copy-audit).
- [ ] **Step 5: Merge once with merge commit; tag + release only on explicit owner instruction** (not part of this plan's default finish — the plan ends at merged PR unless the owner says release).
- [ ] **Step 6: Update local `TODO-REPORT.md`** (Done / Not done / Next steps) — never committed.

## Self-review notes

- Spec coverage: gestures+highlight (T1–T3), intelligence incl. grow/filter/plan/fit/real-assign (T3–T5), area upgrades (T6, T10), weather/air layer+chip+scrubber+briefing (T7–T8), quick wins (T9), tutorials (T11), verification incl. reproduce-first browser (T12). Hourly best-window and box/lasso are non-goals per spec. Offline badge is conditional by design.
- Icon correction vs spec draft: grow uses `plus`, fit uses `maximize` (verified in `icon-map.ts`; no `expand` key exists).
- Architecture-watch: `HexLayer` and `CoverageMap` are near gates; Tasks 2/8/9 must extract components (`HexSelectionBar`, `WeatherLayer`, `MapWeatherChrome`, `MeasureControl`) rather than grow them — the ratchet decides in CI.
- `customersInRadius` placement: plan says check `lib/geo.ts` first; do not create `lib/coverageRecency.ts` unless geo doesn't fit.
