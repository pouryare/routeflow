#!/usr/bin/env node
// Generates lib/iranProvinceShapes.ts: one simplified SVG path per province, in a shared
// 0..1000 viewBox, from data/iran-provinces.geojson (geoBoundaries IRN-ADM1, OSM/ODbL).
//
// The full GeoJSON is 9.4 MB — far too large to ship to the client for a clickable picker.
// This collapses each province to a single polygon path (outer ring only; holes are tiny at
// this scale) with Douglas–Peucker simplification, so the whole country is a few KB of
// inline SVG the BasemapCard can render without WebGL or a tile server.
//
// Run: node scripts/gen-iran-shapes.mjs  (committed output; regenerate when borders change).

import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const GEO = path.join(ROOT, "data", "iran-provinces.geojson");
const OUT = path.join(ROOT, "lib", "iranProvinceShapes.ts");

// shapeName (GeoJSON) -> province id (lib/iranProvinces.ts). Kept explicit so a rename on
// either side fails loudly here instead of silently dropping a province from the map.
const NAME_TO_ID = {
  "East Azerbaijan": "east-azerbaijan",
  "West Azerbaijan": "west-azerbaijan",
  Ardabil: "ardabil",
  Isfahan: "isfahan",
  Alborz: "alborz",
  Ilam: "ilam",
  Bushehr: "bushehr",
  Tehran: "tehran",
  "Chaharmahal and Bakhtiari": "chaharmahal-and-bakhtiari",
  "South Khorasan": "south-khorasan",
  "Razavi Khorasan": "razavi-khorasan",
  "North Khorasan": "north-khorasan",
  Khuzestan: "khuzestan",
  Zanjan: "zanjan",
  Semnan: "semnan",
  "Sistan and Baluchestan": "sistan-and-baluchestan",
  Fars: "fars",
  Qazvin: "qazvin",
  Qom: "qom",
  Kurdistan: "kurdistan",
  Kerman: "kerman",
  Kermanshah: "kermanshah",
  "Kohgiluyeh and Boyer-Ahmad": "kohgiluyeh-and-boyer-ahmad",
  Golestan: "golestan",
  Gilan: "gilan",
  Lorestan: "lorestan",
  Mazandaran: "mazandaran",
  Markazi: "markazi",
  Hormozgan: "hormozgan",
  Hamadan: "hamadan",
  Yazd: "yazd",
};

const VIEW = 1000; // viewBox is 0..VIEW on both axes
const TOLERANCE = 0.6; // Douglas–Peucker epsilon in viewBox units (~0.06% of width)

const geo = JSON.parse(fs.readFileSync(GEO, "utf8"));

// First pass: gather every ring's points to find the national bbox for projection.
let minX = Infinity;
let minY = Infinity;
let maxX = -Infinity;
let maxY = -Infinity;
const rings = [];
for (const f of geo.features) {
  const id = NAME_TO_ID[f.properties.shapeName];
  if (!id) throw new Error(` unmapped province: ${f.properties.shapeName}`);
  const polys = f.geometry.type === "Polygon" ? [f.geometry.coordinates] : f.geometry.coordinates;
  // Use the outer ring (first) of the largest polygon for the outline.
  let best = null;
  for (const poly of polys) {
    const ring = poly[0];
    if (!best || ring.length > best.length) best = ring;
  }
  rings.push({ id, ring: best });
  for (const [x, y] of best) {
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
}

// Equirectangular projection into the viewBox, preserving aspect ratio (cos(lat) correction
// is minor for Iran's ~25–40°N band; uniform scaling keeps the shape honest and simple).
const spanX = maxX - minX;
const spanY = maxY - minY;
const scale = Math.min(VIEW / spanX, VIEW / spanY);
const offsetX = (VIEW - spanX * scale) / 2;
const offsetY = (VIEW - spanY * scale) / 2;
// GeoJSON y grows northward; SVG y grows downward, so flip Y to keep north at the top.
const project = ([x, y]) => [offsetX + (x - minX) * scale, VIEW - (offsetY + (y - minY) * scale)];

// Douglas–Peucker on an open polyline.
function simplify(pts, eps) {
  if (pts.length < 3) return pts;
  const sqEps = eps * eps;
  const keep = new Uint8Array(pts.length);
  keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    let maxD = sqEps;
    let idx = -1;
    const [ax, ay] = pts[a];
    const [bx, by] = pts[b];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = pts[i];
      let t = len2 === 0 ? 0 : ((px - ax) * dx + (py - ay) * dy) / len2;
      t = Math.max(0, Math.min(1, t));
      const cx = ax + t * dx;
      const cy = ay + t * dy;
      const ddx = px - cx;
      const ddy = py - cy;
      const d = ddx * ddx + ddy * ddy;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (idx !== -1) {
      keep[idx] = 1;
      stack.push([a, idx], [idx, b]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const r1 = (n) => Math.round(n * 10) / 10;

const shapes = {};
for (const { id, ring } of rings) {
  const projected = ring.map(project);
  const simplified = simplify(projected, TOLERANCE);
  // Close the ring; SVG fill closes implicitly but an explicit Z keeps the path tidy.
  const d =
    simplified
      .map(([x, y], i) => `${i === 0 ? "M" : "L"}${r1(x)} ${r1(y)}`)
      .join(" ") + " Z";
  shapes[id] = d;
}

const ids = Object.keys(NAME_TO_ID).map((k) => NAME_TO_ID[k]);
const missing = ids.filter((id) => !shapes[id]);
if (missing.length) throw new Error(`no shape generated for: ${missing.join(", ")}`);

const body = `/** Auto-generated by scripts/gen-iran-shapes.mjs from data/iran-provinces.geojson
 *  (geoBoundaries IRN-ADM1, OSM/ODbL). One simplified SVG path per province in a shared
 *  0..${VIEW} viewBox. Do not edit by hand — regenerate when borders change. */
export const IRAN_SHAPE_VIEWBOX = ${VIEW};

/** province id -> SVG path data, in the ${VIEW}×${VIEW} viewBox above. */
export const IRAN_PROVINCE_SHAPES: Record<string, string> = ${JSON.stringify(shapes, null, 2)};
`;

fs.writeFileSync(OUT, body);
const bytes = fs.statSync(OUT).size;
console.log(`[gen-iran-shapes] wrote ${ids.length} provinces -> ${path.relative(ROOT, OUT)} (${(bytes / 1024).toFixed(1)} KB)`);