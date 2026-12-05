import { NextRequest, NextResponse } from "next/server";
import path from "node:path";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";
import { timingSafeEqual } from "node:crypto";
import { requireRole } from "@/lib/session";
import { guardStepUp } from "@/lib/repo/stepUp";
import { mapSettings } from "@/lib/repo/mapSettings";
import { OFFLINE_PROVIDER_ID, PROVIDERS } from "@/lib/mapProviders";
import { IRAN_PROVINCES } from "@/lib/iranProvinces";
import { provinceArchivePath, provinceVersion } from "@/lib/mapArchives";

/** Builds the basemap for one or more provinces, streaming NDJSON progress as it goes.
 *
 *  A platform owner's session or the sweep cron's x-sweep-token both work. For each selected
 *  province the server resolves the provider's newest build (verified to exist), skips it when
 *  the on-disk archive already holds that version, otherwise runs scripts/refresh-basemap.mjs
 *  and streams its phase/percent lines. The app must be restarted before readTile() reads a
 *  replaced file.
 *
 *  The response is application/x-ndjson: one JSON object per line, each
 *  { phase, percent?, message?, version?, path?, error?, upToDate? }. */

function tokenOk(header: string | null): boolean {
  const secret = process.env.SWEEP_TOKEN;
  if (!secret || !header) return false;
  const a = Buffer.from(header), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

const encoder = new TextEncoder();

interface BuildLine {
  phase: string;
  percent?: number;
  message?: string;
  version?: string;
  path?: string;
  error?: string;
  upToDate?: boolean;
}

/** Spawn the refresh script for one province and forward its NDJSON lines to `send`. Resolves
 *  when the script exits. */
function buildProvince(
  province: { id: string; bbox: [number, number, number, number] },
  source: string,
  version: string,
  maxzoom: number,
  send: (line: BuildLine) => void
): Promise<void> {
  const script = path.join(process.cwd(), "scripts", "refresh-basemap.mjs");
  const dest = provinceArchivePath(province.id);
  const env = {
    ...process.env,
    ROUTEFLOW_MAP_SOURCE: source,
    ROUTEFLOW_MAP_TILES: dest,
    ROUTEFLOW_MAP_BBOX: province.bbox.join(","),
    ROUTEFLOW_MAP_VERSION: version,
    ROUTEFLOW_MAP_MAXZOOM: String(maxzoom),
  };
  return new Promise((resolve) => {
    const p = spawn(process.execPath, [script], { env, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    const onData = (d: Buffer) => {
      buf += d.toString();
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        const t = line.trim();
        if (!t) continue;
        try { send(JSON.parse(t) as BuildLine); } catch { send({ phase: "log", message: t.slice(0, 200) }); }
      }
    };
    p.stdout.on("data", onData);
    p.stderr.on("data", onData);
    p.on("error", (err) => { send({ phase: "error", error: err.message }); resolve(); });
    p.on("close", () => {
      if (buf.trim()) { try { send(JSON.parse(buf.trim()) as BuildLine); } catch { /* ignore */ } }
      // The script's "done" line is a claim; the file on disk is the truth. Confirm the
      // archive and its version sidecar actually landed before reporting success, so the
      // dashboard's success state is driven by disk, not by an optimistic log line.
      void (async () => {
        const ok = await fs.stat(dest).then((s) => s.size > 0).catch(() => false);
        const ver = await fs.readFile(`${dest}.ver`, "utf8").then((v) => v.trim()).catch(() => "");
        if (!ok || ver !== version) {
          send({ phase: "error", error: `archive not found on disk after build: ${dest}` });
        }
        resolve();
      })();
    });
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

  const body = (await req.json().catch(() => null)) as { provinces?: unknown } | null;
  const ids = Array.isArray(body?.provinces) ? (body!.provinces as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const chosen = IRAN_PROVINCES.filter((p) => ids.includes(p.id));
  if (chosen.length === 0) return NextResponse.json({ ok: false, error: "هیچ استانی انتخاب نشده" }, { status: 400 });

  const settings = await mapSettings();
  // Per-province extraction always cuts from the OFFLINE (clustered) source — Protomaps —
  // regardless of which online source the owner selected, so the retained fallback stays fresh.
  const provider = PROVIDERS[OFFLINE_PROVIDER_ID];
  running = true;

  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let closed = false;
      const send = (line: BuildLine) => {
        if (closed) return;
        try { controller.enqueue(encoder.encode(JSON.stringify(line) + "\n")); } catch { closed = true; }
      };
      const close = () => { if (closed) return; closed = true; try { controller.close(); } catch { /* already */ } };

      try {
        send({ phase: "resolve", percent: 0, message: "یافتن آخرین نسخه" });
        const latest = await provider.latest();
        if (!latest) { send({ phase: "error", error: `آخرین نسخه از ${provider.label} پیدا نشد` }); close(); return; }
        send({ phase: "resolve", percent: 5, version: latest.version, message: `نسخهٔ ${latest.version}` });

        for (const province of chosen) {
          const existing = await provinceVersion(province.id);
          if (existing === latest.version) {
            send({ phase: "done", percent: 100, upToDate: true, version: latest.version, path: provinceArchivePath(province.id), message: `استان ${province.fa} به‌روز است` });
            continue;
          }
          await buildProvince(province, latest.url, latest.version, settings.maxzoom, send);
        }
      } catch (err) {
        send({ phase: "error", error: (err as Error).message });
      } finally {
        running = false;
        close();
      }
    },
    cancel() {
      running = false;
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}