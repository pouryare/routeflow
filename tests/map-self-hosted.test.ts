import { describe, expect, it, vi, afterEach } from "vitest";
import { parseTileCoord, resolveTile, resolveMapTile, onlineCandidates, rasterHostUrls } from "@/lib/mapTiles";
import type { MapSettings } from "@/lib/repo/mapSettings";
import { BASEMAP_LABELS, protomapsStyle } from "@/lib/mapStyle";
import { validateStyleMin } from "@maplibre/maplibre-gl-style-spec";
import { BASEMAPS } from "@/lib/mapLayers";
import { markerImage } from "@/components/coverage/markerImages";

describe("tile coordinates from the URL", () => {
  it("accepts a real tile and refuses anything the file could not hold", () => {
    expect(parseTileCoord("12", "2632", "1612")).toEqual({ z: 12, x: 2632, y: 1612 });
    expect(parseTileCoord("18", "168492", "103219")).toEqual({ z: 18, x: 168492, y: 103219 }); // raster deep zoom
    expect(parseTileCoord("20", "0", "0")).toBeNull(); // past the raster ceiling
    expect(parseTileCoord("2", "4", "0")).toBeNull(); // off the grid at that zoom
    expect(parseTileCoord("3", "-1", "0")).toBeNull();
    expect(parseTileCoord("3", "1.5", "0")).toBeNull();
    expect(parseTileCoord("3", "1", "2.pbf")).toBeNull();
  });
});

describe("the map style", () => {
  const origin = "https://app.example";

  it("asks nothing of any host but our own", () => {
    for (const b of BASEMAPS) {
      const urls = JSON.stringify(protomapsStyle(b.flavor, origin, { labels: b.hasLabels })).match(/https?:\/\/[^"\\ ]+/g) ?? [];
      // Attribution links are text in the credit line, not requests.
      const fetched = urls.filter((u) => !/protomaps\.com|openstreetmap\.org\/copyright|stadiamaps\.com|openmaptiles\.org/.test(u));
      expect(fetched.every((u) => u.startsWith(origin))).toBe(true);
    }
  });

  it("draws labels in the app's own Persian font, in Persian", () => {
    const style = protomapsStyle("light", origin);
    const faces = JSON.stringify(style["font-faces"]);
    expect(faces).toContain("/fonts/PeydaFaNumWeb-Regular.woff2");
    expect(JSON.stringify(style.layers)).toContain("name:fa");
    // Protomaps' Noto stacks would need a glyph server; only its Devanagari case remains.
    expect(JSON.stringify(style.layers)).not.toMatch(/Noto Sans (Regular|Medium|Italic)/);
  });

  it("ends the opaque background at zoom 15 so it cannot paint over the deep raster", () => {
    const style = protomapsStyle("dark", origin);
    const bg = style.layers.find((l) => l.type === "background");
    expect(bg?.maxzoom).toBe(15);
    expect(style.layers[0].id).toBe("deep-raster");
  });

  it("produces a spec-valid style for every flavour (no nested zoom expressions)", () => {
    // Regression: the deep-zoom fade once wrapped library paint values that
    // already contained a zoom interpolate, which the style spec forbids
    // ("Only one zoom-based subexpression") — MapLibre then refused the whole
    // style and the production map rendered blank with zero tile requests.
    const errors = BASEMAPS.flatMap((b) => validateStyleMin(protomapsStyle(b.flavor, origin, { labels: b.hasLabels })));
    expect(errors.filter((e) => e.severity === "error")).toEqual([]);
  });

  it("keeps the label layer that app data is drawn under, even when names are off", () => {
    const plain = protomapsStyle("black", origin, { labels: false });
    const anchor = plain.layers.find((l) => l.id === BASEMAP_LABELS);
    expect(anchor).toBeDefined();
    expect(plain.layers.filter((l) => l.type === "symbol").every((l) => l.layout?.visibility === "none")).toBe(true);
  });
});

describe("customer marker images", () => {
  // MapLibre reads 0.75 of full alpha as the shape's edge: above is fill, below is rim.
  it("are inside the shape in the middle and outside it in the corners, for every shape", () => {
    for (const shape of ["diamond", "circle", "square", "triangle"] as const) {
      const { width, data } = markerImage(shape);
      const alpha = (x: number, y: number) => data[(y * width + x) * 4 + 3];
      expect(alpha(width / 2, width / 2)).toBe(255);
      expect(alpha(0, 0)).toBeLessThan(191);
    }
  });
});

describe("tile resolution policy", () => {
  const base: MapSettings = {
    mode: "online-first",
    provider: "openfreemap",
    onlineTiles: "https://tiles.example/{z}/{x}/{y}.pbf",
    tilesPath: "/nonexistent/basemap.pmtiles",
    maxzoom: 15,
    protomapsKey: null,
    stadiaKey: null,
  };
  const bytes = Buffer.from([0x1a, 0x02, 0x08, 0x00]);

  afterEach(() => { vi.unstubAllGlobals(); });

  function stubFetch(status: number, type: string, body: Buffer) {
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new Uint8Array(body), { status, headers: { "content-type": type } })));
  }

  it("online-first serves the online tile", async () => {
    stubFetch(200, "application/x-protobuf", bytes);
    const r = await resolveTile(12, 2632, 1612, base);
    expect(r.kind).toBe("tile");
  });

  it("online-first serves a mapbox-vector-tile response (OpenFreeMap)", async () => {
    stubFetch(200, "application/vnd.mapbox-vector-tile", bytes);
    const r = await resolveTile(12, 2632, 1612, base);
    expect(r.kind).toBe("tile");
  });

  it("online-first falls back to local on an HTML error page", async () => {
    stubFetch(200, "text/html", Buffer.from("<html>nope</html>"));
    const r = await resolveTile(12, 2632, 1612, base); // local file missing -> unavailable
    expect(r.kind).toBe("unavailable");
  });

  it("online-first falls back to local when the source 404s (dated builds rotate away)", async () => {
    stubFetch(404, "text/plain", Buffer.alloc(0));
    const r = await resolveTile(12, 2632, 1612, base); // local file missing -> unavailable, not a blank miss
    expect(r.kind).toBe("unavailable");
  });

  it("local-first with no local file and no online source is unavailable", async () => {
    const r = await resolveTile(12, 2632, 1612, { ...base, mode: "local-first", onlineTiles: "" });
    expect(r.kind).toBe("unavailable");
  });

  it("online-first with no online source falls through to local (missing -> unavailable)", async () => {
    const r = await resolveTile(12, 2632, 1612, { ...base, onlineTiles: "" });
    expect(r.kind).toBe("unavailable");
  });
});

describe("deep zoom and best-of racing", () => {
  const base: MapSettings = {
    mode: "online-first",
    provider: "openfreemap",
    onlineTiles: "https://tiles.example/{z}/{x}/{y}.pbf",
    tilesPath: "/nonexistent/basemap.pmtiles",
    maxzoom: 15,
    protomapsKey: null,
    stadiaKey: null,
  };
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]);
  const mvt = Buffer.from([0x1a, 0x02, 0x08, 0x00]);

  afterEach(() => { vi.unstubAllGlobals(); delete process.env.CONTACT_EMAIL; });

  it("above zoom 15 serves raster from a healthy host even when it is not first", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.startsWith("https://tile.openstreetmap.de")) {
        return new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } });
      }
      await new Promise((r) => setTimeout(r, 60));
      return new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } });
    }));
    const r = await resolveMapTile(18, 168492, 103219, base);
    expect(r.kind).toBe("tile");
    if (r.kind === "tile") expect(r.raster).toBe(true);
  });

  it("above zoom 15 is unavailable when every raster host fails", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => new Response("nope", { status: 500 })));
    const r = await resolveMapTile(18, 168492, 103219, base);
    expect(r.kind).toBe("unavailable");
  });

  it("above zoom 15 fetches only one host when the first answers", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } });
    }));
    const r = await resolveMapTile(18, 168492, 103219, base);
    expect(r.kind).toBe("tile");
    expect(calls).toBe(1); // staggered race: no double-fetch of the same tile
  });

  it("above zoom 15 falls through to the next host when the first fails", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls += 1;
      if (url.startsWith("https://tile.openstreetmap.org")) {
        return new Response("nope", { status: 500 });
      }
      return new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } });
    }));
    const r = await resolveMapTile(18, 168492, 103219, base);
    expect(r.kind).toBe("tile");
    if (r.kind === "tile") expect(r.raster).toBe(true);
    expect(calls).toBe(2);
  });

  it("the keyed Stadia host joins the raster urls only when its key is set", () => {
    expect(rasterHostUrls(18, 1, 2).some((u) => u.includes("stadiamaps"))).toBe(false);
    const urls = rasterHostUrls(18, 168492, 103219, { stadiaKey: "test-stadia-key" });
    expect(urls.some((u) => u.includes("tiles.stadiamaps.com/tiles/osm_bright/18/168492/103219.png") && u.includes("api_key=test-stadia-key"))).toBe(true);
    expect(urls[0]).toContain("tile.openstreetmap.org"); // OSM hosts stay first
  });

  it("tile fetches carry the app identity and contact", async () => {
    process.env.CONTACT_EMAIL = "ops@example.org";
    let ua = "";
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      ua = (init?.headers as Record<string, string> | undefined)?.["User-Agent"] ?? "";
      return new Response(new Uint8Array(png), { status: 200, headers: { "content-type": "image/png" } });
    }));
    await resolveMapTile(18, 168492, 103219, base);
    expect(ua).toContain("RouteFlow/1.0");
    expect(ua).toContain("contact: ops@example.org");
  });

  it("the keyed Protomaps API joins the candidates only when a key is configured", () => {
    expect(onlineCandidates(base).some((u) => u.includes("api.protomaps.com"))).toBe(false);
    const withKey = onlineCandidates({ ...base, protomapsKey: "testkey" });
    expect(withKey.some((u) => u.includes("api.protomaps.com") && u.includes("testkey"))).toBe(true);
    expect(withKey[0]).toBe(base.onlineTiles); // panel choice stays first
  });

  it("at zoom 15 a racing candidate can still serve when the panel source is dead", async () => {
    const seen: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      seen.push(url);
      if (url.includes("api.protomaps.com")) {
        return new Response(new Uint8Array(mvt), { status: 200, headers: { "content-type": "application/x-protobuf" } });
      }
      return new Response("boom", { status: 500 });
    }));
    const r = await resolveMapTile(15, 21061, 12902, { ...base, provider: "protomaps", onlineTiles: "", protomapsKey: "testkey" });
    expect(r.kind).toBe("tile");
    if (r.kind === "tile") expect(r.raster).toBeFalsy();
    expect(seen.some((u) => u.includes("api.protomaps.com"))).toBe(true);
  });

  it("the vector rescue does not fetch every candidate when the first healthy one answers", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      return new Response(new Uint8Array(mvt), { status: 200, headers: { "content-type": "application/x-protobuf" } });
    }));
    // Panel source is dead (fails fast), the first racing candidate answers.
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      calls += 1;
      if (url.includes("tiles.example")) return new Response("boom", { status: 500 });
      return new Response(new Uint8Array(mvt), { status: 200, headers: { "content-type": "application/x-protobuf" } });
    }));
    const r = await resolveMapTile(14, 10530, 6451, base);
    expect(r.kind).toBe("tile");
    // panel attempt + exactly one rescue fetch; the stagger must not have
    // launched the remaining candidates for a tile already served.
    expect(calls).toBeLessThanOrEqual(3);
  });
});
