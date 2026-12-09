"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Layer, Popup, Source, useMap } from "@vis.gl/react-maplibre";
import type { Map as MapLibreMap } from "maplibre-gl";
import { hexCenter, hexPolygon, hexSteps, latLngToCellSafe, type HexCell } from "@/lib/h3";
import { hexCellsForBounds } from "@/lib/hexGrid";
import {
  createHexGestureMachine,
  HEX_HOLD_MS,
  type HexGestureAction,
  type HexGestureEvent,
} from "@/lib/hexGestures";
import type { HexMetric } from "@/lib/repo/hexMap";
import { CUSTOMER_LAYER } from "./CustomerLayer";
import { faNum, faToman } from "@/lib/format";

/** One hue, light to dark (a quantity, so a sequential ramp, never a rainbow); the same teal family as the heat map. */
export const HEX_RAMP = ["#CFEFF0", "#8FD3D6", "#4DB5BA", "#1B8A8F", "#0F5558"];
const FILL_LAYER = "hex-fill";
const GRID_LAYER = "hex-grid-line";
const GRID_FILL_LAYER = "hex-grid-fill";
const SELECTED_LAYER = "hex-selected-line";
const SELECTED_FILL_LAYER = "hex-selected-fill";
const PREVIEW_FILL_LAYER = "hex-preview-fill";
const AREA_FILL_LAYER = "hex-area-fill";
const AREA_LAYER = "hex-area-line";

function hexValueText(metric: HexMetric, c: HexCell): string {
  return metric === "revenue" ? `${faToman(c.value)} · ${faNum(c.count)} مشتری` : `${faNum(c.count)} ${metric === "leads" ? "سرنخ" : "مشتری"}`;
}

type Bounds = { west: number; south: number; east: number; north: number };

interface LiveHex {
  res: number;
  cells: HexCell[];
  selectedCells: ReadonlySet<string>;
  onToggleCell: (h3: string) => void;
  onCommitStroke: (cells: string[], mode: "add" | "remove") => void;
  setPicked: (picked: { cell: HexCell; lng: number; lat: number } | null) => void;
  setPreview: (cells: ReadonlySet<string> | null) => void;
}

/** Cell polygons as a FeatureCollection; the fill map adds its ramp colour per feature. */
function hexFeatureCollection(
  ids: Iterable<string>,
  fillOf?: (h3: string, i: number) => string,
): GeoJSON.FeatureCollection<GeoJSON.Polygon> {
  let i = 0;
  return {
    type: "FeatureCollection",
    features: [...ids].map((h3) => ({
      type: "Feature",
      properties: fillOf ? { h3, fill: fillOf(h3, i++) } : { h3 },
      geometry: hexPolygon(h3),
    })),
  };
}

/** The cells intersecting the current viewport at the fixed map resolution.
 * Recomputed on moveend only, the same moment the worklist rebuilds. */
function useHexViewportCells(
  map: MapLibreMap | undefined,
  res: number,
  onTooZoomedOut?: (tooFar: boolean) => void,
): string[] {
  const [viewportCells, setViewportCells] = useState<string[]>([]);
  useEffect(() => {
    if (!map) return;
    const recompute = () => {
      const b = map.getBounds();
      const bounds: Bounds = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
      const list = hexCellsForBounds(bounds, res);
      setViewportCells(list ?? []);
      onTooZoomedOut?.(list === null);
    };
    recompute();
    map.on("moveend", recompute);
    return () => { map.off("moveend", recompute); };
  }, [map, res, onTooZoomedOut]);
  return viewportCells;
}

/** Unified gestures: a short tap toggles a cell, hold-and-slide (or Ctrl+drag)
 *  paints with a live preview, plain drag pans, hold-and-release shows stats.
 *  A press starting on a customer pin belongs to the pin fan, never here.
 *  shortcut: pin hit-test limited to rendered customers layer, upgrade if pins move layers */
function useHexGestures(
  mapRef: { getMap(): MapLibreMap | undefined } | undefined,
  live: RefObject<LiveHex>,
): void {
  useEffect(() => {
    const map = mapRef?.getMap();
    if (!map) return;
    const canvas = map.getCanvas();
    let machine = createHexGestureMachine(live.current.selectedCells);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let origin: { x: number; y: number } | null = null;
    let painting = false;

    const cellAt = (clientX: number, clientY: number): string | null => {
      const rect = canvas.getBoundingClientRect();
      const lngLat = map.unproject([clientX - rect.left, clientY - rect.top]);
      return latLngToCellSafe(lngLat.lat, lngLat.lng, live.current.res);
    };
    const onPinAt = (clientX: number, clientY: number): boolean => {
      try {
        const rect = canvas.getBoundingClientRect();
        const feats = map.queryRenderedFeatures([clientX - rect.left, clientY - rect.top], { layers: [CUSTOMER_LAYER] });
        return feats.length > 0;
      } catch {
        return false;
      }
    };
    const apply = (a: HexGestureAction) => {
      if (a.kind === "preview") {
        if (!painting) {
          painting = true;
          map.dragPan.disable();
        }
        live.current.setPreview(new Set(a.cells));
        return;
      }
      if (painting) {
        painting = false;
        map.dragPan.enable();
        live.current.setPreview(null);
      }
      if (a.kind === "toggle") live.current.onToggleCell(a.cell);
      else if (a.kind === "commit") live.current.onCommitStroke(a.cells, a.mode);
      else if (a.kind === "stats") {
        const cell = live.current.cells.find((c) => c.h3 === a.cell) ?? { h3: a.cell, count: 0, value: 0 };
        live.current.setPicked({ cell, ...hexCenter(a.cell) });
      }
    };
    const feed = (e: HexGestureEvent) => {
      if (e.type === "down") machine = createHexGestureMachine(live.current.selectedCells);
      apply(machine.handle(e));
    };
    const dist = (x: number, y: number) => (origin ? Math.hypot(x - origin.x, y - origin.y) : 0);

    const down = (ev: PointerEvent) => {
      if (ev.pointerType === "mouse" && ev.button !== 0) return;
      origin = { x: ev.clientX, y: ev.clientY };
      feed({
        type: "down",
        at: ev.timeStamp,
        cell: cellAt(ev.clientX, ev.clientY),
        ctrl: ev.ctrlKey,
        onPin: onPinAt(ev.clientX, ev.clientY),
      });
      timer = setTimeout(() => feed({ type: "tick", at: performance.now() }), HEX_HOLD_MS);
    };
    const move = (ev: PointerEvent) => {
      if (!origin) return;
      feed({ type: "move", at: ev.timeStamp, cell: cellAt(ev.clientX, ev.clientY), distPx: dist(ev.clientX, ev.clientY) });
    };
    const finish = (ev: PointerEvent) => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      if (origin) feed({ type: "up", at: ev.timeStamp, cell: cellAt(ev.clientX, ev.clientY), distPx: dist(ev.clientX, ev.clientY) });
      origin = null;
    };
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = undefined;
      feed({ type: "cancel" });
      origin = null;
    };

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", finish);
    canvas.addEventListener("pointercancel", cancel);
    return () => {
      if (timer) clearTimeout(timer);
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", finish);
      canvas.removeEventListener("pointercancel", cancel);
      if (painting) map.dragPan.enable();
    };
  }, [mapRef, live]);
}

/** The city's honeycomb: every cell on screen gets a border (even empty ones),
 *  cells holding data also get the metric fill, tap toggles a cell into the
 *  selection, hold/Ctrl paints, and a held release names the cell's number.
 *
 *  Priority while the grid is on: customer pins first (DistrictLayer's own guard
 *  yields to them), hex gestures next, districts paused. Districts resume the
 *  moment the grid is switched off. */
export default function HexLayer({
  cells,
  metric,
  res,
  selectedCells,
  onToggleCell,
  onCommitStroke,
  savedAreaCells,
  savedAreaRes,
  beforeId,
  onTooZoomedOut,
}: {
  cells: HexCell[];
  metric: HexMetric;
  res: number;
  selectedCells: ReadonlySet<string>;
  onToggleCell: (h3: string) => void;
  onCommitStroke: (cells: string[], mode: "add" | "remove") => void;
  savedAreaCells: string[] | null;
  savedAreaRes: number | null;
  beforeId?: string;
  onTooZoomedOut?: (tooFar: boolean) => void;
}) {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap();
  const [picked, setPicked] = useState<{ cell: HexCell; lng: number; lat: number } | null>(null);
  const [preview, setPreview] = useState<ReadonlySet<string> | null>(null);
  // The native handlers below are registered once per map; they read live values
  // through this ref instead of closing over a stale render.
  const live = useRef<LiveHex>({ res, cells, selectedCells, onToggleCell, onCommitStroke, setPicked, setPreview });
  useEffect(() => {
    live.current = { res, cells, selectedCells, onToggleCell, onCommitStroke, setPicked, setPreview };
  }, [res, cells, selectedCells, onToggleCell, onCommitStroke]);

  const viewportCells = useHexViewportCells(map, res, onTooZoomedOut);
  const shownPreview = preview;

  const fillData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon>>(() => {
    const steps = hexSteps(cells.map((c) => c.value), HEX_RAMP.length);
    return hexFeatureCollection(cells.map((c) => c.h3), (_h3, i) => HEX_RAMP[steps[i]]);
  }, [cells]);

  const gridData = useMemo(
    () => hexFeatureCollection(viewportCells),
    [viewportCells],
  );

  const selectedData = useMemo(
    () => hexFeatureCollection(selectedCells),
    [selectedCells],
  );

  const previewData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon> | null>(
    () => (shownPreview && shownPreview.size > 0 ? hexFeatureCollection(shownPreview) : null),
    [shownPreview],
  );

  const savedData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon> | null>(
    () => (savedAreaCells && savedAreaRes !== null ? hexFeatureCollection(savedAreaCells) : null),
    [savedAreaCells, savedAreaRes],
  );

  useHexGestures(mapRef, live);

  return (
    <>
      <Source id="hex" type="geojson" data={fillData}>
        <Layer
          id={FILL_LAYER}
          type="fill"
          beforeId={beforeId}
          paint={{ "fill-color": ["get", "fill"], "fill-opacity": 0.6, "fill-outline-color": "#0F5558" }}
        />
      </Source>
      <Source id="hex-grid" type="geojson" data={gridData}>
        <Layer
          id={GRID_FILL_LAYER}
          type="fill"
          beforeId={beforeId}
          paint={{ "fill-color": "#0F5558", "fill-opacity": 0 }}
        />
        <Layer
          id={GRID_LAYER}
          type="line"
          beforeId={beforeId}
          paint={{ "line-color": "#0F5558", "line-width": 1, "line-opacity": 0.45 }}
        />
      </Source>
      {savedData && (
        <Source id="hex-area" type="geojson" data={savedData}>
          <Layer
            id={AREA_FILL_LAYER}
            type="fill"
            beforeId={beforeId}
            paint={{ "fill-color": "#7C3AED", "fill-opacity": 0.18 }}
          />
          <Layer
            id={AREA_LAYER}
            type="line"
            beforeId={beforeId}
            paint={{ "line-color": "#7C3AED", "line-width": 3, "line-opacity": 0.95 }}
          />
        </Source>
      )}
      {selectedCells.size > 0 && (
        <Source id="hex-selected" type="geojson" data={selectedData}>
          <Layer
            id={SELECTED_FILL_LAYER}
            type="fill"
            beforeId={beforeId}
            paint={{ "fill-color": "#B45309", "fill-opacity": 0.35 }}
          />
          <Layer
            id={SELECTED_LAYER}
            type="line"
            beforeId={beforeId}
            paint={{ "line-color": "#B45309", "line-width": 2.5, "line-opacity": 0.95 }}
          />
        </Source>
      )}
      {previewData && (
        <Source id="hex-preview" type="geojson" data={previewData}>
          <Layer
            id={PREVIEW_FILL_LAYER}
            type="fill"
            beforeId={beforeId}
            paint={{ "fill-color": "#B45309", "fill-opacity": 0.55 }}
          />
        </Source>
      )}
      {picked && (
        <Popup longitude={picked.lng} latitude={picked.lat} closeButton onClose={() => setPicked(null)}>
          <span dir="rtl" className="text-[length:var(--text-sm)]">
            {hexValueText(metric, picked.cell)}
          </span>
        </Popup>
      )}
    </>
  );
}
