/** The on-disk truth about which provinces have been downloaded, read from the per-province
 *  archives and their `.ver` sidecars. The map's filled/unfilled styling is driven by this,
 *  so it always matches what is actually on the server (not a stored claim). */

import path from "node:path";
import fs from "node:fs/promises";
import { DEFAULT_TILES_PATH, PROVINCES_DIR } from "@/lib/repo/mapSettings";
import { IRAN_PROVINCES } from "@/lib/iranProvinces";

/** The shipped basemap covers Tehran (owner's choice, 2026-10-28; docs/map-tiles.md), so the
 *  primary archive existing is proof Tehran is local even before any per-province build. */
const SHIPPED_PROVINCE = "tehran";
const SHIPPED_VERSION = "shipped";

export interface ProvinceState {
  id: string;
  /** The build version this province's archive holds, or null when not downloaded. */
  version: string | null;
  /** File size in bytes when downloaded, else null. */
  size: number | null;
}

export function provinceArchivePath(id: string): string {
  return path.join(PROVINCES_DIR, `${id}.pmtiles`);
}

export function provinceVersionPath(id: string): string {
  return path.join(PROVINCES_DIR, `${id}.pmtiles.ver`);
}

/** Reads one province's version sidecar, or null when the archive/version is absent. */
export async function provinceVersion(id: string): Promise<string | null> {
  return (await fs.readFile(provinceVersionPath(id), "utf8").catch(() => null))?.trim() || null;
}

/** The full state for every province, read from disk in one pass. */
export async function provinceStates(): Promise<ProvinceState[]> {
  // The primary archive's presence stands in for Tehran when no per-province file exists yet.
  const shippedStat = await fs.stat(DEFAULT_TILES_PATH).catch(() => null);
  return Promise.all(
    IRAN_PROVINCES.map(async (p) => {
      const version = await provinceVersion(p.id);
      const stat = version ? await fs.stat(provinceArchivePath(p.id)).catch(() => null) : null;
      if (stat) return { id: p.id, version, size: stat.size };
      // Fall back to the shipped basemap for the province it covers.
      if (p.id === SHIPPED_PROVINCE && shippedStat) {
        return { id: p.id, version: SHIPPED_VERSION, size: shippedStat.size };
      }
      return { id: p.id, version: null, size: null };
    })
  );
}

/** The set of province ids already downloaded (used to skip re-downloads). */
export async function downloadedProvinceIds(): Promise<Set<string>> {
  const states = await provinceStates();
  return new Set(states.filter((s) => s.version !== null).map((s) => s.id));
}