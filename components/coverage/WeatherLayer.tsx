"use client";

import { useEffect, useMemo, useState } from "react";
import { Layer, Source } from "@vis.gl/react-maplibre";
import { hexPolygon, latLngToCellSafe } from "@/lib/h3";
import { worstCondition, CONDITION_LABEL } from "@/lib/weather/calendarForecast";
import type { ConditionCode } from "@/lib/weather/conditions";

export interface WeatherFeedRow {
  lat_r: number;
  lng_r: number;
  conditions: ConditionCode[];
}

export interface AirFeedRow {
  lat_r: number;
  lng_r: number;
  band: string;
}

/** Worst-condition tint per code. Colour is never the only signal: the chip
 *  and legend name the condition in words next to the colour. */
export const WEATHER_TINT: Record<ConditionCode, string> = {
  heavy_rain: "#3B82F6",
  dust_storm: "#D97706",
  fog: "#6B7280",
  extreme_heat: "#DC2626",
  snow_ice: "#7DD3FC",
  high_wind: "#0F766E",
};

export const AIR_TINT: Record<string, string> = {
  good: "#22C55E",
  moderate: "#EAB308",
  poor: "#F97316",
  very_poor: "#EF4444",
};

function cellKey(lat: number, lng: number, res: number): string | null {
  return latLngToCellSafe(lat, lng, res);
}

/** Tints the map's cells by stored forecast/air data. Cells with no stored
 *  row stay un-tinted — unknown is never painted as clear. */
export default function WeatherLayer({
  dateIso,
  res,
  beforeId,
}: {
  dateIso: string;
  res: number;
  beforeId?: string;
}) {
  const [weatherRows, setWeatherRows] = useState<WeatherFeedRow[]>([]);
  const [airRows, setAirRows] = useState<AirFeedRow[]>([]);

  useEffect(() => {
    let live = true;
    (async () => {
      const [w, a] = await Promise.all([
        fetch(`/api/map/weather?date=${dateIso}`).then((r) => r.json()).catch(() => null),
        fetch(`/api/map/air?date=${dateIso}`).then((r) => r.json()).catch(() => null),
      ]);
      if (!live) return;
      setWeatherRows(Array.isArray(w?.rows) ? w.rows : []);
      setAirRows(Array.isArray(a?.rows) ? a.rows : []);
    })();
    return () => {
      live = false;
    };
  }, [dateIso]);

  const weatherData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon>>(() => {
    const byCell = new Map<string, string>();
    for (const r of weatherRows) {
      const worst = worstCondition(r.conditions);
      if (!worst) continue;
      const key = cellKey(r.lat_r, r.lng_r, res);
      if (key) byCell.set(key, WEATHER_TINT[worst]);
    }
    return {
      type: "FeatureCollection",
      features: [...byCell.entries()].map(([h3, fill]) => ({
        type: "Feature",
        properties: { h3, fill },
        geometry: hexPolygon(h3),
      })),
    };
  }, [weatherRows, res]);

  const airData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon>>(() => {
    const byCell = new Map<string, string>();
    for (const r of airRows) {
      const fill = AIR_TINT[r.band];
      if (!fill) continue;
      const key = cellKey(r.lat_r, r.lng_r, res);
      if (key) byCell.set(key, fill);
    }
    return {
      type: "FeatureCollection",
      features: [...byCell.entries()].map(([h3, fill]) => ({
        type: "Feature",
        properties: { h3, fill },
        geometry: hexPolygon(h3),
      })),
    };
  }, [airRows, res]);

  return (
    <>
      {weatherData.features.length > 0 && (
        <Source id="map-weather" type="geojson" data={weatherData}>
          <Layer
            id="map-weather-fill"
            type="fill"
            beforeId={beforeId}
            paint={{ "fill-color": ["get", "fill"], "fill-opacity": 0.18 }}
          />
        </Source>
      )}
      {airData.features.length > 0 && (
        <Source id="map-air" type="geojson" data={airData}>
          <Layer
            id="map-air-fill"
            type="fill"
            beforeId={beforeId}
            paint={{ "fill-color": ["get", "fill"], "fill-opacity": 0.12 }}
          />
        </Source>
      )}
    </>
  );
}

export { CONDITION_LABEL };
