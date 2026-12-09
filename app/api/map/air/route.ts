import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { airForDate } from "@/lib/repo/weather";

/** Stored CAMS air quality per cell for one date — the coverage map feed.
 *  Every payload carries model: "cams-estimate"; the UI must render the
 *  «تخمین» wording from AIR_BAND_LABEL_FA. Stored-only, like the weather
 *  feed next door. Window today−1 … today+16. */
export async function GET(req: NextRequest) {
  const session = await getSession(req);
  if (!session) return NextResponse.json({ ok: false, error: "ابتدا وارد شوید" }, { status: 401 });
  const date = req.nextUrl.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return NextResponse.json({ ok: false, error: "تاریخ نامعتبر است" }, { status: 400 });
  }
  const day = Date.parse(`${date}T00:00:00Z`);
  const today = Date.parse(`${new Date().toISOString().slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(day) || day < today - 86_400_000 || day > today + 16 * 86_400_000) {
    return NextResponse.json({ ok: false, error: "تاریخ خارج از بازهٔ پیش‌بینی است" }, { status: 400 });
  }
  const feed = await airForDate(date);
  return NextResponse.json({ ok: true, date, fetchedAt: feed.fetchedAt, model: feed.model, rows: feed.rows });
}
