-- Up Migration
-- rf: expand-only
-- squawk-ignore-file ban-drop-table

SET lock_timeout = '5s';
SET statement_timeout = '60s';

-- Air quality per ~1 km cell, CAMS model output via Open-Meteo (see
-- lib/weather/openMeteoAir.ts). Global like weather_snapshots: a forecast
-- for a lat/lng is not tenant data, so there is deliberately no
-- organization_id here. band is stored at write time by dayAirBand so
-- every reader bands identically.

CREATE TABLE air_snapshots (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  lat_r double precision NOT NULL,
  lng_r double precision NOT NULL,
  forecast_date text NOT NULL,
  pm2_5 double precision,
  pm10 double precision,
  aqi double precision,
  band text NOT NULL CHECK (band IN ('good', 'moderate', 'poor', 'very_poor')),
  fetched_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (lat_r, lng_r, forecast_date)
);

GRANT SELECT, INSERT, UPDATE, DELETE ON air_snapshots TO routeflow_app;

-- Down Migration
DROP TABLE IF EXISTS air_snapshots;
