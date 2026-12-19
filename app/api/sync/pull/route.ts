import { syncAccount } from "@/lib/repo/syncAccount";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { hasSyncClient } from "@/lib/roles";
import { pullSince } from "@/lib/repo/syncPull";

/** Everything this session may see that changed since `?since=<iso>` (omit for a full
 *  snapshot), plus tombstones and the new watermark.
 *
 *  `hasSyncClient`, not a literal: see the constant for why the vendor is excluded and why
 *  that answer is stated once. The check stays HERE even though the shell no longer asks on
 *  the founder's behalf — this is the authoritative, DB-backed refusal, and the shell's
 *  gate is only a hint that saves the browser a pointless request. */
export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ ok: false, error: "احراز هویت نشده" }, { status: 401 });
  if (!hasSyncClient(session.role)) {
    return NextResponse.json({ ok: false, error: "این حساب همگام‌سازی ندارد" }, { status: 403 });
  }
  const requestedScope = req.headers.get("x-routeflow-sync-scope");
  const scope = await syncAccount(session);
  if ((scope.requiresScope || requestedScope !== null) && requestedScope !== scope.key) {
    return NextResponse.json({ ok: false, error: "حساب همگام‌سازی تغییر کرده است" }, { status: 409 });
  }


  const since = req.nextUrl.searchParams.get("since");
  // ?limit=N pages the answer (with ?after= and ?at= from the previous page); without it, everything at once.
  const limit = Number(req.nextUrl.searchParams.get("limit"));
  const page =
    Number.isInteger(limit) && limit >= 1
      ? { limit: Math.min(limit, 5000), after: req.nextUrl.searchParams.get("after"), at: req.nextUrl.searchParams.get("at") }
      : undefined;
  const result = await pullSince(session, since && since.length > 0 ? since : null, page);
  const payload = JSON.stringify({ ok: true, ...result, server_time: new Date().toISOString() });
  // The HTTP server compresses after the Next proxy; precompressed route bytes lose their encoding header.
  return new Response(payload, { headers: { "content-type": "application/json" } });
}
