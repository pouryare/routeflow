"use client";

import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Layer, Popup, Source, useMap } from "@vis.gl/react-maplibre";
import type { MapLayerMouseEvent, Map as MapLibreMap } from "maplibre-gl";
import { hexCenter, hexPolygon, hexSteps, latLngToCellSafe, type HexCell } from "@/lib/h3";
import { hexCellsForBounds } from "@/lib/hexGrid";
import type { HexMetric } from "@/lib/repo/hexMap";
import { faNum, faToman } from "@/lib/format";

/** One hue, light to dark (a quantity, so a sequential ramp, never a rainbow); the same teal family as the heat map. */
export const HEX_RAMP = ["#CFEFF0", "#8FD3D6", "#4DB5BA", "#1B8A8F", "#0F5558"];
const FILL_LAYER = "hex-fill";
const GRID_LAYER = "hex-grid-line";
const GRID_FILL_LAYER = "hex-grid-fill";
const SELECTED_LAYER = "hex-selected-line";
const AREA_LAYER = "hex-area-line";

function hexValueText(metric: HexMetric, c: HexCell): string {
  return metric === "revenue" ? `${faToman(c.value)} · ${faNum(c.count)} مشتری` : `${faNum(c.count)} ${metric === "leads" ? "سرنخ" : "مشتری"}`;
}

type Bounds = { west: number; south: number; east: number; north: number };

interface LiveHex {
  paintMode: boolean;
  res: number;
  cells: HexCell[];
  selectedCells: ReadonlySet<string>;
  onToggleCell: (h3: string) => void;
  onToggleMany: (cells: string[]) => void;
}

/** Paint strokes: pointer capture on the canvas. In paint mode the first cell
 *  decides the stroke (add when unselected, remove when selected); every cell
 *  the pointer crosses joins that one stroke, applied once on release. Browse
 *  mode never touches the pointer: the map pans as always. */
function useHexPaintStroke(mapRef: { getMap(): MapLibreMap | undefined } | undefined, live: RefObject<LiveHex>): void {
  useEffect(() => {
    const map = mapRef?.getMap();
    if (!map) return;
    const canvas = map.getCanvas();
    let stroke: { mode: "add" | "remove"; cells: Set<string> } | null = null;

    const cellAt = (clientX: number, clientY: number): string | null => {
      const rect = canvas.getBoundingClientRect();
      const lngLat = map.unproject([clientX - rect.left, clientY - rect.top]);
      return latLngToCellSafe(lngLat.lat, lngLat.lng, live.current.res);
    };

    const down = (e: PointerEvent) => {
      if (!live.current.paintMode) return;
      const id = cellAt(e.clientX, e.clientY);
      if (!id) return;
      stroke = { mode: live.current.selectedCells.has(id) ? "remove" : "add", cells: new Set([id]) };
      canvas.setPointerCapture(e.pointerId);
    };
    const move = (e: PointerEvent) => {
      if (!stroke) return;
      const id = cellAt(e.clientX, e.clientY);
      if (id) stroke.cells.add(id);
    };
    const up = () => {
      if (!stroke) return;
      const done = stroke;
      stroke = null;
      const list = [...done.cells];
      if (done.mode === "add") live.current.onToggleMany(list);
      else for (const h3 of list) live.current.onToggleCell(h3);
    };

    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    return () => {
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      stroke = null;
    };
  }, [mapRef, live]);
}

/** The cells intersecting the current viewport at the fixed map resolution.
 * Recomputed on moveend only, the same moment the worklist rebuilds. */
function useHexViewportCells(
  map: MapLibreMap | undefined,
  live: RefObject<LiveHex>,
  onTooZoomedOut?: (tooFar: boolean) => void,
): string[] {
  const [viewportCells, setViewportCells] = useState<string[]>([]);
  useEffect(() => {
    if (!map) return;
    const recompute = () => {
      const b = map.getBounds();
      const bounds: Bounds = { west: b.getWest(), south: b.getSouth(), east: b.getEast(), north: b.getNorth() };
      const list = hexCellsForBounds(bounds, live.current.res);
      setViewportCells(list ?? []);
      onTooZoomedOut?.(list === null);
    };
    recompute();
    map.on("moveend", recompute);
    return () => { map.off("moveend", recompute); };
  }, [map, live, onTooZoomedOut]);
  return viewportCells;
}

/** Browse-mode stats tap. The transparent grid fill makes empty cells tappable;
 *  the metric fill sits above it, so data cells answer from their own layer. */
function useHexStatsTap(
  map: MapLibreMap | undefined,
  live: RefObject<LiveHex>,
  setPicked: (picked: { cell: HexCell; lng: number; lat: number } | null) => void,
): void {
  useEffect(() => {
    if (!map) return;
    const click = (e: MapLayerMouseEvent) => {
      if (live.current.paintMode) return;
      const id = e.features?.[0]?.properties?.h3 as string | undefined;
      if (!id) return;
      const cell = live.current.cells.find((c) => c.h3 === id) ?? { h3: id, count: 0, value: 0 };
      setPicked({ cell, ...hexCenter(id) });
    };
    map.on("click", FILL_LAYER, click);
    map.on("click", GRID_FILL_LAYER, click);
    return () => {
      map.off("click", FILL_LAYER, click);
      map.off("click", GRID_FILL_LAYER, click);
    };
  }, [map, live, setPicked]);
}

/** The city's honeycomb: every cell on screen gets a border (even empty ones),
 *  cells holding data also get the metric fill, a tap names the cell's number,
 *  and in paint mode a press-drag toggles cells into the working selection.
 *
 *  Priority while the grid is on: customer pins first (DistrictLayer's own guard
 *  yields to them), hex stats next, districts paused. Districts resume the
 *  moment the grid is switched off. */
export default function HexLayer({
  cells,
  metric,
  res,
  paintMode,
  selectedCells,
  onToggleCell,
  onToggleMany,
  savedAreaCells,
  savedAreaRes,
  beforeId,
  onTooZoomedOut,
}: {
  cells: HexCell[];
  metric: HexMetric;
  res: number;
  paintMode: boolean;
  selectedCells: ReadonlySet<string>;
  onToggleCell: (h3: string) => void;
  onToggleMany: (cells: string[]) => void;
  savedAreaCells: string[] | null;
  savedAreaRes: number | null;
  beforeId?: string;
  onTooZoomedOut?: (tooFar: boolean) => void;
}) {
  const { current: mapRef } = useMap();
  const map = mapRef?.getMap();
  const [picked, setPicked] = useState<{ cell: HexCell; lng: number; lat: number } | null>(null);
  // The native handlers below are registered once per map; they read live values
  // through this ref instead of closing over a stale render.
  const live = useRef<LiveHex>({ paintMode, res, cells, selectedCells, onToggleCell, onToggleMany });
  useEffect(() => {
    live.current = { paintMode, res, cells, selectedCells, onToggleCell, onToggleMany };
  }, [paintMode, res, cells, selectedCells, onToggleCell, onToggleMany]);

  const viewportCells = useHexViewportCells(map, live, onTooZoomedOut);

  const fillData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon>>(() => {
    const steps = hexSteps(cells.map((c) => c.value), HEX_RAMP.length);
    return {
      type: "FeatureCollection",
      features: cells.map((c, i) => ({
        type: "Feature",
        properties: { h3: c.h3, fill: HEX_RAMP[steps[i]] },
        geometry: hexPolygon(c.h3),
      })),
    };
  }, [cells]);

  const gridData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon>>(
    () => ({
      type: "FeatureCollection",
      features: viewportCells.map((h3) => ({
        type: "Feature",
        properties: { h3 },
        geometry: hexPolygon(h3),
      })),
    }),
    [viewportCells],
  );

  const selectedData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon>>(
    () => ({
      type: "FeatureCollection",
      features: [...selectedCells].map((h3) => ({
        type: "Feature",
        properties: { h3 },
        geometry: hexPolygon(h3),
      })),
    }),
    [selectedCells],
  );

  const savedData = useMemo<GeoJSON.FeatureCollection<GeoJSON.Polygon> | null>(() => {
    if (!savedAreaCells || savedAreaRes === null) return null;
    return {
      type: "FeatureCollection",
      features: savedAreaCells.map((h3) => ({
        type: "Feature",
        properties: { h3 },
        geometry: hexPolygon(h3),
      })),
    };
  }, [savedAreaCells, savedAreaRes]);

  useHexStatsTap(map, live, setPicked);

  useHexPaintStroke(mapRef, live);

  // Paint mode needs the map's own pan to stand down, or the finger drags the
  // city instead of painting it. Browse mode keeps dragPan untouched.
  useEffect(() => {
    if (!map) return;
    if (paintMode) map.dragPan.disable();
    else map.dragPan.enable();
    return () => {
      map.dragPan.enable();
    };
  }, [map, paintMode]);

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
      {selectedCells.size > 0 && (
        <Source id="hex-selected" type="geojson" data={selectedData}>
          <Layer
            id={SELECTED_LAYER}
            type="line"
            beforeId={beforeId}
            paint={{ "line-color": "#B45309", "line-width": 2.5, "line-opacity": 0.95 }}
          />
        </Source>
      )}
      {savedData && (
        <Source id="hex-area" type="geojson" data={savedData}>
          <Layer
            id={AREA_LAYER}
            type="line"
            beforeId={beforeId}
            paint={{ "line-color": "#7C3AED", "line-width": 3, "line-opacity": 0.95 }}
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
