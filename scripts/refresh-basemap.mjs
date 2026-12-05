#!/usr/bin/env node
// Builds one province's basemap archive: pmtiles extract from the provider's planet file into a
// temp file, validate it, then atomically replace the live archive and stamp its version.
// The last good file is kept on failure.
//
// Progress is emitted as NDJSON on stdout — one JSON object per line — so the caller
// (POST /api/admin/map/build) can stream phase + percent to the dashboard:
//   {"phase":"extract","percent":42,"message":"…"}
//   {"phase":"done","percent":100,"version":"20261125","path":"…"}
//
// Required env:
//   ROUTEFLOW_MAP_SOURCE     planet .pmtiles URL to extract from
//   ROUTEFLOW_MAP_TILES      destination archive path
//   ROUTEFLOW_MAP_BBOX       west,south,east,north
//   ROUTEFLOW_MAP_VERSION    version string to stamp beside the archive
// Optional:
//   ROUTEFLOW_MAP_MAXZOOM    (default 15)
//   ROUTEFLOW_PMTILES_BIN    (default "pmtiles")

import path from "node:path";
import fs from "node:fs/promises";
import { spawn } from "node:child_process";

const settings = {
  source: process.env.ROUTEFLOW_MAP_SOURCE ?? "",
  dest: process.env.ROUTEFLOW_MAP_TILES ?? "",
  bbox: process.env.ROUTEFLOW_MAP_BBOX ?? "",
  version: process.env.ROUTEFLOW_MAP_VERSION ?? "unknown",
  maxzoom: Number(process.env.ROUTEFLOW_MAP_MAXZOOM ?? 15),
};

/** Emit one NDJSON progress line. */
function emit(obj) {
  process.stdout.write(JSON.stringify(obj) + "\n");
}

/** Download `url` to `dest`, streaming byte-level progress as `download` NDJSON lines. Throws on
 *  a non-2xx status so the caller keeps the existing archive. */
async function download(url, dest) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`download failed: HTTP ${res.status}`);
  const total = Number(res.headers.get("content-length")) || 0;
  const out = await fs.open(dest, "w");
  let got = 0;
  try {
    for await (const chunk of res.body) {
      await out.write(chunk);
      got += chunk.length;
      emit({ phase: "download", percent: total ? Math.min(99, Math.round((got / total) * 100)) : 0, message: "در حال دانلود منبع" });
    }
  } finally {
    await out.close();
  }
}

/** Run a command, streaming its stderr through a parser that turns pmtiles' progress into
 *  percent lines. Resolves on exit 0, rejects with the full captured stderr otherwise. */
function run(bin, args, onProgress) {
  return new Promise((resolve, reject) => {
    const p = spawn(bin, args, { stdio: ["ignore", "ignore", "pipe"] });
    let tail = "";
    let all = "";
    p.stderr.on("data", (d) => {
      const s = d.toString();
      all += s;
      tail += s;
      const lines = tail.split("\n");
      tail = lines.pop() ?? "";
      for (const line of lines) if (onProgress) onProgress(line);
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (code === 0) resolve();
      else {
        const detail = (all.trim() || tail.trim() || "").split("\n").pop()?.slice(0, 300) ?? "";
        reject(new Error(`${bin} exited ${code}: ${detail}`));
      }
    });
  });
}

/** Pull a "NN%" out of a pmtiles progress line like "fetching chunks 42% |██…". */
function percentOf(line) {
  const m = line.match(/(\d{1,3})%/);
  return m ? Number(m[1]) : null;
}

async function main() {
  const { source, dest, bbox, version, maxzoom } = settings;
  if (!source || !dest || !bbox) {
    emit({ phase: "error", error: "missing ROUTEFLOW_MAP_SOURCE / ROUTEFLOW_MAP_TILES / ROUTEFLOW_MAP_BBOX" });
    process.exit(2);
  }
  const dir = path.dirname(dest);
  await fs.mkdir(dir, { recursive: true });
  const tmp = path.join(dir, `.basemap-${process.pid}-${Date.now()}.pmtiles`);
  const planet = path.join(dir, `.planet-${process.pid}-${Date.now()}.pmtiles`);
  const bin = process.env.ROUTEFLOW_PMTILES_BIN ?? "pmtiles";

  try {
    // Download the planet once (byte-level progress), then extract every province from the
    // local copy — pmtiles extract cannot stream a remote clustered source directly.
    emit({ phase: "download", percent: 0, message: "شروع دانلود منبع" });
    await download(source, planet);

    emit({ phase: "extract", percent: 0, message: "استخراج کاشی‌ها آغاز شد" });
    await run(bin, ["extract", planet, tmp, `--bbox=${bbox}`, `--maxzoom=${maxzoom}`], (line) => {
      const pct = percentOf(line);
      if (pct !== null) emit({ phase: "extract", percent: Math.min(80, Math.round(pct * 0.8)), message: "در حال استخراج کاشی‌ها" });
    });
    await fs.rm(planet, { force: true }).catch(() => {});

    emit({ phase: "validate", percent: 85, message: "اعتبارسنجی فایل" });
    await run(bin, ["show", tmp]);

    // fsync the temp file, then rename over the destination (atomic on the same filesystem).
    const fh = await fs.open(tmp, "r");
    try { await fh.sync(); } finally { await fh.close(); }
    await fs.rename(tmp, dest);
    await fs.writeFile(`${dest}.ver`, version);

    emit({ phase: "install", percent: 95, message: "نصب فایل" });
    emit({ phase: "done", percent: 100, version, path: dest, message: "نقشه ساخته شد؛ برای استفاده ری‌استارت لازم است" });
  } catch (err) {
    await Promise.all([
      fs.rm(tmp, { force: true }).catch(() => {}),
      fs.rm(planet, { force: true }).catch(() => {}),
    ]);
    emit({ phase: "error", error: `refresh failed, kept the existing archive: ${err.message}` });
    process.exit(1);
  }
}

main().catch((err) => {
  emit({ phase: "error", error: `${err.stack ?? err.message}` });
  process.exit(1);
});