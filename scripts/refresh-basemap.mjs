#!/usr/bin/env node
// Builds one province's basemap archive: pmtiles extract from the provider's planet into a
// temp file, validate it, then atomically replace the live archive and stamp its version.
// The last good file is kept on failure.
//
// The planet is read REMOTELY (pmtiles extract takes a URL): only the chunks the province
// bbox needs are fetched, so a province is a few tens of MB instead of the planet's ~130 GB.
// This is what makes a build fit on a small server -- downloading the whole planet first
// would need ~130 GB free and fail with ENOSPC. pmtiles does the ranged, multi-threaded,
// resumable HTTP itself (aria2 is not needed here; it is used for whole-file downloads).
//
// Progress is emitted as NDJSON on stdout — one JSON object per line — so the caller
// (POST /api/admin/map/build) can stream phase + percent to the dashboard:
//   {"phase":"extract","percent":42,"message":"…"}
//   {"phase":"done","percent":100,"version":"20261125","path":"…"}
//
// Required env:
//   ROUTEFLOW_MAP_SOURCE     planet .pmtiles URL to extract from (local path or remote URL)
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

/** Free bytes on the filesystem holding `dir`, or Infinity when it cannot be read. */
async function freeBytes(dir) {
  try {
    const st = await fs.statfs(dir);
    return st.bavail * st.bsize;
  } catch {
    return Infinity;
  }
}

function human(bytes) {
  if (bytes === Infinity) return "unknown";
  const gb = bytes / 1024 ** 3;
  return gb >= 1 ? `${gb.toFixed(1)} GB` : `${(bytes / 1024 ** 2).toFixed(0)} MB`;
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
  const bin = process.env.ROUTEFLOW_PMTILES_BIN ?? "pmtiles";

  try {
    // A province archive is tens of MB; require a small floor so an almost-full disk fails
    // with a clear message instead of ENOSPC mid-write. (The old code needed ~130 GB here
    // because it downloaded the whole planet first -- that is gone.)
    const free = await freeBytes(dir);
    const need = 512 * 1024 * 1024; // 512 MB floor
    if (free < need) {
      emit({ phase: "error", error: `not enough free disk in ${dir}: have ${human(free)}, need at least ${human(need)}. Free space and try again.` });
      process.exit(1);
    }

    // pmtiles extract reads the planet directly (local path or remote URL), fetching only the
    // bbox's chunks over ranged, multi-threaded, resumable HTTP. No full-planet download.
    emit({ phase: "extract", percent: 0, message: "استخراج کاشی‌ها آغاز شد" });
    await run(bin, ["extract", source, tmp, `--bbox=${bbox}`, `--maxzoom=${maxzoom}`], (line) => {
      const pct = percentOf(line);
      if (pct !== null) emit({ phase: "extract", percent: Math.min(80, Math.round(pct * 0.8)), message: "در حال استخراج کاشی‌ها" });
    });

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
    await fs.rm(tmp, { force: true }).catch(() => {});
    emit({ phase: "error", error: `refresh failed, kept the existing archive: ${err.message}` });
    process.exit(1);
  }
}

main().catch((err) => {
  emit({ phase: "error", error: `${err.stack ?? err.message}` });
  process.exit(1);
});