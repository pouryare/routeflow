import { syncAccount } from "@/lib/repo/syncAccount";
import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { hasSyncClient } from "@/lib/roles";
import { applyMutations, type IncomingMutation } from "@/lib/repo/syncMutations";

/** Drain the client outbox. Idempotent on client_uuid, so a retry after a dropped
 *  response is a no-op. `server_time` lets the client re-measure its clock skew.
 *
 *  Same gate as the pull, and for the same reason: a `platform_owner` is the vendor rather
 *  than a device that goes offline. Stated once, in lib/roles.ts, so the two routes cannot
 *  drift apart and behalf a third hand-written copy the shell used to imply. */
export async function POST(req: NextRequest) {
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


  const body = (await req.json().catch(() => null)) as {
    device_id?: string;
    mutations?: IncomingMutation[];
  } | null;
  const muts = Array.isArray(body?.mutations) ? body!.mutations : [];
  if (muts.length === 0) {
    return NextResponse.json({ ok: true, results: {}, server_time: new Date().toISOString() });
  }
  if (muts.length > 200) {
    return NextResponse.json({ ok: false, error: "دستهٔ همگام‌سازی خیلی بزرگ است" }, { status: 413 });
  }

  const stamped = muts.map((m) => ({ ...m, device_id: m.device_id ?? body?.device_id ?? null }));
  /* The impersonator rides along: this is an OFFLINE client, so a write queued in the
     * founder's browser under a driver's name must still record that the founder was there. */
  const results = await applyMutations(session.organizationId, session.user.id, stamped, session.actorId);
  return NextResponse.json({ ok: true, results, server_time: new Date().toISOString() });
}
