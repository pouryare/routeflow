import { NextRequest, NextResponse } from "next/server";
import { parseTileCoord, resolveMapTile } from "@/lib/mapTiles";
import { mapSettings } from "@/lib/repo/mapSettings";

// Public on purpose (see proxy.ts): the tiles are OpenStreetMap's open data, and a
// cookie-free request is what lets the CDN cache them for every user.
export async function GET(_req: NextRequest, ctx: RouteContext<"/api/map/tiles/[z]/[x]/[y]">) {
  const { z, x, y } = await ctx.params;
  const c = parseTileCoord(z, x, y);
  if (!c) return NextResponse.json({ ok: false, error: "کاشی نامعتبر" }, { status: 400 });

  const result = await resolveMapTile(c.z, c.x, c.y, await mapSettings());
  // A week: the file is refreshed every few months, and a stale tile is harmless.
  const cache = "public, max-age=604800";
  // No tile here (open sea, outside the extract): MapLibre draws an empty 204 as blank ground.
  if (result.kind === "miss") return new NextResponse(null, { status: 204, headers: { "Cache-Control": cache } });
  // Neither the online source nor the retained local archive could serve this tile.
  if (result.kind === "unavailable") {
    console.warn(`[map] tile ${c.z}/${c.x}/${c.y} unavailable — ${result.reason}`);
    return NextResponse.json({ ok: false, error: "فایل نقشه روی سرور نیست" }, { status: 503 });
  }

  return new NextResponse(new Uint8Array(result.bytes), {
    headers: {
      "Content-Type": result.raster ? "image/png" : "application/x-protobuf",
      "Cache-Control": cache,
      Vary: "Accept-Encoding",
    },
  });
}