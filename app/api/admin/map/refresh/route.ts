import { NextRequest, NextResponse } from "next/server";
import { spawn } from "node:child_process";
import fs from "node:fs/promises";
import path from "node:path";
import { timingSafeEqual } from "node:crypto";
import { requireRole } from "@/lib/session";
import { guardStepUp } from "@/lib/repo/stepUp";
import { mapSettings } from "@/lib/repo/mapSettings";
import { OFFLINE_PROVIDER_ID, PROVIDERS } from "@/lib/mapProviders";
import { IRAN_PROVINCES } from "@/lib/iranProvinces";
import { provinceArchivePath } from "@/lib/mapArchives";

/** The sweep-cron entry point: rebuilds every province from the provider's newest build.
 *  A platform owner's session or the sweep cron's x-sweep-token both work. Progress goes to
 *  the process log; the dashboard uses POST /api/admin/map/build for streamed progress. */

function tokenOk(header: string | null): boolean {
  const secret = process.env.SWEEP_TOKEN;
  if (!secret || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

function buildProvince(
  province: { id: string; bbox: [number, number, number, number] },
  source: string,
  version: string,
  maxzoom: number
): Promise<{ code: number; out: string }> {
  const script = path.join(process.cwd(), "scripts", "refresh-basemap.mjs");
  const env = {
    ...process.env,
    ROUTEFLOW_MAP_SOURCE: source,
    ROUTEFLOW_MAP_TILES: provinceArchivePath(province.id),
    ROUTEFLOW_MAP_BBOX: province.bbox.join(","),
    ROUTEFLOW_MAP_VERSION: version,
    ROUTEFLOW_MAP_MAXZOOM: String(maxzoom),
  };
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script], { env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { out += d; });
    p.on("error", (err) => resolve({ code: 1, out: `${out}${err.message}` }));
    p.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

let running = false;

export async function POST(req: NextRequest) {
  if (!tokenOk(req.headers.get("x-sweep-token"))) {
    const guard = await requireRole(req, ["platform_owner"]);
    if (!guard.ok) return guard.response;
    const stepUp = await guardStepUp(req, guard.session, "owner_settings");
    if (stepUp) return stepUp;
  }
  if (running) return NextResponse.json({ ok: false, error: "یک ساخت در حال اجراست" }, { status: 409 });

  const settings = await mapSettings();
  // The cron/refresh path always rebuilds the OFFLINE (Protomaps) archive, whatever online
  // source is selected, so the local fallback the resolver falls back to is always fresh.
  const provider = PROVIDERS[OFFLINE_PROVIDER_ID];
  const latest = await provider.latest().catch(() => null);
  if (!latest) return NextResponse.json({ ok: false, error: `آخرین نسخه از ${provider.label} پیدا نشد` }, { status: 502 });

  // Optional `keep`: a list of province ids to retain. Every province NOT in this list has its
  // on-disk archive swept (deleted), so deselecting a province and refreshing removes its tiles.
  // Absent/empty keep means "sweep nothing" (full rebuild), preserving the old behaviour.
  const body = (await req.json().catch(() => null)) as { keep?: unknown } | null;
  const keep = new Set(
    Array.isArray(body?.keep) ? (body!.keep as unknown[]).filter((x): x is string => typeof x === "string") : []
  );

  running = true;

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (line: Record<string, unknown>) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(JSON.stringify(line) + "\n")); } catch { closed = true; }
      };
      const close = () => { if (closed) return; closed = true; try { controller.close(); } catch { /* already */ } };

      let ok = true;
      let swept = 0;
      const total = IRAN_PROVINCES.length;
      let done = 0;
      try {
        send({ phase: "resolve", percent: 0, message: "یافتن آخرین نسخه", version: latest!.version });
        for (const province of IRAN_PROVINCES) {
          if (keep.size > 0 && !keep.has(province.id)) {
            const sweptOne = await Promise.all([
              fs.rm(provinceArchivePath(province.id), { force: true }),
              fs.rm(`${provinceArchivePath(province.id)}.ver`, { force: true }),
            ]).then(() => true).catch(() => false);
            if (sweptOne) swept++;
            send({ phase: "sweep", percent: Math.round((done / total) * 100), message: `پاک‌کردن ${province.fa}`, swept });
          } else {
            send({ phase: "extract", percent: Math.round((done / total) * 100), message: `ساخت ${province.fa}`, version: latest!.version });
            const r = await buildProvince(province, latest!.url, latest!.version, settings.maxzoom);
            if (r.code !== 0) ok = false;
          }
          done++;
        }
        send({ phase: ok ? "done" : "error", percent: 100, version: latest!.version, swept, upToDate: true, message: ok ? "به‌روزرسانی شد" : "ساخت نقشه ناموفق بود" });
      } finally {
        running = false;
        close();
      }
    },
    cancel() { running = false; },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}