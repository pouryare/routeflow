"use client";

import { useEffect, useState } from "react";
import { Layer, Source } from "@vis.gl/react-maplibre";
import { tehranTodayIso } from "@/lib/jalali";

interface PlanPoint {
  lat: number | null;
  lng: number | null;
  sort_order: number;
  status: string;
}

/** Today's planned stops as one ordered polyline on the map — the shape of
 *  the day at a glance. Straight segments between stop coordinates in plan
 *  order; stops without coordinates are skipped, finished stops dimmed by
 *  omission (only planned stops draw). */
export default function RoutePreviewLayer({ beforeId }: { beforeId?: string }) {
  const [data, setData] = useState<GeoJSON.FeatureCollection<GeoJSON.LineString> | null>(null);

  useEffect(() => {
    let live = true;
    (async () => {
      try {
        const res = await fetch(`/api/visit-plans?date=${tehranTodayIso()}`);
        const body = await res.json().catch(() => null);
        if (!live || !Array.isArray(body?.plans)) return;
        const pts = (body.plans as PlanPoint[])
          .filter((p) => p.lat != null && p.lng != null && p.status === "planned")
          .sort((a, b) => a.sort_order - b.sort_order);
        if (pts.length < 2) {
          setData(null);
          return;
        }
        setData({
          type: "FeatureCollection",
          features: [
            {
              type: "Feature",
              properties: {},
              geometry: { type: "LineString", coordinates: pts.map((p) => [p.lng as number, p.lat as number]) },
            },
          ],
        });
      } catch {
        /* a failed preview never blanks the map */
      }
    })();
    return () => {
      live = false;
    };
  }, []);

  if (!data) return null;
  return (
    <Source id="route-preview" type="geojson" data={data}>
      <Layer
        id="route-preview-line"
        type="line"
        beforeId={beforeId}
        paint={{ "line-color": "#2563EB", "line-width": 3, "line-opacity": 0.8, "line-dasharray": [2, 1.5] }}
        layout={{ "line-cap": "round", "line-join": "round" }}
      />
    </Source>
  );
}
