"use client";

import { pulsePin } from "@/components/map/pulsePin";

import { useEffect, useMemo, useState } from "react";
import { Layer, Popup, Source, useMap } from "@vis.gl/react-maplibre";
import type { GeoJSONSource, MapLayerMouseEvent } from "maplibre-gl";
import { shapeForColor, type MapCustomer } from "@/lib/types";
import { recencyBucket, type LatLng, type RecencyBucket } from "@/lib/geo";
import { tehranTodayIso } from "@/lib/jalali";
import type { MapInk } from "./mapInk";
import { MARKER_SHAPES, markerImage } from "./markerImages";
import { Icon } from "@/components/meridian/Icon";
import { pinActions } from "@/lib/pinFan";
import { usePinHold } from "./usePinHold";
import type { NavAppId } from "@/lib/navApps";

type HaloCustomer = { lat: number; lng: number; last_purchase_date?: string | null };

/** One closed ring of 24 points, ~180 m wide at Tehran's latitude — the halo
 *  geometry under a pin (circle layers have no dasharray in MapLibre). */
function haloRing(p: LatLng): GeoJSON.Polygon {
  const coords: GeoJSON.Position[] = [];
  const r = 0.0016;
  for (let i = 0; i <= 24; i++) {
    const a = (i / 24) * Math.PI * 2;
    coords.push([p.lng + r * Math.cos(a), p.lat + r * Math.sin(a)]);
  }
  return { type: "Polygon", coordinates: [coords] };
}

/** The recency-halo feature collection: one ring per customer, tagged with
 *  its recency bucket so the layer paint can differ per bucket. */
function haloFeatures(customers: readonly HaloCustomer[]): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  const now = `${tehranTodayIso()}T12:00:00Z`;
  return {
    type: "FeatureCollection",
    features: customers.map((c) => {
      const bucket: RecencyBucket = recencyBucket(c.last_purchase_date ?? null, now);
      return { type: "Feature", properties: { bucket }, geometry: haloRing(c) };
    }),
  };
}

/** The pin feature collection: one point per customer, coloured and (when
 *  shaped markers are on) shaped by the same colour the legend explains. */
function pinFeatures(
  customers: readonly (HaloCustomer & { id: number; business_name: string })[],
  colorOf: (c: MapCustomer) => string,
  shaped: boolean,
): GeoJSON.FeatureCollection<GeoJSON.Point> {
  return {
    type: "FeatureCollection",
    features: customers.map((c) => {
      const color = colorOf(c as MapCustomer);
      return {
        type: "Feature",
        id: c.id,
        properties: { id: c.id, color, shape: shaped ? shapeForColor(color) : "diamond", name: c.business_name },
        geometry: { type: "Point", coordinates: [c.lng, c.lat] },
      };
    }),
  };
}

/** Registers the SDF marker-shape images on the map style, and again after
 *  every basemap switch (images belong to the style, so a switch loses them). */
function useMarkerImages(map: ReturnType<typeof useMap>["current"]) {
  useEffect(() => {
    if (!map) return;
    const add = () => {
      for (const shape of MARKER_SHAPES) {
        const id = `marker-${shape}`;
        if (!map.hasImage(id)) map.addImage(id, markerImage(shape), { sdf: true, pixelRatio: 2 });
      }
    };
    add();
    map.on("styledata", add);
    return () => {
      map.off("styledata", add);
    };
  }, [map]);
}

export const CUSTOMER_LAYER = "customers";
export const CLUSTER_LAYER = "customer-clusters";

/** Every customer pin on the coverage map, drawn by MapLibre on the GPU and clustered.
 *
 *  Clustering stays on until street level, which is what makes coincident customers
 *  reachable at all: nearly half the geocoded customers share their exact coordinates with
 *  another one, because they were geocoded to an area rather than to a door. A bubble that
 *  no zoom can split opens a list of its members instead, the only way to reach them. */
export default function CustomerLayer({
  customers,
  colorOf,
  shaped,
  ink,
  onOpen,
  canOrder,
  navAppId,
}: {
  customers: (MapCustomer & { lat: number; lng: number })[];
  colorOf: (c: MapCustomer) => string;
  /** Shape by status as well as colour, for readers who cannot rely on colour. */
  shaped: boolean;
  ink: MapInk;
  onOpen: (c: MapCustomer) => void;
  /** Whether this person may start an order (the fan only offers what works). */
  canOrder: boolean;
  navAppId: NavAppId;
}) {
  const { current: map } = useMap();
  const [stack, setStack] = useState<{ lat: number; lng: number; members: (MapCustomer & { lat: number; lng: number })[] } | null>(null);

  useMarkerImages(map);

  const [fan, setFan] = useState<(MapCustomer & { lat: number; lng: number }) | null>(null);

  const byId = useMemo(() => new Map(customers.map((c) => [c.id, c])), [customers]);
  const justHeld = usePinHold(map, byId, setFan);
  // Recency halo: a small ring under each pin. Dash/width differ per bucket
  // so freshness never rides on colour alone. Purchase recency comes from
  // the already-loaded customer rows.
  const haloData = useMemo(() => haloFeatures(customers), [customers]);
  const data = useMemo(() => pinFeatures(customers, colorOf, shaped), [customers, colorOf, shaped]);

  useEffect(() => {
    if (!map) return;
    const onClick = async (e: MapLayerMouseEvent) => {
      if (justHeld()) return;
      const f = e.features?.[0];
      if (!f) return;
      if (f.layer.id === CUSTOMER_LAYER) {
        const c = byId.get(Number(f.properties.id));
        if (c) {
          pulsePin(e.originalEvent);
          onOpen(c);
        }
        return;
      }
      const source = map.getSource("customers") as GeoJSONSource | undefined;
      if (!source) return;
      const clusterId = Number(f.properties.cluster_id);
      const [lng, lat] = (f.geometry as GeoJSON.Point).coordinates;
      const zoom = await source.getClusterExpansionZoom(clusterId);
      if (zoom <= map.getMaxZoom() && zoom <= 18) {
        map.easeTo({ center: [lng, lat], zoom });
        return;
      }
      const leaves = await source.getClusterLeaves(clusterId, 50, 0);
      setStack({ lat, lng, members: leaves.map((l) => byId.get(Number(l.properties?.id))).filter((c) => c !== undefined) });
    };
    map.on("click", CUSTOMER_LAYER, onClick);
    map.on("click", CLUSTER_LAYER, onClick);
    return () => {
      map.off("click", CUSTOMER_LAYER, onClick);
      map.off("click", CLUSTER_LAYER, onClick);
    };
  }, [map, byId, onOpen, justHeld]);

  return (
    <>
      {fan && <CustomerActions fan={fan} canOrder={canOrder} navAppId={navAppId} close={() => setFan(null)} />}
      <Source id="customer-halo" type="geojson" data={haloData}>
        <Layer
          id="customer-halo-dormant"
          type="line"
          filter={["==", ["get", "bucket"], "dormant"]}
          paint={{ "line-color": "#D97706", "line-width": 2, "line-dasharray": [2, 2] }}
        />
        <Layer
          id="customer-halo-never"
          type="line"
          filter={["==", ["get", "bucket"], "never"]}
          paint={{ "line-color": "#9CA3AF", "line-width": 1.5, "line-dasharray": [1, 2] }}
        />
        <Layer
          id="customer-halo-aging"
          type="line"
          filter={["==", ["get", "bucket"], "aging"]}
          paint={{ "line-color": "#EAB308", "line-width": 2 }}
        />
      </Source>
      <Source id="customers" type="geojson" data={data} cluster clusterRadius={50} clusterMaxZoom={17}>
        <Layer
          id={CLUSTER_LAYER}
          type="circle"
          filter={["has", "point_count"]}
          paint={{
            "circle-color": ink.accent,
            "circle-radius": ["step", ["get", "point_count"], 15, 10, 18, 50, 22],
            "circle-stroke-width": 2,
            "circle-stroke-color": ink.bg,
          }}
        />
        <Layer
          id="customer-cluster-count"
          type="symbol"
          filter={["has", "point_count"]}
          // Peyda FaNum draws the count in Persian digits without any formatting here.
          layout={{ "text-field": ["get", "point_count_abbreviated"], "text-font": ["Peyda Medium"], "text-size": 12, "text-allow-overlap": true }}
          paint={{ "text-color": ink.accentInk }}
        />
        <Layer
          id={CUSTOMER_LAYER}
          type="symbol"
          filter={["!", ["has", "point_count"]]}
          layout={{ "icon-image": ["concat", "marker-", ["get", "shape"]], "icon-allow-overlap": true, "icon-ignore-placement": true }}
          paint={{ "icon-color": ["get", "color"], "icon-halo-color": ink.bg, "icon-halo-width": 2 }}
        />
      </Source>
      {stack && (
        <Popup longitude={stack.lng} latitude={stack.lat} offset={18} closeOnClick onClose={() => setStack(null)} maxWidth="260px">
          <ul dir="rtl" className="m-0 flex max-h-60 list-none flex-col overflow-y-auto p-0" aria-label="مشتری‌های این نقطه">
            {stack.members.map((c) => (
              <li key={c.id}>
                <button type="button" className="flex min-h-[44px] w-full items-center gap-2 text-right text-[length:var(--text-sm)] text-text"
                  onClick={() => { setStack(null); onOpen(c); }}>
                  {/* No icon: the coloured diamond is the customer's map pin, shown in miniature. */}
                  <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rotate-45 rounded-[2px]" style={{ background: colorOf(c) }} />
                  {c.business_name}
                </button>
              </li>
            ))}
          </ul>
        </Popup>
      )}
    </>
  );
}

function CustomerActions({ fan, canOrder, navAppId, close }: {
  fan: MapCustomer & { lat: number; lng: number };
  canOrder: boolean;
  navAppId: NavAppId;
  close: () => void;
}) {
  return (
    <Popup longitude={fan.lng} latitude={fan.lat} offset={18} closeOnClick onClose={close} maxWidth="260px">
      <div dir="rtl" className="flex flex-col gap-1" aria-label={`کارهای سریع ${fan.business_name}`}>
        <strong className="px-2 text-[length:var(--text-sm)] text-text">{fan.business_name}</strong>
        {pinActions(fan, { canOrder, navAppId }).map((a) => (
          <a key={a.id} href={a.href} className="touch flex min-h-[44px] items-center gap-2 rounded-[var(--radius-md)] px-2 text-[length:var(--text-sm)] text-text no-underline" onClick={close}>
            <Icon name={a.icon} size="sm" />
            {a.label}
          </a>
        ))}
      </div>
    </Popup>
  );
}
