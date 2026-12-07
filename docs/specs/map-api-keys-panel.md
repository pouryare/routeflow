# Spec: map API keys in «مدیریت نقشهٔ پایه» (pourya_ui → pourya_backend)

Status: **draft for owner decision** — no code yet. Written with the pourya dispatcher:
UI blueprint first, backend contract second. Product: RouteFlow, basemap card on
`/admin/status` ([`components/meridian/BasemapCard.tsx:287`](components/meridian/BasemapCard.tsx:287)).

## Plain-words recommendation (the choice you asked me to make)

Think of the two map keys (Protomaps, Stadia) as **house keys**.

- **Today:** the keys live in a locked drawer on the server — only someone with server
  access (`routeflow secrets set …`) can put one in or take one out. The settings page
  can't see them at all, which is why "the map says Protomaps but nothing is configured"
  confusion happened.
- **Recommended:** keep that drawer, but **also** let the platform owner put a copy in a
  small locked box inside the app's own safe ([`sealSecret`](lib/auth.ts:141) — the same
  lock the app already uses for login codes and storage passwords). The page shows, for
  each key: *«تنظیم شده / تنظیم نشده»* and only the **last 4 characters** — never the
  whole key. Changing a key takes effect **immediately** (no restart), and the server
  drawer copy still works as a fallback.
- **Not recommended:** (a) display-only page — useless, it answers nothing; (b) moving
  *everything* into the app safe and deleting the server drawer — one place to look, but
  anyone who already configured keys the old way silently loses them, and a database
  restore without the master secret turns every key into noise (see Backend §5);
  (c) free-form key slots — flexible, but "add a key for anything" in a three-provider
  world is a drawer full of unlabeled keys. Fixed slots stay honest.

---

# Part 1 — UI blueprint (pourya_ui)

## 1. Repository audit (Step 1)

Ground truth, all verified in the repo:

| Fact | Evidence |
|---|---|
| The card is one RTL `<section class="card">` on `/admin/status`, driven entirely by `GET /api/admin/map/status` | [`components/meridian/BasemapCard.tsx:287`](components/meridian/BasemapCard.tsx:287), [`app/api/admin/map/status/route.ts:11`](app/api/admin/map/status/route.ts:11) |
| Card order today: source radio → version line → province map → progress → message → action buttons | [`BasemapCardView`](components/meridian/BasemapCard.tsx:278) |
| Settings save goes through `POST /api/admin/map/settings`, platform-owner only, **no step-up** | [`app/api/admin/map/settings/route.ts:20`](app/api/admin/map/settings/route.ts:20) |
| `platform_settings.value` is capped at **200 chars** — a sealed key needs ~100+ chars, so plaintext keys will not fit and must never be stored there | [`db/migrations/1762800000000_company-domains.sql:29`](db/migrations/1762800000000_company-domains.sql:29), [`lib/repo/mapSettings.ts:46`](lib/repo/mapSettings.ts:46) |
| The app already seals short secrets at rest (AES-256-GCM, key derived from `SESSION_SECRET`) and uses it for TOTP secrets and storage passwords | [`sealSecret`](lib/auth.ts:141), [`openSecret`](lib/auth.ts:149), [`lib/repo/secondFactor.ts:15`](lib/repo/secondFactor.ts:15), [`lib/repo/storages.ts:76`](lib/repo/storages.ts:76) |
| A step-up guard (`owner_settings` = «تغییر تنظیمات مالک») already exists for sensitive owner writes | [`lib/stepUp.ts:29`](lib/stepUp.ts:29), [`guardStepUp`](lib/repo/stepUp.ts:33) |
| Map keys are read from env at request time in three places | [`onlineCandidates`](lib/mapTiles.ts:147), [`rasterHostUrls`](lib/mapTiles.ts:162), [`tileUserAgent`](lib/mapTiles.ts:25) |
| Zero automated tests cover the map admin routes or the card (only the CLI test mentions the build script) | `tests/routeflow-cli.test.ts` |

Audit findings that shape the design (confirmed, not assumptions):

1. **No test coverage** for [`app/api/admin/map/settings/route.ts`](app/api/admin/map/settings/route.ts:20) — the new write path must ship with route tests or it repeats the "map silently broken in production" class of bug.
2. **The card fetches status once** (`load()` on mount, after provider/build actions). A keys section added to the same payload inherits that refresh model — acceptable, but the spec must say secrets never ride the generic settings GET.
3. **No step-up anywhere in the basemap card today** — provider switch and province build are unguarded beyond the platform-owner role. Keys are more sensitive than provider choice; see §4 decision D2.

## 2. Scope, assumptions, invariants (Step 2)

**In scope:** a «کلیدهای سرویس نقشه» section inside the existing card; two fixed key
slots (Pro keyed vector candidate, Stadia keyed raster candidate); masked status display;
set / replace / clear actions; `CONTACT_EMAIL` shown as a read-only hint row (it feeds
[`tileUserAgent`](lib/mapTiles.ts:25) today and owners will look for it here).

**Out of scope:** free-form key slots; per-company keys; rotating keys automatically;
CARTO/Thunderforest/MapTiler slots (add a slot later by copying the pattern);
changing provider selection behavior.

**Domain invariants (must hold client + server):**

- The full key value is **never** returned by any GET, never rendered after save, and
  never written to logs. The UI holds it only in the transient input state.
- At most one active value per slot: panel value wins over env value; clearing the
  panel value falls back to env (and the UI says so).
- Only `platform_owner` may read masked status or write keys (same role as the rest of
  the card).
- A key write never affects the offline archive or provider selection.

## 3. Spatial blueprint (Step 3)

Placement inside [`BasemapCardView`](components/meridian/BasemapCard.tsx:278), keeping
the card's existing rhythm (`flex flex-col gap-[var(--space-3)]`, `dir="rtl"`,
`data-preline-demo`):

```
┌─ مدیریت نقشهٔ پایه ────────────────────────────────┐
│ منبع نقشه            (radio: OpenFreeMap|VersaTiles|Protomaps آفلاین)
│ منبع آفلاین (پشتیبان): … · نسخهٔ …
│ آخرین نسخهٔ موجود: … · N استان دانلود شده
│ استان‌ها را روی نقشه انتخاب کنید   (ProvinceMap)
│ پیشرفت ساخت … (when busy)
│ [message line]
│ ┌─ کلیدهای سرویس نقشه ─────────────────────────┐  ← NEW, after actions? No — see below
│ │ Protomaps (وکتور ≤۱۵)   ••••a1b2  [جایگزینی]  │
│ │ Stadia (رستر >۱۵)       تنظیم نشده [ثبت]     │
│ │ ایمیل تماس کاشی‌ها: … (فقط نمایش)             │
│ └──────────────────────────────────────────────┘
│ [ساخت نقشه] [به‌روزرسانی + پاک‌کردن…] [تهیهٔ نسخهٔ پشتیبان]
└───────────────────────────────────────────────────┘
```

**Placement decision:** the keys block goes **between the version line and the province
map** — directly under "منبع نقشه", because keys *are* part of source configuration and
the owner reads source → keys → provinces as one story. It is **not** a separate card
(cohesion requirement) and **not** below the action buttons (secrets buried under build
actions read as an afterthought). Visual treatment: a `border-t` divider + `text-sm`
heading «کلیدهای سرویس نقشه», matching the card's existing label style
(`text-[length:var(--text-sm)] text-[var(--muted)]`).

**Responsive:** the card already stacks vertically; each key row is
`flex flex-wrap items-center gap-[var(--space-2)]` so on a phone the input drops below
the label instead of overflowing. Inputs take `min-h-[44px]` like the existing `BTN`
constant so tap targets stay 44px.

**Focus order:** source radio → Protomaps row → Stadia row → province map → actions.
Matches visual order top-to-bottom in RTL.

### Element inventory

| Element | Behavior |
|---|---|
| Section heading «کلیدهای سرویس نقشه» | Static. |
| Row: Protomaps (label «Protomaps — وکتور تا زوم ۱۵») | Shows masked state chip: «تنظیم شده ••••{last4}» or «تنظیم نشده». Source hint: «از پنل» / «از سرور (routeflow secrets)» / «—». |
| Row: Stadia (label «Stadia — رستر بالای زوم ۱۵») | Same shape. |
| Password input per row (`type="password"`, `dir="ltr"`, `autocomplete="off"`) | Empty placeholder «کلید جدید…»; typed value lives only in local state; never prefilled. |
| «ثبت» button per row | Disabled while empty or while a key write is in flight. On success: input clears, chip updates, toast «کلید ذخیره شد». |
| «حذف» button per row (only when a panel value exists) | Confirm inline («حذف شود؟» → «بله، حذف» / «انصراف») — no modal, keeps card cohesion. After clear: chip shows env fallback state if any. |
| «آزمایش اتصال» button per row (optional in v1, recommended) | Server fetches one real tile with the candidate key and reports «کار می‌کند» / «کلید معتبر نیست» without saving. Prevents the classic "pasted the wrong key, map silently degrades" failure. |
| Contact row (read-only) | «ایمیل تماس (User-Agent کاشی‌ها): {CONTACT_EMAIL or «تنظیم نشده»}» + hint «از routeflow secrets ست می‌شود». Read-only in v1 — editing identity is a separate decision (D3). |

### State matrix

| State | What the owner sees | Recovery |
|---|---|---|
| No keys anywhere | Both chips «تنظیم نشده»; map still works (OSM hosts + local archive) | Paste keys inline — no restart, no SSH |
| Key only in env (server drawer) | Chip «تنظیم شده ••••xxxx · از سرور» | Optional: re-enter in panel to promote to DB (survives env removal) |
| Key in panel | Chip «تنظیم شده ••••xxxx · از پنل» | Replace or clear; clear falls back to env |
| Sealed value unreadable (master secret changed) | Chip «کلید ذخیره‌شده خوانا نیست — دوباره وارد کنید» (Backend §5) | Re-enter key; saving overwrites the broken seal |
| Save fails (403 step-up / 400 / network) | Typed input **preserved**, inline error «ذخیره نشد: …», retry button | Fix and re-submit; nothing else on the page changes |
| Test-connection fails | «این کلید پاسخ نگرفت» — input preserved, not saved | Correct the paste; the old key (if any) stays active |

## 4. Decisions the owner must confirm (forks)

| # | Fork | Options | Recommendation |
|---|---|---|---|
| D1 | Storage | (a) new `platform_secrets` table, sealed values, env fallback · (b) DB-only · (c) display-only · (d) free-form slots | **(a)** — see recommendation at top |
| D2 | Step-up on key writes | (a) require authenticator code via existing `owner_settings` guard · (b) platform-owner session only, like the rest of the card | **(a)** for set/clear — a stolen owner session should not be able to silently swap billing keys; test-connection can stay unguarded (read-only probe) |
| D3 | `CONTACT_EMAIL` editable here? | (a) read-only hint · (b) editable in this section (it's not secret, but it is identity) | **(a)** in v1 — display + pointer to `routeflow secrets set CONTACT_EMAIL`; editable later if owners ask |
| D4 | Test-connection button in v1? | (a) ship it · (b) defer | **(a)** — one tile fetch server-side, kills the most likely failure mode (wrong paste) |

## 5. Workflow simulations (Step 4)

**Happy path:** owner opens `/admin/status` → sees Stadia «تنظیم نشده» → pastes key →
«ثبت» → chip flips to «تنظیم شده ••••90d0 · از پنل»; next deep-zoom tile uses Stadia
automatically (resolver reads DB-first, Backend §3). No restart, no SSH.

**Replace path:** owner pastes a new key over a panel key → masked chip updates; the old
sealed value is overwritten in the same transaction. Env fallback only matters after an
explicit clear.

**Degraded path:** owner pastes a truncated key → «آزمایش اتصال» returns 401 from Stadia
→ UI keeps the input, shows «کلید معتبر نیست», nothing saved, previous shape (unset or
env) unchanged.

**Step-up path (if D2=a):** set/clear triggers the existing step-up prompt; wrong code
→ inline error, input preserved, no write.

## 6. Failure analysis (Step 5)

**Pre-mortem (future failure stories):**
- *Owner pastes the key, sees the chip, assumes it works; key was actually for a
  different Stadia property (domain-auth vs API-key) and every deep tile 401s forever.*
  → Mitigated by D4 test-connection + resolver behavior unchanged (Stadia is last in
  the stagger, so OSM hosts still serve; the failure is silent but harmless).
- *Two owners edit keys simultaneously; last writer wins silently.* → Single-row
  upsert per slot; acceptable for a one-owner surface; add `updated_by/at` audit columns
  (Backend §2) so the card can show «آخرین تغییر: …».
- *Card grows too tall on mobile; keys section pushes build actions off-screen.* →
  Keys block sits mid-card; province map is collapsible today? It is not — accepted
  risk, revisit if the card length becomes a complaint (out of scope here).

**Post-mortem (simulated incident):** `SESSION_SECRET` rotates (e.g. during a rebuild)
→ every sealed key becomes unreadable → panel shows «خوانا نیست» per slot, resolver
falls back to env values, maps keep working; owner re-enters keys. Root cause is by
design (seal key derives from `SESSION_SECRET`, [`deriveKey`](lib/auth.ts:137)); the
mitigation is the env fallback + explicit UI state, both already in the matrix.

**Red-team probes:**
- *Platform-owner session hijack → swap Stadia key to attacker's account (billing/quota
  theft).* → D2 step-up on write + audit columns; read path never exposes full key.
- *Non-owner user calls the keys endpoints directly.* → `requireRole(["platform_owner"])`
  on every route, same as [`app/api/admin/map/settings/route.ts:9`](app/api/admin/map/settings/route.ts:9).
- *Key reflected back via error messages or logs.* → Routes return fixed Persian error
  strings; value never logged; GET returns `{configured, source, last4}` only.
- *CSRF on POST.* → Same session-cookie posture as the existing settings POST; no new
  surface introduced.
- *Massive/unicode payloads.* → Length + charset validation server-side (Backend §4);
  input `maxlength` is cosmetic only.

## 7. Verification criteria (Step 6, UI half)

- Smoke: open `/admin/status` as platform owner at phone/desktop widths; keys block is
  inside the card, no horizontal overflow, rows wrap.
- State matrix above exercised manually once per row (unset → set → replace → clear →
  env-fallback chip → test-connection bad key).
- Keyboard: Tab order source → keys → provinces → actions; Enter in password input does
  **not** submit the card (no form element wraps the card today — keep it that way).
- `npm run check:mobile` passes (repo rule for UI changes).

---

# Part 2 — Backend blueprint (pourya_backend)

## 1. Repository audit (Step 1)

| Fact | Evidence |
|---|---|
| Settings live in `platform_settings(key ≤60, value ≤200)`; the 200-char cap is enforced by CHECK and by [`check()`](lib/repo/mapSettings.ts:54) | [`db/migrations/1762800000000_company-domains.sql:27`](db/migrations/1762800000000_company-domains.sql:27) |
| `mapSettings()` reads DB rows, falls back per-field to env defaults, never throws on corrupt rows | [`lib/repo/mapSettings.ts:96`](lib/repo/mapSettings.ts:96) |
| Sealing precedent: `sealSecret("purpose")`/`openSecret` (AES-256-GCM, HKDF from `SESSION_SECRET`); storage secrets use purpose-scoped seals | [`lib/auth.ts:141`](lib/auth.ts:141), [`lib/repo/storages.ts:77`](lib/repo/storages.ts:77) |
| Step-up guard exists and is used by storage writes via `guardStepUp(req, session, action)` returning a 403 response or null | [`lib/repo/stepUp.ts:33`](lib/repo/stepUp.ts:33), [`lib/storage/routeGuard.ts:16`](lib/storage/routeGuard.ts:16) |
| Key consumption points (all request-time env reads): vector candidates, raster URLs, tile User-Agent contact | [`lib/mapTiles.ts:153`](lib/mapTiles.ts:153), [`lib/mapTiles.ts:167`](lib/mapTiles.ts:167), [`lib/mapTiles.ts:26`](lib/mapTiles.ts:26) |
| Admin map routes are platform-owner-only; build/refresh additionally use `guardStepUp` | [`app/api/admin/map/build/route.ts:7`](app/api/admin/map/build/route.ts:7) |
| No route tests exist for `app/api/admin/map/*` | audit above |

## 2. Schema (Step 3)

New migration (timestamped like existing ones), one small table — **not**
`platform_settings` (200-char cap + plaintext-by-design):

```sql
CREATE TABLE platform_secrets (
  key       text PRIMARY KEY CHECK (key IN ('map_protomaps_key','map_stadia_key')),
  sealed    text NOT NULL,             -- sealSecret('map-keys', plain)
  last4     text NOT NULL,             -- last 4 chars of plain, for masked display
  updated_by bigint,                  -- users.id of platform owner who set it
  updated_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT, UPDATE, DELETE ON platform_secrets TO routeflow_app;
```

- Fixed CHECK list = fixed slots (cohesive with UI §4/D1a). Adding CARTO later = one
  migration widening the CHECK + one slot constant.
- `last4` stored denormalized so the masked GET never needs to unseal (least-privilege
  read path; also survives a broken seal for display).
- No RLS needed beyond the app-role grant (platform-wide table, same posture as
  `platform_settings`).

## 3. Resolver changes (the only consumer change)

In [`lib/mapTiles.ts`](lib/mapTiles.ts:1), keys resolve **DB → env → none**:

- `onlineCandidates()` and `rasterHostUrls()` become async or consume a settings field.
  **Recommended:** extend `MapSettings` with `protomapsKey`/`stadiaKey` (resolved once
  per tile request by `mapSettings()`), so the tile route path stays sync-friendly and
  tests keep stubbing env. `mapSettings()` unseals with purpose `'map-keys'`; a null
  unseal (rotated master secret) falls back to env silently — callers never see the
  difference, the UI does (it reads the raw row state, §4).
- `CONTACT_EMAIL` stays env-only in v1 (D3); `tileUserAgent()` unchanged.
- Caching: none added. Tile route already reads settings per request; two extra
  single-row lookups per tile request are noise next to a PMTiles range read. If it
  ever matters, cache in `mapSettings()` with a 30 s TTL — explicitly deferred.

## 4. API contracts

All routes platform-owner-only (except where noted). Persian error strings, same style
as [`app/api/admin/map/settings/route.ts:24`](app/api/admin/map/settings/route.ts:24).

| Route | Method | Auth | Contract |
|---|---|---|---|
| `/api/admin/map/keys` | GET | `platform_owner` | `{ ok:true, keys:{ protomaps:{configured,source:'db'\|'env'\|'none',last4,updatedBy?,updatedAt?}, stadia:{…} }, contactEmail: string\|null }` — never a full value; `source:'broken'` when a sealed row exists but `openSecret` returns null |
| `/api/admin/map/keys` | POST `{slot:'protomaps'\|'stadia', value:string}` | `platform_owner` + step-up `owner_settings` (D2) | Validates: string, trimmed length 8–200, no whitespace/control chars → else 400 «کلید نامعتبر است». Seals with purpose `'map-keys'`, upserts row (+last4, audit). Returns masked slot state. 403 from `guardStepUp` passes through unchanged |
| `/api/admin/map/keys` | DELETE `{slot}` | same as POST | Deletes the row (env fallback resumes). Idempotent: deleting an absent row still 200 |
| `/api/admin/map/keys/test` | POST `{slot, value?}` | `platform_owner` | Fetches **one** real tile server-side with the provided value (or the stored/env one when omitted): Protomaps → z15 tile at a known-good coord, expect protobuf content-type; Stadia → z16 PNG. Returns `{ok, alive:boolean}` only — never the upstream body. 3 s timeout, same as tile fetches |

Idempotency: POST upsert is naturally idempotent; repeat submits converge to the same
row. No transaction spanning network I/O (test-connection runs outside any DB
transaction).

## 5. Master-secret coupling (the honest risk)

Sealed keys derive from `SESSION_SECRET` via [`deriveKey`](lib/auth.ts:137). Rotating
it (someone will, someday) makes stored keys unreadable. This is **accepted** for v1
because: (a) env fallback keeps maps serving; (b) UI surfaces `source:'broken'` with a
re-enter prompt; (c) the alternative — a second long-lived secret just for map keys —
is new operational surface for two low-value-per-key values. Revisit if key count grows.

## 6. Workflow simulation (Step 4)

- **Set:** panel POST → step-up → validate → seal → upsert → masked state returned →
  next tile request's `mapSettings()` unseals → resolver includes the new candidate.
  No restart anywhere.
- **Clear:** DELETE removes row → resolver falls to env value if present → panel chip
  shows «از سرور».
- **Broken seal:** `mapSettings()` gets null from `openSecret`, uses env; GET keys
  reports `source:'broken'`; owner re-POSTs → row overwritten with a fresh seal.
- **Concurrent owners:** both POST; last commit wins (single-row upsert); audit
  columns show who/when. Accepted (one-owner product).
- **Upstream down during test:** `{alive:false}` with a timeout-class message; nothing
  persisted.

## 7. Failure analysis (Step 5)

**Pre-mortem:** panel becomes the *de facto* only place anyone looks, env keys from the
TUI era are forgotten, then someone removes the env var during unrelated cleanup and
Stadia silently drops out of the raster stagger. → Mitigated by the `source` field in
the UI («از سرور» is visible) and by keeping env fallback forever per D1a.

**Post-mortem:** incident = "deep zoom blank after key rotation on the Stadia
dashboard, owner forgot to update the panel." Timeline: dashboard revoke → Stadia 401s
→ stagger falls through to OSM hosts (still serving) → owner notices via test-connection
or quota dashboard → re-pastes in panel → fixed without restart. Blast radius is a
degraded fallback, never a blank map — by construction (OSM hosts + local archive are
upstream of any key).

**Red-team:**
- *Guessing/pasting garbage at scale* → length/charset validation + step-up; upstream
  only sees one probe per explicit test click.
- *SSRF via slot/value* → slot is an enum; value never becomes a URL host (only a query
  param on the fixed Stadia/Protomaps hosts).
- *DB dump leaks keys* → values sealed; `last4` alone is useless for auth. Dump +
  `SESSION_SECRET` together still equals game over — same as TOTP secrets today,
  accepted parity.
- *Log leakage* → routes log slot + outcome only; grep-able rule: key material never
  enters `console.*`.

## 8. Verification criteria (Step 6, backend half)

Route tests (new file `tests/api/admin-map-keys.test.ts`, following existing
`tests/api/*` patterns with `SESSION_SECRET` + temp DB):

1. GET as non-owner → 403; as owner with nothing configured → both `source:'none'`.
2. POST valid Stadia key (fake) → 200 masked state; DB row sealed (raw value absent
   from `sealed`); GET shows `source:'db'`, correct `last4`.
3. POST invalid values (too short, spaces, unknown slot) → 400, no row.
4. POST without step-up trust → 403 pass-through (mock `guardStepUp` or omit the cookie).
5. DELETE → row gone; GET falls back to env `source` when env var set in test.
6. `openSecret` failure simulation (corrupt the sealed value) → GET `source:'broken'`,
   `mapSettings()` still returns env key.
7. Test-connection with stubbed fetch: 200 PNG → `alive:true`; 401 → `alive:false`;
   upstream body never echoed.
8. Resolver: with DB key present (via `mapSettings` in test DB), `rasterHostUrls`
   includes Stadia; env-only still works (existing tests unchanged).

Repo-level: `npx tsc --noEmit --skipLibCheck`; full `npm test` (or at minimum the map +
settings-adjacent suites); `npm run check:mobile` (UI half); no master-secret rotation
performed as part of this change.

## 9. Cross-cutting notes (UI ↔ backend reconciliation)

- UI state «خوانا نیست» maps to backend `source:'broken'` — the only place the
  contracts touch beyond masked `{configured, source, last4}`.
- UI preserves typed input on error; backend guarantees no partial write (single-row
  upsert), so retry is always safe.
- Test-connection is the only UI element that costs an upstream request; it is
  explicit-click only, never automatic on blur/paste.

## 10. Build order (when approved)

1. Migration + `platform_secrets` repo module (seal/open/masked-state helpers).
2. `mapSettings()` DB-key resolution + `lib/mapTiles.ts` consumption (env fallback kept).
3. Keys routes (GET/POST/DELETE/test) + step-up wiring.
4. Card section in [`BasemapCardView`](components/meridian/BasemapCard.tsx:278) +
   state wiring in [`BasemapCard`](components/meridian/BasemapCard.tsx:111).
5. Tests above; `docs/map-tiles.md` key-management paragraph update.
