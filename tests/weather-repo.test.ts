import { describe, it, expect, beforeEach, afterAll } from "vitest";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const testDbPath = path.join(
  os.tmpdir(),
  `rf-weather-repo-${Date.now()}-${Math.random().toString(36).slice(2)}.db`
);
process.env.ROUTEFLOW_DB_PATH = testDbPath;
process.env.SESSION_SECRET = "test-secret";
const { getDb } = await import("@/lib/db");
const { snapshotFor, upsertSnapshot, runWeatherAdjustment, capacityFactorsFor, upsertAirRow, airForDate, weatherForDate } = await import(
  "@/lib/repo/weather"
);

afterAll(() => {
  for (const s of ["", "-wal", "-shm"]) fs.rmSync(`${testDbPath}${s}`, { force: true });
});

beforeEach(async () => {
  const db = getDb();
  await db.exec("DELETE FROM weather_snapshots; DELETE FROM air_snapshots; DELETE FROM capacity_factors WHERE organization_id IS NOT NULL;");
  await db.prepare("INSERT INTO organizations (id,name,slug,created_at) VALUES (2,'B','b',?) ON CONFLICT DO NOTHING").run(
    new Date().toISOString()
  );
});

const CELL = { lat: 35.7, lng: 51.42, date: "2026-03-01" };

async function seedRain(precip = 9) {
  await upsertSnapshot({
    lat_r: 35.7,
    lng_r: 51.42,
    forecast_date: "2026-03-01",
    temp_min: 5,
    temp_max: 12,
    precip_prob: 90,
    precip_mm: precip,
    snow_mm: 0,
    wind_kmh: 15,
    gust_kmh: 25,
    visibility_m: 8000,
    weather_code: 63,
    raw_json: "{}",
  });
}

describe("weather repo", () => {
  it("upserts a snapshot -- one row, latest values", async () => {
    await seedRain(9);
    await seedRain(15);
    const rows = await getDb().prepare("SELECT precip_mm FROM weather_snapshots").all() as { precip_mm: number }[];
    expect(rows).toEqual([{ precip_mm: 15 }]);
    expect((await snapshotFor(35.703, 51.418, "2026-03-01"))?.precip_mm).toBe(15);
  });

  it("runWeatherAdjustment reads the snapshot and returns the heavy-rain factor", async () => {
    await seedRain();
    const adj = await runWeatherAdjustment(1, CELL);
    expect(adj.conditions).toContain("heavy_rain");
    expect(adj.factors[0].stop).toBe(0.8); // the shipped default
  });

  it("a tenant capacity_factors override wins over the default", async () => {
    await seedRain();
    await getDb()
      .prepare(
        "INSERT INTO capacity_factors (organization_id, condition_code, stop_factor, service_time_factor, speed_factor, max_duration_factor, note_fa, updated_at) VALUES (1,'heavy_rain',0.5,1.2,0.85,1,'شدید',?)"
      )
      .run(new Date().toISOString());
    const mine = (await capacityFactorsFor(1)).find((r) => r.condition_code === "heavy_rain");
    expect(mine?.stop_factor).toBe(0.5);
    // org 2 still sees the default
    expect((await capacityFactorsFor(2)).find((r) => r.condition_code === "heavy_rain")?.stop_factor).toBe(0.8);
    expect((await runWeatherAdjustment(1, CELL)).factors[0].stop).toBe(0.5);
  });

  it("returns a neutral adjustment when there is no snapshot", async () => {
    const adj = await runWeatherAdjustment(1, CELL);
    expect(adj).toMatchObject({ conditions: [], factors: [], cold_chain_capped: false });
  });

  it("upserts air idempotently per cell+date and bands via dayAirBand", async () => {
    const row = { lat_r: 35.7, lng_r: 51.42, forecast_date: "2026-03-01", pm2_5: 30, pm10: 60, aqi: 85 };
    await upsertAirRow(row);
    await upsertAirRow({ ...row, pm2_5: 40 });
    const feed = await airForDate("2026-03-01");
    expect(feed.model).toBe("cams-estimate");
    expect(feed.rows).toHaveLength(1);
    expect(feed.rows[0].pm2_5).toBe(40);
    expect(feed.rows[0].band).toBe("very_poor"); // european_aqi 85 > 80
    expect(feed.fetchedAt).not.toBeNull();
  });

  it("weatherForDate classifies conditions; a calm day is present with []", async () => {
    await seedRain();
    await upsertSnapshot({
      lat_r: 35.71, lng_r: 51.43, forecast_date: "2026-03-01",
      temp_min: 5, temp_max: 14, precip_prob: 5, precip_mm: 0, snow_mm: 0,
      wind_kmh: 8, gust_kmh: 12, visibility_m: 20000, weather_code: 0, raw_json: "{}",
    });
    const feed = await weatherForDate("2026-03-01");
    expect(feed.rows).toHaveLength(2);
    const rain = feed.rows.find((r) => r.lat_r === 35.7);
    const calm = feed.rows.find((r) => r.lat_r === 35.71);
    expect(rain?.conditions).toContain("heavy_rain");
    expect(calm?.conditions).toEqual([]);
    expect(feed.fetchedAt).not.toBeNull();
  });

  it("empty dates return empty rows and null fetchedAt, never an error", async () => {
    expect(await weatherForDate("2027-01-01")).toEqual({ rows: [], fetchedAt: null });
    const air = await airForDate("2027-01-01");
    expect(air.rows).toEqual([]);
    expect(air.fetchedAt).toBeNull();
  });
});
