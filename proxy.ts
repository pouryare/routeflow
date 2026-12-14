import { NextRequest, NextResponse } from "next/server";
import { namesDemoRecord } from "@/lib/tutorials/pretend";
import { isMcpGateway } from "@/lib/mcp/gateway";
import { COOKIE_NAME, parseSessionToken } from "./lib/auth";
import { isAccountantPath, isShareholderPath, isVanRole, MANAGE_ROLES, OWNER_ROLES } from "@/lib/roles";

// /sw.js, the manifest, and the offline fallback stay unauthenticated on purpose:
// a service worker script must return the same bytes regardless of session state, or
// the browser's SW update check can be fed the login page's HTML instead of the actual
// script. None of these carry any customer/business data, so exempting them is safe.
/** The folders under public/: static files, the same for every signed-in role. */
const PUBLIC_FILE_DIRS = ["/map/", "/fonts/", "/basemap-thumbs/", "/avatars/", "/tutorials/"];
const PUBLIC_PATHS = ["/login", "/api/login", "/api/login/second-factor", "/api/login/brand", "/api/domains/ask", "/api/health", "/sw.js", "/manifest.webmanifest", "/offline", "/icon.svg", "/fonts/Vazirmatn-Regular.ttf"];

// A coarse gate on the token's own claims -- NOT an authorisation decision. Middleware
// cannot safely reach SQLite, so it cannot know that a user has since been demoted or
// deactivated; a stale claim still passes here. Every route does the authoritative,
// DB-backed check via requireRole() in lib/session.ts. The job of this file is to stop a
// driver's browser downloading the admin bundle, not to protect the data behind it.
function loginUrlFor(req: NextRequest, pathname: string): URL {
  const url = new URL("/login", req.url);
  // The login form reads this to say that a session ended, rather than showing a bare
  // form to someone who believed they were still signed in.
  url.searchParams.set("next", pathname === "/mcp/authorize" ? pathname + req.nextUrl.search : pathname);
  // Only someone who HAD a cookie is told their session ended; a first visit just gets the form.
  if (req.cookies.get(COOKIE_NAME)?.value) url.searchParams.set("expired", "1");
  return url;
}

/** Paths a session that must change its password may still reach (F35). A file with an
 *  extension is a static asset (icons, fonts), which carries nothing behind the gate. */
function isPasswordChangePath(pathname: string): boolean {
  return (
    pathname === "/password" ||
    pathname === "/api/me/password" ||
    pathname === "/api/logout" ||
    /\.[a-z0-9]+$/i.test(pathname)
  );
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  if (isMcpGateway(req.headers)) {
    if (pathname === "/mcp/authorize" || pathname === "/api/mcp" || pathname === "/api/mcp/oauth/token" ||
      pathname === "/.well-known/oauth-protected-resource/api/mcp" || pathname === "/.well-known/oauth-authorization-server" ||
      pathname.startsWith("/_next/static/") || pathname.startsWith("/fonts/")) return NextResponse.next();
    return new NextResponse(null, { status: 404 });
  }

  // Map tiles are OpenStreetMap's open data; served without a session so the CDN can cache them.
  if (PUBLIC_PATHS.some((p) => pathname === p) || pathname.startsWith("/_next") || pathname.startsWith("/api/map/tiles/")) {
    return NextResponse.next();
  }

  // The sweep cron (scripts/run-sweeps.mjs) has no cookie -- it carries the shared
  // SWEEP_TOKEN. This is the coarse gate that lets it past the manager-cookie check;
  // the route (lib/sweepAuth) re-verifies the token in constant time.
  const sweepToken = process.env.SWEEP_TOKEN;
  if (
    sweepToken &&
    req.headers.get("x-sweep-token") === sweepToken &&
    (pathname === "/api/rules/run" ||
      pathname === "/api/analysis/refresh" ||
      pathname === "/api/predict/refresh" ||
      pathname === "/api/storages/sweep" ||
      pathname === "/api/admin/archive" ||
      pathname === "/api/admin/map/refresh")
  ) {
    return NextResponse.next();
  }

  // A tutorial's demo record (`demo-…` or a negative id) never reaches a route, even if a practice
  // save slipped past the browser's pretend layer (lib/tutorials/pretend.ts).
  if (namesDemoRecord(pathname)) {
    return NextResponse.json({ ok: false, error: "این یک نمونهٔ آموزشی است و ذخیره نمی‌شود" }, { status: 400 });
  }

  // The versioned integration routes authenticate bearer keys inside their handlers.
  if (pathname === "/api/mcp" || pathname === "/api/mcp/oauth/token" ||
      pathname === "/.well-known/oauth-protected-resource/api/mcp" || pathname === "/.well-known/oauth-authorization-server" ||
      pathname === "/api/v1/customers" || pathname === "/api/v1/historical-sales/preview" ||
      pathname === "/api/v1/workflows" || pathname.startsWith("/api/v1/workflows/") ||
      /^\/api\/v1\/customers\/[^/]+\/historical-notes$/.test(pathname)) {
    return NextResponse.next();
  }

  const claims = parseSessionToken(req.cookies.get(COOKIE_NAME)?.value);
  const isApi = pathname.startsWith("/api");

  // uid 0 was the shared-password session, which no longer exists. Such a cookie still
  // has a valid signature, so without this it would sail through here and then fail every
  // API call -- pages loading, nothing on them working. Treat it as signed out, which is
  // what it is, and send the holder to a login form that can actually help them.
  if (!claims || claims.uid === 0) {
    const res = isApi
      ? NextResponse.json({ ok: false, error: "احراز هویت نشده" }, { status: 401 })
      : NextResponse.redirect(loginUrlFor(req, pathname));
    // Clear it on the way out. A cookie that can never work again is worse than none:
    // the browser keeps presenting it, every navigation takes the same round trip to be
    // refused, and the holder has no way to tell a dead session from a broken app.
    res.cookies.set(COOKIE_NAME, "", { path: "/", maxAge: 0 });
    return res;
  }

  /* A file from public/ (map sprites, fonts, thumbnails) is the same for every role, so the role gates
     below have nothing to say about it. Without this a driver's map asked for /map/sprites/light.json,
     was redirected to /work/route, and got the whole driver page back instead: no map icons, and two extra
     server renders of /work/route on every visit. Only public/'s own folders, so a page path that happens
     to end in a dot-something still meets its gate. */
  if (PUBLIC_FILE_DIRS.some((d) => pathname.startsWith(d)) && /\.[a-z0-9]+$/i.test(pathname)) return NextResponse.next();

  /* A shareholder reaches their own page, their settings and signing out; every other path, API included, is
     answered with a way back to /reports/board. This is an allowlist, not a list of what to refuse, because a role
     added later is "everything but" until someone remembers it. The page does its own check as well. */
  if (claims.role === "shareholder" && !isShareholderPath(pathname)) {
    return isApi
      ? NextResponse.json({ ok: false, error: "این بخش برای شما باز نیست" }, { status: 403 })
      : NextResponse.redirect(new URL("/reports/board", req.url));
  }

  /* H3: the accountant reaches the books, their settings and signing out; the same allowlist shape. */
  if (claims.role === "accountant" && !isAccountantPath(pathname)) {
    return isApi
      ? NextResponse.json({ ok: false, error: "این بخش برای شما باز نیست" }, { status: 403 })
      : NextResponse.redirect(new URL("/accounting/journal", req.url));
  }

  /* F35: a password an owner chose is a one-time key. Until it is replaced, the only places open
     are the form that replaces it, its route, and signing out; everything else is sent there. */
  if (claims.pw === 1 && !isPasswordChangePath(pathname)) {
    return isApi
      ? NextResponse.json({ ok: false, error: "ابتدا رمز عبور تازه‌ای انتخاب کنید" }, { status: 403 })
      : NextResponse.redirect(new URL("/password", req.url));
  }

  const deny = (to: string) =>
    isApi
      ? NextResponse.json({ ok: false, error: "دسترسی لازم را ندارید" }, { status: 403 })
      : NextResponse.redirect(new URL(to, req.url));

  const isAdmin = ["/admin", "/people", "/crm/rating-tags", "/sales/discounts", "/api/admin"].some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
  // The account switcher: owner/platform_owner only, and it shares the admin gate so the
  // two cannot drift. Listed separately because it is NOT under /admin.
  const isSwitch = pathname === "/switch" || pathname.startsWith("/api/admin/impersonatable");
  const isDriver = pathname.startsWith("/work/route") || pathname.startsWith("/api/driver");
  // The representatives admin surface is also open to rep_manager -- it is the channel
  // they run. Every other admin path stays owner-only. The routes themselves re-check.
  const isRepAdmin = pathname.startsWith("/api/admin/representatives");

  // Phase 8: the /reps surface is a manager + rep_manager tool (the routes re-check).
  const isReps = pathname.startsWith("/sales/reps") || pathname.startsWith("/api/sales/reps");
  if (
    isReps &&
    !OWNER_ROLES.includes(claims.role) &&
    claims.role !== "group_manager" &&
    claims.role !== "rep_manager"
  ) {
    return deny("/reports/sales-summary");
  }

  // Board & Pocket: the task Board and the recurrence editor are a manager + rep_manager
  // tool. The Pocket (/work/pocket, /api/pocket) is opener -- a salesperson's own home --
  // so it is deliberately NOT here. The routes re-check.
  const isTaskBoard =
    pathname.startsWith("/work/tasks") ||
    pathname.startsWith("/api/board") ||
    pathname.startsWith("/api/task-recurrences");
  if (
    isTaskBoard &&
    !OWNER_ROLES.includes(claims.role) &&
    claims.role !== "group_manager" &&
    claims.role !== "rep_manager"
  ) {
    return deny("/reports/sales-summary");
  }

  /* Login-As: «بازگشت» is called while the session is still the impersonated user's, so
     this one method on this one path is open to any signed-in session. The route itself
     refuses anything that is not a genuine impersonation by the saved owner. */
  const isEndImpersonation = pathname === "/api/admin/impersonate" && req.method === "DELETE";
  if ((isAdmin || isSwitch) && !isEndImpersonation
      && !OWNER_ROLES.includes(claims.role)
      && !(isRepAdmin && claims.role === "rep_manager")) {
    return deny("/reports/sales-summary");
  }
  /* A platform_owner is let through to see NotAVanNotice, which offers the switcher. Without
     this exemption the request is bounced here and the notice never renders — the spec's
     §4.3 calls this out by name. Scoped to platform_owner ONLY: an owner or group_manager
     is still denied, because they were not invited to inspect a driver's day. */
  if (isDriver && !isVanRole(claims.role) && claims.role !== "platform_owner") return deny("/reports/sales-summary");

  // /reports/coverage aggregates a whole group's revenue, debt and coverage, and hands the reader a
  // CSV of every row behind the totals. A salesperson is
  // scoped to their own orders, so for them these are not a wider view of their own data
  // but somebody else's -- they get their own figures at /sales/me instead.
  const isGroupWide = pathname === "/reports/coverage" || pathname.startsWith("/reports/coverage/");
  if (isGroupWide && claims.role === "phone_sales") return deny("/reports/sales-summary");

  // F137: leads and revenue per source across a group; a manager/owner view.
  if (pathname.startsWith("/reports/lead-sources") && !OWNER_ROLES.includes(claims.role) && claims.role !== "group_manager") {
    return deny("/reports/sales-summary");
  }

  // F54: incomplete customer records across a group; a manager/owner view like the reason report.
  if (pathname.startsWith("/crm/data-quality") && !OWNER_ROLES.includes(claims.role) && claims.role !== "group_manager") {
    return deny("/reports/sales-summary");
  }

  // The reason report counts a whole group's failures and cancellations; a manager/owner view.
  if (pathname.startsWith("/reports/reasons") && !OWNER_ROLES.includes(claims.role) && claims.role !== "group_manager") {
    return deny("/reports/sales-summary");
  }

  // The cheque board and its API are a manager/owner tool -- a salesperson records a
  // cheque as a payment via /finance/payments, but does not run the deposit/bounce
  // lifecycle. The API re-checks; this keeps the bundle and the tab off their screen.
  const isCheques = pathname.startsWith("/finance/cheques") || pathname.startsWith("/api/cheques");
  if (isCheques && !OWNER_ROLES.includes(claims.role) && claims.role !== "group_manager") {
    return deny("/reports/sales-summary");
  }

  // The batch board + its write APIs are a warehouse/owner tool. A salesperson files a
  // quality complaint (/crm/complaints stays open to them) but does not run the batch
  // status machine or record stock movements. The routes re-check.
  const isBatchAdmin =
    pathname.startsWith("/operations/batches") ||
    pathname.startsWith("/api/sales/batches") ||
    pathname.startsWith("/api/sales/stock/movements") ||
    // Phase 3: the delivery retry/complete routes are a desk job. The order-transition route
    // is open to salesperson+/work/route -- it gates itself by the transition's own roles.
    pathname.startsWith("/api/sales/deliveries") ||
    // Phase 5: routing is a desk job.
    pathname.startsWith("/operations/routing") ||
    pathname.startsWith("/operations/hours") ||
    pathname.startsWith("/api/sales/routing") ||
    pathname.startsWith("/api/sales/vehicles") ||
    pathname.startsWith("/api/sales/route-templates") ||
    pathname.startsWith("/api/sales/runs/") ||
    // Phase 6: weather refresh + factor tuning are manager tools; the read is opener.
    pathname.startsWith("/api/sales/weather/refresh") ||
    pathname.startsWith("/api/sales/capacity-factors") ||
    // Phase 7: targets + rule tuning are manager tools.
    pathname.startsWith("/api/targets") ||
    pathname.startsWith("/api/rules") ||
    // Phase 9: the analysis sweep is a manager/scheduler hook. The read routes gate
    // themselves (kpis/action-center open to salesperson at own scope; why/margin
    // manager-only inside the route).
    pathname.startsWith("/api/analysis/refresh") ||
    // Phase 10: prediction is a manager tool end to end.
    pathname.startsWith("/api/predict") ||
    pathname.startsWith("/reports/forecast");
  if (isBatchAdmin && !OWNER_ROLES.includes(claims.role) && claims.role !== "group_manager") {
    return deny("/reports/sales-summary");
  }

  // A driver has a short list, not a menu. Sending them anywhere outside it back to their
  // own screen keeps the whole customer/coverage surface off a device that spends the day
  // in a vehicle, and means a mistyped URL is not the thing standing between a driver and
  // the debt ledger. The lead run joins that list because it is the same work seen from
  // the other end: the stops they drive, and what happened at each one.
  // The sync endpoints are the exception: the driver app IS an offline client, so it
  // must be able to push its outbox and pull its run. The routes scope by session.
  // Phase 7: the driver's briefing + their own task actions live off /work/route.
  const isSync = pathname.startsWith("/api/sync");
  const isCrm = pathname === "/crm" || pathname.startsWith("/crm/") || pathname.startsWith("/api/crm");
  const isDriverVisits = pathname.startsWith("/api/crm/driver-visits");
  const isVan = isVanRole(claims.role);
  if (isCrm && !isDriverVisits && isVan) return deny("/work/route");
  if (isDriverVisits && !isVan) return deny("/reports/sales-summary");

  const isDriverBriefing =
    // Signing out, and the session/prefs reads the shell makes: «خروج» on /work/route posts to
    // /api/logout, and a 403 here left a van role unable to end its session.
    pathname === "/api/logout" ||
    pathname === "/api/me" ||
    pathname === "/api/prefs" ||
    // Tutorials: the person's own progress, step counts and what a manager sent them.
    pathname.startsWith("/api/tutorials") ||
    pathname.startsWith("/tutorials/voice/") ||
    pathname.startsWith("/api/crm/driver-visits") ||
    pathname === "/start" ||
    pathname === "/api/today" ||
    pathname.startsWith("/api/tasks") ||
    // Phase 8: the objection library is useful at the door.
    pathname.startsWith("/learning/academy") ||
    // The van catalogue and the price sheet it prints (no cost on either).
    pathname === "/sales/catalogue" ||
    // VC4: the sale and sample a van role records at the door (the routes scope every read to the caller).
    pathname === "/sales/door-sale" ||
    // F26/F88: a van role files the costs they paid; the API scopes every read to the caller.
    pathname === "/finance/my-expenses" ||
    pathname.startsWith("/api/expense-claims") ||
    pathname === "/sales/catalogue/print" ||
    pathname.startsWith("/api/sales/academy") ||
    // Lesson and product pictures, read by every role.
    pathname.startsWith("/api/content-images") ||
    // Notifications Phase 2: a driver receives delivery.failed and task.assigned, so they
    // own the same opt-in matrix, quiet hours and device linking as everyone else. Every
    // one of these routes already scopes to the caller's own session.
    pathname.startsWith("/settings") ||
    pathname.startsWith("/api/notifications") ||
    // The live channel: /work/route's LiveRefresh and bell listen on it, and the route already scopes
    // a van role to its own runs (lib/live/visibility.ts). Refused here, it 403'd on every page.
    pathname === "/api/live" ||
    pathname.startsWith("/api/push/subscribe") ||
    // The lead run a driver works, and the visit recorded at the door.
    // /api/leads/locations/[id]/visit has admitted a driver in requireRole since it was
    // written, but it lives under /api/leads rather than /api/crm/driver-visits -- so the
    // gate below answered every visit a driver tried to record, and the route never ran.
    // The allowlist is what lets the request arrive.
    //
    // `/crm/map-pins` was on this list and is not any more: the page is the office's pin pool
    // now, and the driver's own work is on /work/route, which they are already allowed. With
    // this line gone, the `isVan` gate below catches a van role asking for the pool and
    // sends them to their own day. There is deliberately no second /crm/map-pins check further
    // down -- the two-tier gate already says it, and a third copy is how a gate drifts.
    pathname.startsWith("/api/leads/locations") ||
    pathname.startsWith("/api/lead-runs");
  if (isVan && !isDriver && !isSync && !isDriverBriefing) return deny("/work/route");

  /* /crm/map-pins is the office's pin pool, and the pool is a manager's tool. The allowlist
     above describes who a VAN role may reach -- it says nothing about a rep who should
     not. `isManager` is `!isVanRole`, so a phone_sales rep satisfies every manager
     comparison in the app and reached the pool and the «سپردن مسیر» hand-off, on a URL
     the nav hid but the gate never checked.

     appNav.ts already draws the line: /crm/map-pins is `ready: isRepLead(r)`. This makes the
     gate match it, so the nav is a gate rather than a suggestion.

     /crm rather than /reports/sales-summary, because that is where a rep's leads actually live:
     crm/page.tsx redirects a van role and otherwise opens on today's follow-ups, and
     /api/crm/businesses admits CRM_ROLES -- which includes phone_sales.

     Placed AFTER the isVan gate on purpose. A van role must be sent to /work/route (their
     own day, which now holds both kinds of work) rather than /crm -- which would bounce
     them straight back, because the isCrm gate above 403s them first. */
  const isPinPool = pathname === "/crm/map-pins" || pathname.startsWith("/crm/map-pins/");
  /* `OWNER_ROLES`, not the literal "owner". This gate read
     `claims.role !== "owner" && claims.role !== "group_manager" && ...` and was correct
     for every role except one: platform_owner is a documented strict superset of owner
     (lib/roles.ts:68), so the platform's own god key was bounced from /crm/map-pins to /crm by a
     condition that looked identical to the three around it.

     The point of the constant is that a role added to it in ONE place reaches every gate
     that admits owners. A hand-written list has to be found and edited by hand, and the
     one copy nobody remembers is the one that quietly excludes somebody.

     The accounting gate further down, added with the ledger, uses the constant; this one
     predates it by a long way and was never revisited. That is how the same trap got
     avoided in new code and left standing in old. */
  if (
    isPinPool &&
    !OWNER_ROLES.includes(claims.role) &&
    claims.role !== "group_manager" &&
    claims.role !== "rep_manager"
  ) {
    return deny("/crm");
  }

  /* Pages whose data routes answer the managers only. The route planner and the places list read
     /api/locations, /api/facilities, /api/customers and /api/activity, which are MANAGE_ROLES; a
     salesperson or rep manager who opened them got a page of 403s. appNav.ts hides the same
     tabs, so the nav is again a gate rather than a suggestion. (/crm/coverage-map and /crm/gallery stay open to
     them: their data routes now admit read access, scoped to the caller's group.) */
  const isManagerOnlyPage = ["/operations/route-planner", "/operations/facilities"].some(
    (p) => pathname === p || pathname.startsWith(`${p}/`),
  );
  if (isManagerOnlyPage && !MANAGE_ROLES.includes(claims.role)) return deny("/reports/sales-summary");

  /* Receipts and complaints: the APIs admit the managers and phone_sales, not rep_manager. */
  if (
    claims.role === "rep_manager" &&
    (pathname.startsWith("/finance/payments") || pathname.startsWith("/crm/complaints"))
  ) {
    return deny("/reports/sales-summary");
  }

  /* The accounting reports are org-wide money: the whole ledger, every supplier, every
     margin. Gate at the edge AND re-check inside each page, the same two-tier shape as
     isCheques above — this keeps the bundle and the tab off a rep's screen; the page's own
     check is the one that is authoritative.

     OWNER_ROLES, never a literal: `platform_owner` is a documented strict superset of
     owner, so a hand-written `claims.role !== "owner"` would lock the platform's own god
     key out of the books while reading exactly like the surrounding code.

     A group_manager may READ the journal and expenses — they can enter expenses, so hiding
     those from them would be hiding their own work — but not the trial balance, the balance
     sheet, the income statement, or what the org owes. */
  const isAccounting =
    pathname === "/accounting" || pathname.startsWith("/accounting/");
  if (isAccounting && !OWNER_ROLES.includes(claims.role) && claims.role !== "accountant" && claims.role !== "group_manager") {
    return deny("/reports/sales-summary");
  }

  // Period close and manual journals change the books, so they stay owner-only while a
  // manager keeps read access to the reports above.
  const isAccountingWrite =
    pathname.startsWith("/api/accounting/periods") ||
    pathname.startsWith("/api/accounting/journals") ||
    pathname.startsWith("/api/accounting/shareholders") ||
    pathname.startsWith("/api/accounting/legal-form") ||
    pathname.startsWith("/api/accounting/profit-split") ||
    pathname.startsWith("/api/accounting/cost-rules");
  // H3: the accountant posts, reverses and closes, so the periods and journals routes admit them too.
  const accountantMayWrite = claims.role === "accountant" && (pathname.startsWith("/api/accounting/periods") || pathname.startsWith("/api/accounting/journals"));
  if (isAccountingWrite && !OWNER_ROLES.includes(claims.role) && !accountantMayWrite) {
    return deny("/reports/sales-summary");
  }

  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
