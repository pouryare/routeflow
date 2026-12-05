import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs/promises";
import { Readable } from "node:stream";
import { requireRole } from "@/lib/session";
import { mapSettings } from "@/lib/repo/mapSettings";

/** Streams the current basemap archive to a platform owner as an attachment. The map file is
 *  hundreds of MB and never in git, so this is the owner's only way to take a copy off the
 *  server. Platform owner only: a whole basemap is the platform's, not a company's. */
export async function GET(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;

  const { tilesPath } = await mapSettings();
  const handle = await fs.open(tilesPath, "r").catch(() => null);
  if (!handle) return NextResponse.json({ ok: false, error: "فایل نقشه روی سرور نیست" }, { status: 503 });
  const stat = await handle.stat().catch(() => null);
  if (!stat) { await handle.close(); return NextResponse.json({ ok: false, error: "فایل نقشه روی سرور نیست" }, { status: 503 }); }

  const node = handle.createReadStream();
  const body = Readable.toWeb(node) as ReadableStream;
  node.on("close", () => void handle.close());

  return new Response(body, {
    headers: {
      "Content-Type": "application/octet-stream",
      "Content-Length": String(stat.size),
      "Content-Disposition": `attachment; filename="basemap.pmtiles"`,
      "Cache-Control": "no-store",
    },
  });
}