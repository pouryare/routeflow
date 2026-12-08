import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/session";
import { checkMapKey, isMapKeySlot, mapKeyValues } from "@/lib/repo/mapKeys";

/** «آزمایش اتصال»: fetches one real tile with the candidate key (the typed one when
 *  given, otherwise the stored/env one) and answers only whether it worked. The
 *  upstream body is never echoed, and nothing is saved. Platform owner only;
 *  no step-up — it changes nothing. */

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function POST(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || !isMapKeySlot(body.slot)) return bad("کلید نامعتبر است");
  const slot = body.slot;

  let key: string | null;
  if (body.value !== undefined) {
    const checked = checkMapKey(body.value);
    if (!checked.ok) return bad(checked.error);
    key = checked.key;
  } else {
    key = (await mapKeyValues())[slot];
  }
  if (!key) return NextResponse.json({ ok: true, alive: false });

  const url =
    slot === "protomaps"
      ? `https://api.protomaps.com/tiles/v3/15/21061/12902.mvt?key=${key}`
      : `https://tiles.stadiamaps.com/tiles/osm_bright/16/42336/25838.png?api_key=${key}`;
  const want = slot === "protomaps" ? "application/x-protobuf" : "image/png";
  let alive = false;
  try {
    const res = await fetch(url, {
      headers: { "User-Agent": `RouteFlow/1.0 (+map tiles; contact: ${process.env.CONTACT_EMAIL?.trim() || "unset"})` },
      signal: AbortSignal.timeout(5000),
    });
    alive = res.ok && (res.headers.get("content-type") ?? "").includes(want);
    await res.body?.cancel().catch(() => {});
  } catch {
    alive = false;
  }
  return NextResponse.json({ ok: true, alive });
}
