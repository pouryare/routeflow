import { layers, namedFlavor } from "@protomaps/basemaps";
import type { StyleSpecification } from "maplibre-gl";

/** The Protomaps looks the app offers. Each is a colour set over the same tiles. */
export type MapFlavor = "light" | "dark" | "white" | "grayscale" | "black";

export const OSM_ATTRIBUTION =
  '<a href="https://protomaps.com">Protomaps</a> &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>';

/** Credit for the z>15 raster source: OSM data plus Stadia/OpenMapTiles, whose
 *  osm_bright tiles may answer there when ROUTEFLOW_STADIA_API_KEY is configured. */
const DEEP_ATTRIBUTION =
  `${OSM_ATTRIBUTION} &copy; <a href="https://stadiamaps.com">Stadia Maps</a> &copy; <a href="https://openmaptiles.org">OpenMapTiles</a>`;

/* Labels draw with the app's own Peyda (Persian digits), from the files the app already
   serves, so no glyph server is needed and street names match the rest of the UI.
   MapLibre 6 shapes right-to-left text itself; no RTL plugin. Protomaps' italic (water
   names) maps to the regular face, since Peyda has no italic. */
const REGULAR = "Peyda Regular";
const BOLD = "Peyda Medium";

/** The basemap's first label layer, the same in every flavour. App data that should sit
 *  under the street names (district fills, zones, the corridor) is drawn before it. */
export const BASEMAP_LABELS = "address_label";

/** A MapLibre style drawn entirely from this server: tiles from /api/map/tiles, sprites
 *  from /map/sprites, fonts from /fonts. `origin` is the page's own, since MapLibre's
 *  worker needs absolute URLs. */
/** Fade key per vector layer type: only the opacity property that exists on that
 *  layer's paint spec, so the deep-zoom crossfade out of the vector basemap never
 *  invents properties MapLibre would reject. */
const FADE_KEY: Record<string, string> = {
  fill: "fill-opacity",
  line: "line-opacity",
  symbol: "text-opacity",
  circle: "circle-opacity",
  heatmap: "heatmap-opacity",
  "fill-extrusion": "fill-extrusion-opacity",
};

export function protomapsStyle(flavor: MapFlavor, origin: string, opts: { labels?: boolean } = {}): StyleSpecification {
  const colours = { ...namedFlavor(flavor), regular: REGULAR, bold: BOLD, italic: REGULAR };
  // The library's opaque background layer must stop where the deep raster starts:
  // drawn above deep-raster without an opacity to fade, it would paint over the
  // raster at z>15 and the deep map would look like a flat colour.
  const all = layers("protomaps", colours, { lang: "fa" }).map((l) =>
    l.type === "background" ? { ...l, maxzoom: 15 } : l,
  );
  const dark = flavor === "dark" || flavor === "black";
  const fade = (l: (typeof all)[number]) => {
    const key = FADE_KEY[l.type];
    if (!key) return l; // background and friends have no opacity to fade
    const paint = (l.paint ?? {}) as Record<string, unknown>;
    const current = paint[key];
    // The style spec allows exactly ONE top-level zoom interpolate per paint
    // value, and several library layers already carry one in this opacity.
    // Nesting or multiplying therefore invalidates the whole style (MapLibre
    // then renders nothing). So: constants get wrapped once; an existing
    // zoom interpolate gets its stops extended — value at z15 held to z15,
    // then faded to 0 at z16. Opacity expressions are only ever numbers or
    // zoom interpolates, so splicing the stops is the whole merge.
    let faded: unknown;
    if (Array.isArray(current) && current[0] === "interpolate" && JSON.stringify(current[2]) === '["zoom"]') {
      const stops = current.slice(3) as unknown[];
      const numeric = (idx: number) => stops.filter((_: unknown, i: number) => i % 2 === idx);
      const zooms = numeric(0) as number[];
      const values = numeric(1) as number[];
      if (zooms.length === values.length && zooms.length) {
        // Library stops are ascending; clamp the value at 15 by extending the
        // last segment flat, then fade to 0 at 16. (All stops are <= 15 in
        // practice for opacity; drop any beyond so zooms stay ascending.)
        const keep = zooms.filter((z) => z <= 15);
        const at15 = zooms[zooms.length - 1] >= 15 ? values[zooms.indexOf(zooms.find((z) => z >= 15) ?? 15)] : values[values.length - 1];
        const keptStops = stops.slice(0, keep.length * 2);
        faded = [current[0], current[1], current[2], ...keptStops, 15, at15 ?? 1, 16, 0];
      } else {
        faded = ["interpolate", ["linear"], ["zoom"], 15, 1, 16, 0];
      }
    } else {
      faded = ["interpolate", ["linear"], ["zoom"], 15, current ?? 1, 16, 0];
    }
    return {
      ...l,
      paint: {
        ...paint,
        [key]: faded,
      },
    } as typeof l;
  };
  return {
    version: 8,
    sprite: `${origin}/map/sprites/${dark ? "dark" : "light"}`,
    "font-faces": {
      [REGULAR]: [{ url: `${origin}/fonts/PeydaFaNumWeb-Regular.woff2` }],
      [BOLD]: [{ url: `${origin}/fonts/PeydaFaNumWeb-Medium.woff2` }],
    },
    sources: {
      protomaps: {
        type: "vector",
        tiles: [`${origin}/api/map/tiles/{z}/{x}/{y}`],
        maxzoom: 15,
        attribution: OSM_ATTRIBUTION,
      },
      // Deep zoom (>15) comes back from the tile route as raster PNGs: no vector
      // source (local archive, OpenFreeMap, VersaTiles, Protomaps API) carries
      // real detail past 15, so the route proxies raster hosts there (OSM, Stadia when keyed).
      deep: {
        type: "raster",
        tiles: [`${origin}/api/map/tiles/{z}/{x}/{y}`],
        tileSize: 256,
        minzoom: 15,
        maxzoom: 19,
        attribution: DEEP_ATTRIBUTION,
      },
    },
    // Hidden rather than removed, so BASEMAP_LABELS exists in every flavour.
    // The vector basemap fades out above zoom 15 as the raster deep source fades
    // in, so the two never double-draw; app data layers (added by callers after
    // the labels) stay visible at every zoom.
    layers: [
      {
        id: "deep-raster",
        type: "raster",
        source: "deep",
        paint: { "raster-opacity": ["interpolate", ["linear"], ["zoom"], 15, 0, 16, 1] },
      },
      ...(opts.labels === false
        ? all.map((l) =>
            l.type === "symbol"
              ? { ...fade(l), layout: { ...l.layout, visibility: "none" as const } }
              : fade(l),
          )
        : all.map(fade)),
    ],
  } as StyleSpecification;
}
