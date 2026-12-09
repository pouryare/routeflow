import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import { weatherForDate } from "@/lib/repo/weather";

/** Stored weather per cell for one date — the coverage map tint feed.
 *  Read-only and stored-only: it never calls the provider, so a missing
 *  day is an empty payload, not a failure. Refresh stays manager-only in
 *  /api/sales/weather/refresh. Window today−1 … today+16. */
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
  const feed = await weatherForDate(date);
  return NextResponse.json({ ok: true, date, fetchedAt: feed.fetchedAt, rows: feed.rows });
}
