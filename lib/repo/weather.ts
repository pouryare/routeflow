import { round2 } from "@/lib/math";
import { getDb } from "@/lib/db";
import { groupFilter, type Session } from "@/lib/session";
import type { LatLng } from "@/lib/geo";
import { fetchOpenMeteo, type WeatherSnapshotInput } from "@/lib/weather/openMeteo";
import {
  weatherAdjustment,
  neutralAdjustment,
  type FactorRow,
  type WeatherAdjustment,
} from "@/lib/weather/capacityAdjust";
import { conditionsFor, type ConditionCode, type WeatherReading } from "@/lib/weather/conditions";
import type { ForecastRow } from "@/lib/weather/calendarForecast";
import { dayAirBand, parseAirQuality, type AirBand, type AirDay } from "@/lib/weather/openMeteoAir";
import { resolvedCapacityFactorsFor } from "@/lib/repo/capacityLearning";
import { round } from "@/lib/database/dialect";

export interface SnapshotRow extends WeatherSnapshotInput {
  id: number;
  fetched_at: string;
}


/** The tenant's own capacity_factors unioned with the NULL-org defaults -- the tenant's
 *  row wins per condition_code. */
export async function capacityFactorsFor(organizationId: number): Promise<FactorRow[]> {
  const rows = await getDb()
    .prepare(
      `SELECT condition_code, stop_factor, service_time_factor, speed_factor, max_duration_factor, note_fa,
              (organization_id IS NOT NULL) AS is_tenant
         FROM capacity_factors
        WHERE active = 1 AND (organization_id = ? OR organization_id IS NULL)`
    )
    .all(organizationId) as unknown as (FactorRow & { is_tenant: number })[];

  const byCode = new Map<string, FactorRow>();
  for (const r of rows) {
    const existing = byCode.get(r.condition_code);
    if (!existing || r.is_tenant) byCode.set(r.condition_code, r);
  }
  return [...byCode.values()];
}

export async function snapshotFor(lat: number, lng: number, date: string): Promise<SnapshotRow | undefined> {
  return await getDb()
    .prepare(
      "SELECT * FROM weather_snapshots WHERE lat_r = ? AND lng_r = ? AND forecast_date = ?"
    )
    .get(round2(lat), round2(lng), date) as SnapshotRow | undefined;
}

/** Every snapshot inside an inclusive ISO date range, for one calendar month.
 *
 *  Deliberately NOT filtered by coordinates. The grid shows the weather where the work is,
 *  and a month view that came back empty whenever the tenant's office sat more than a few
 *  kilometres from a stored grid point would be worse than showing one city's forecast — a
 *  driver reads "clear" the same way whoever measured it. Ranged dates are inclusive on
 *  both ends so the caller cannot silently drop the last day of Esfand.
 *
 *  Raw SQL lives here rather than in the schedule page, which is grandfathered on the
 *  allowlist; new SQL does not join it (tests/repo-boundary.test.ts). */
export async function snapshotsInRange(fromIso: string, toIso: string): Promise<ForecastRow[]> {
  return await getDb()
    .prepare(
      `SELECT forecast_date, temp_min, temp_max, precip_prob, precip_mm, snow_mm,
              wind_kmh, gust_kmh, visibility_m, weather_code
         FROM weather_snapshots
        WHERE forecast_date >= ? AND forecast_date <= ?
        ORDER BY forecast_date`,
    )
    .all(fromIso, toIso) as unknown as ForecastRow[];
}

export async function upsertSnapshot(row: WeatherSnapshotInput): Promise<void> {
  await getDb()
    .prepare(
      `INSERT INTO weather_snapshots
         (lat_r, lng_r, forecast_date, temp_min, temp_max, precip_prob, precip_mm, snow_mm,
          wind_kmh, gust_kmh, visibility_m, weather_code, fetched_at, raw_json)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (lat_r, lng_r, forecast_date) DO UPDATE SET
         temp_min = excluded.temp_min, temp_max = excluded.temp_max,
         precip_prob = excluded.precip_prob, precip_mm = excluded.precip_mm,
         snow_mm = excluded.snow_mm, wind_kmh = excluded.wind_kmh, gust_kmh = excluded.gust_kmh,
         visibility_m = excluded.visibility_m, weather_code = excluded.weather_code,
         fetched_at = excluded.fetched_at, raw_json = excluded.raw_json`
    )
    .run(
      row.lat_r,
      row.lng_r,
      row.forecast_date,
      row.temp_min,
      row.temp_max,
      row.precip_prob,
      row.precip_mm,
      row.snow_mm,
      row.wind_kmh,
      row.gust_kmh,
      row.visibility_m,
      row.weather_code,
      new Date().toISOString(),
      row.raw_json
    );
}

/** Set (or clear) a tenant's override for one condition. Upsert on
 *  (organization_id, condition_code). */
export async function upsertCapacityFactor(
  organizationId: number,
  input: {
    condition_code: string;
    stop_factor: number;
    service_time_factor: number;
    speed_factor: number;
    max_duration_factor: number;
    note_fa?: string | null;
    active?: boolean;
  }
): Promise<void> {
  await getDb()
    .prepare(
      `INSERT INTO capacity_factors
         (organization_id, condition_code, stop_factor, service_time_factor, speed_factor,
          max_duration_factor, note_fa, active, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (organization_id, condition_code) DO UPDATE SET
         stop_factor = excluded.stop_factor, service_time_factor = excluded.service_time_factor,
         speed_factor = excluded.speed_factor, max_duration_factor = excluded.max_duration_factor,
         note_fa = excluded.note_fa, active = excluded.active, updated_at = excluded.updated_at`
    )
    .run(
      organizationId,
      input.condition_code,
      input.stop_factor,
      input.service_time_factor,
      input.speed_factor,
      input.max_duration_factor,
      input.note_fa ?? null,
      input.active === false ? 0 : 1,
      new Date().toISOString()
    );
}

/** The distinct ~1 km customer cells this session can see. */
export async function customerCellsFor(session: Session, limit = 60): Promise<LatLng[]> {
  const gf = await groupFilter(session);
  return await getDb()
    .prepare(
      `SELECT DISTINCT ${round("lat", 2)} AS lat, ${round("lng", 2)} AS lng
         FROM customers WHERE lat IS NOT NULL AND lng IS NOT NULL${gf.sql} LIMIT ${limit}`
    )
    .all(...gf.params) as unknown as LatLng[];
}

/** Refresh the org's customer cells over the next few days. No-op offline.
 *  Air quality rides along best-effort (same cells/days); its failure never
 *  fails the weather write routing depends on. */
export async function refreshOrgForecast(session: Session, dates?: string[]): Promise<{ written: number; cells: number }> {
  const cells = await customerCellsFor(session);
  const days =
    dates && dates.length > 0
      ? dates.map((d) => d.slice(0, 10))
      : [0, 1, 2].map((i) => new Date(Date.now() + i * 86_400_000).toISOString().slice(0, 10));
  const written = await refreshForecast(cells, days);
  await refreshAirForCells(cells, days).catch(() => 0);
  return { written, cells: cells.length };
}

/** Pull the forecast for a set of cells over a date range and store it. Glue path; a
 *  `null` response leaves whatever is already stored in place. Returns how many rows
 *  were written. */
export async function refreshForecast(points: LatLng[], dates: string[]): Promise<number> {
  const rows = await fetchOpenMeteo(points, dates).catch(() => null);
  if (!rows) return 0;
  for (const r of rows) await upsertSnapshot(r);
  return rows.length;
}

/** Air quality for one point and date range, from Open-Meteo's sibling endpoint.
 *
 *  Deliberately returns `null` on EVERY failure — network, HTTP status, unparseable body —
 *  and never throws. A missing air-quality reading must not fail a weather snapshot, because
 *  routing already depends on the latter: this is a nice-to-have label on a calendar cell,
 *  and losing it costs a missing badge, not a wrong route.
 *
 *  The data is CAMS reanalysis — a model, not a sensor. Whatever consumes it must say so.
 *  See lib/weather/openMeteoAir.ts. */
export async function fetchAirQuality(
  point: LatLng,
  fromIso: string,
  toIso: string,
): Promise<Record<string, AirDay> | null> {
  const url =
    "https://air-quality-api.open-meteo.com/v1/air-quality" +
    `?latitude=${point.lat}&longitude=${point.lng}` +
    "&hourly=pm2_5,pm10,european_aqi" +
    "&timezone=Asia%2FTehran" +
    `&start_date=${fromIso}&end_date=${toIso}`;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return null;
    return parseAirQuality(await res.json());
  } catch {
    return null;
  }
}

/** The capacity adjustment for a cell + date from the stored snapshot. Neutral when
 *  there is no snapshot. */
export async function runWeatherAdjustment(
  organizationId: number,
  opts: { lat: number; lng: number; date: string; vehicle_has_refrigeration?: boolean }
): Promise<WeatherAdjustment> {
  const snap = await snapshotFor(opts.lat, opts.lng, opts.date);
  if (!snap) return neutralAdjustment();
  const reading: WeatherReading = {
    temp_min: snap.temp_min,
    temp_max: snap.temp_max,
    precip_prob: snap.precip_prob,
    precip_mm: snap.precip_mm,
    snow_mm: snap.snow_mm,
    wind_kmh: snap.wind_kmh,
    gust_kmh: snap.gust_kmh,
    visibility_m: snap.visibility_m,
    weather_code: snap.weather_code,
  };
  // Phase 10: the resolved set folds in factors the tenant's own routes have learned
  // (once >= MIN_LEARN_N observations); with no learning yet it is identical to
  // capacityFactorsFor, so every Phase 6 reading is unchanged.
  return weatherAdjustment(reading, await resolvedCapacityFactorsFor(organizationId), {
    vehicle_has_refrigeration: opts.vehicle_has_refrigeration,
  });
}

/** One stored air-quality cell. `band` is computed at write time by
 *  dayAirBand (lib/weather/openMeteoAir.ts) so every reader bands alike.
 *  CAMS is a model, not a sensor — consumers must label it an estimate. */
export interface AirRow {
  lat_r: number;
  lng_r: number;
  forecast_date: string;
  pm2_5: number | null;
  pm10: number | null;
  aqi: number | null;
  band: AirBand;
}

export async function upsertAirRow(row: {
  lat_r: number;
  lng_r: number;
  forecast_date: string;
  pm2_5: number | null;
  pm10: number | null;
  aqi: number | null;
}): Promise<void> {
  const band = dayAirBand({ pm2_5: row.pm2_5, pm10: row.pm10, peak_pm2_5: null, aqi: row.aqi });
  await getDb()
    .prepare(
      `INSERT INTO air_snapshots (lat_r, lng_r, forecast_date, pm2_5, pm10, aqi, band, fetched_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT (lat_r, lng_r, forecast_date) DO UPDATE SET
         pm2_5 = excluded.pm2_5, pm10 = excluded.pm10, aqi = excluded.aqi,
         band = excluded.band, fetched_at = excluded.fetched_at`,
    )
    .run(row.lat_r, row.lng_r, row.forecast_date, row.pm2_5, row.pm10, row.aqi, band, new Date().toISOString());
}

/** Stored weather for one date, classified per cell. Unknown cells are
 *  simply absent — never fabricated. `fetchedAt` is the oldest write among
 *  the rows so the UI can mark the whole feed stale honestly. */
export async function weatherForDate(
  dateIso: string,
): Promise<{ rows: Array<SnapshotRow & { conditions: ConditionCode[] }>; fetchedAt: string | null }> {
  const rows = (await getDb()
    .prepare("SELECT * FROM weather_snapshots WHERE forecast_date = ? ORDER BY lat_r, lng_r")
    .all(dateIso)) as unknown as SnapshotRow[];
  return {
    rows: rows.map((r) => ({ ...r, conditions: conditionsFor(r) })),
    fetchedAt: rows.length ? rows.reduce((min, r) => (r.fetched_at < min ? r.fetched_at : min), rows[0].fetched_at) : null,
  };
}

/** Stored air quality for one date. Always carries model: "cams-estimate" so
 *  no caller can present these numbers as official readings by accident. */
export async function airForDate(
  dateIso: string,
): Promise<{ rows: AirRow[]; fetchedAt: string | null; model: "cams-estimate" }> {
  const rows = (await getDb()
    .prepare("SELECT lat_r, lng_r, forecast_date, pm2_5, pm10, aqi, band, fetched_at FROM air_snapshots WHERE forecast_date = ? ORDER BY lat_r, lng_r")
    .all(dateIso)) as unknown as Array<AirRow & { fetched_at: string }>;
  return {
    rows: rows.map((r) => ({
      lat_r: r.lat_r,
      lng_r: r.lng_r,
      forecast_date: r.forecast_date,
      pm2_5: r.pm2_5,
      pm10: r.pm10,
      aqi: r.aqi,
      band: r.band,
    })),
    fetchedAt: rows.length ? rows.reduce((min, r) => (r.fetched_at < min ? r.fetched_at : min), rows[0].fetched_at) : null,
    model: "cams-estimate",
  };
}

/** Best-effort air refresh for the given cells/dates, folded into the org
 *  forecast sweep. Per the fetchAirQuality contract, an air failure is
 *  silent and never fails the weather refresh that routing depends on. */
export async function refreshAirForCells(points: LatLng[], dates: string[]): Promise<number> {
  let written = 0;
  for (const p of points) {
    const from = dates.reduce((m, d) => (d < m ? d : m), dates[0] ?? "");
    const to = dates.reduce((m, d) => (d > m ? d : m), dates[0] ?? "");
    if (!from) continue;
    const days = await fetchAirQuality(p, from, to).catch(() => null);
    if (!days) continue;
    for (const d of dates) {
      const day = days[d.slice(0, 10)];
      if (!day) continue;
      await upsertAirRow({ lat_r: round2(p.lat), lng_r: round2(p.lng), forecast_date: d.slice(0, 10), pm2_5: day.pm2_5, pm10: day.pm10, aqi: day.aqi });
      written++;
    }
  }
  return written;
}
