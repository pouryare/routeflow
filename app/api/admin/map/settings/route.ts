import { NextRequest, NextResponse } from "next/server";
import fs from "node:fs/promises";
import { requireRole } from "@/lib/session";
import { mapSettings, saveMapSettings } from "@/lib/repo/mapSettings";

/** The platform owner's basemap policy: the active settings plus the live archive's state.
 *  GET reports; POST saves a validated patch. Platform owner only. */
export async function GET(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;
  const settings = await mapSettings();
  const stat = await fs.stat(settings.tilesPath).catch(() => null);
  return NextResponse.json({
    ok: true,
    settings,
    archive: stat ? { path: settings.tilesPath, size: stat.size, mtime: stat.mtime.toISOString() } : null,
  });
}

export async function POST(req: NextRequest) {
  const guard = await requireRole(req, ["platform_owner"]);
  if (!guard.ok) return guard.response;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body !== "object") return NextResponse.json({ ok: false, error: "درخواست نامعتبر است" }, { status: 400 });
  try {
    const settings = await saveMapSettings(body);
    return NextResponse.json({ ok: true, settings });
  } catch (err) {
    return NextResponse.json({ ok: false, error: (err as Error).message }, { status: 400 });
  }
}