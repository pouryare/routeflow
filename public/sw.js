// Hand-written service worker (no build-step dependency).
//
// Reads: caches map tiles + two data endpoints + the app shell so the map stays
// viewable with weak or no signal.
//
// Writes (Phase 4): the offline outbox lives in the PAGE (lib/offline/*), not here --
// every write goes through lib/offline/net.postJSON, which enqueues to IndexedDB when
// navigator.onLine is false. This worker's only write-side job is to wake a client on a
// Background Sync event so the queue drains without the user re-opening the tab. See
// docs/archive/handoffs/HANDOFF-2026-09-02-phase-4-offline-first.md for why the SW does not intercept the
// POST bodies itself.
//
// Cache names bumped to v3 for the Phase 4 shell change; activate() below deletes any
// cache not named here.
const SHELL_CACHE = "shell-v3";
const TILE_CACHE = "map-tiles-v4";
const DATA_CACHE = "map-data-v3";
const GEOMETRY_CACHE = "map-geometry-v3";
const VOICE_CACHE = "tutorial-voice-v1";
const IMAGE_CACHE = "content-images-v1";
const OFFLINE_URL = "/offline";
const INVOICE_FONT = "/fonts/Vazirmatn-Regular.ttf";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.addAll([OFFLINE_URL, INVOICE_FONT])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => ![SHELL_CACHE, TILE_CACHE, DATA_CACHE, GEOMETRY_CACHE, VOICE_CACHE, IMAGE_CACHE].includes(k))
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

async function cacheFirst(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  if (cached) return cached;
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    return cached || Response.error();
  }
}

// Production chunks explicitly advertise immutability. Turbopack development URLs
// can be reused after edits, so cache-first would mix incompatible module factories.
// Validate old entries too: shell-v3 may already contain development responses.
async function immutableChunk(request) {
  const cache = await caches.open(SHELL_CACHE);
  const immutable = (response) => response && response.ok &&
    /(?:^|,)\s*immutable\s*(?:,|$)/i.test(response.headers.get("Cache-Control") || "");
  const cached = await cache.match(request);
  if (immutable(cached)) return cached;
  if (cached) await cache.delete(request);
  try {
    const response = await fetch(request);
    if (immutable(response)) await cache.put(request, response.clone());
    return response;
  } catch {
    // Offline development must fail rather than executing obsolete JavaScript.
    return Response.error();
  }
}

async function cacheFirstGeometry(request, url) {
  const cache = await caches.open(GEOMETRY_CACHE);
  const cached = await cache.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      await cache.put(request, response.clone());
      // Drop every other tier/version once a new one lands. Keys are compared on the
      // ?v= stamp only, so both precision tiers of the current version survive.
      const version = url.searchParams.get("v");
      for (const key of await cache.keys()) {
        if (new URL(key.url).searchParams.get("v") !== version) await cache.delete(key);
      }
    }
    return response;
  } catch {
    // Offline and this exact version isn't cached -- which happens when the app was
    // updated while this install was away. Slightly stale polygons of the right tier
    // still draw a usable map; district *status* comes from /api/districts, not from
    // here, so nothing shown is wrong, only the boundaries may lag a deploy behind.
    const tier = url.searchParams.get("p");
    for (const key of await cache.keys()) {
      if (new URL(key.url).searchParams.get("p") === tier) {
        const fallback = await cache.match(key);
        if (fallback) return fallback;
      }
    }
    return Response.error();
  }
}

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request);
  const network = fetch(request)
    .then((response) => {
      if (response.ok) cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached || network;
}

async function networkFirstShell(request) {
  const cache = await caches.open(SHELL_CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch {
    const cached = await cache.match(request);
    return cached || cache.match(OFFLINE_URL);
  }
}

// A page asks the worker to keep a copy of some pages for the day without a signal (the van catalogue is warmed
// from /work/route, so it opens offline even if it was never visited). Same-origin paths only.
self.addEventListener("message", (event) => {
  const d = event.data;
  if (!d || d.type !== "warm" || !Array.isArray(d.urls)) return;
  event.waitUntil(
    caches.open(SHELL_CACHE).then((cache) =>
      Promise.all(
        d.urls
          .filter((u) => typeof u === "string" && u.startsWith("/") && !u.startsWith("//"))
          .map((u) => fetch(u, { credentials: "same-origin" }).then((r) => (r.ok && !r.redirected ? cache.put(u, r) : undefined)).catch(() => undefined)),
      ),
    ),
  );
});

self.addEventListener("push", (event) => {
  let data = { title: "یادآوری", body: "یک یادآوری معوق دارید.", url: "/" };
  try {
    if (event.data) data = { ...data, ...event.data.json() };
  } catch {
    // non-JSON payload -- keep the default text rather than fail the whole event
  }
  event.waitUntil(
    self.registration.showNotification(data.title, {
      body: data.body,
      icon: "/icon.svg",
      badge: "/icon.svg",
      data: { url: data.url, act: data.act || null },
      // A notification about exactly one thing carries one button for it (see lib/pushActions.ts).
      // Browsers without action support ignore `actions` and the tap opens the app as before.
      actions: data.act ? [{ action: "act", title: data.act.title }] : [],
    })
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const act = event.notification.data?.act;
  // The button: do the one thing with the signed-in cookie, and say so. Only relative /api/ paths,
  // mirrored by isAllowedPushRequest in lib/pushActions.ts. If it fails, open the app instead.
  if (event.action === "act" && act && /^\/api\/[A-Za-z0-9/_-]+$/.test(act.request?.url || "")) {
    event.waitUntil(
      fetch(act.request.url, {
        method: act.request.method,
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(act.request.body),
      })
        .then((res) => {
          if (!res.ok) throw new Error("refused");
          return self.registration.showNotification(act.done, { icon: "/icon.svg", tag: "meridian-act", silent: true });
        })
        .catch(() => self.clients.openWindow(event.notification.data?.url || "/"))
    );
    return;
  }
  const url = event.notification.data?.url || "/";
  event.waitUntil(
    self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((clientList) => {
      for (const client of clientList) {
        if ("focus" in client) return client.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});

// Background Sync: the browser fires this when it regains connectivity, even if no tab
// is open. Wake every client so its SyncEngine drains the outbox; if none is open, the
// next app start does it.
self.addEventListener("sync", (event) => {
  if (event.tag !== "routeflow-sync") return;
  event.waitUntil(
    self.clients.matchAll({ includeUncontrolled: true }).then((clients) => {
      for (const client of clients) client.postMessage({ type: "flush" });
    })
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin && url.pathname === INVOICE_FONT) {
    event.respondWith(cacheFirst(request, SHELL_CACHE));
    return;
  }

  // Tutorial voice clips (idea I11): the app downloads the person's own role once, then they play
  // with no signal. shortcut: a Range request for a cached clip gets the whole file, which Safari
  // may refuse; revisit if it shows on iPhones.
  if (url.pathname.startsWith("/tutorials/voice/") && url.pathname.endsWith(".mp3")) {
    event.respondWith(cacheFirst(new Request(request.url), VOICE_CACHE));
    return;
  }

  // Lesson and product pictures never change under their address (a new picture is a new id), so a
  // picture seen once shows again with no signal.
  if (url.pathname.startsWith("/api/content-images/")) {
    event.respondWith(cacheFirst(request, IMAGE_CACHE));
    return;
  }

  // The self-hosted basemap (lib/mapTiles.ts) and its sprites. Cached first so a street
  // seen once draws again with no signal; the tile file changes only every few months.
  if (url.pathname.startsWith("/api/map/tiles/") || url.pathname.startsWith("/map/sprites/")) {
    event.respondWith(cacheFirst(request, TILE_CACHE));
    return;
  }

  // District geometry is immutable per ?v= stamp, so cache-first is exact rather than
  // merely tolerable: a hit is guaranteed to be the right bytes, and a version bump
  // simply misses and fetches the new URL. Old versions are swept below so a long-lived
  // install doesn't accumulate a copy of every generation ever served.
  if (url.pathname === "/api/districts/geometry") {
    event.respondWith(cacheFirstGeometry(request, url));
    return;
  }

  // A customer-list delta (?since=) is different every time and only good once: never cache it.
  if (url.pathname === "/api/districts" || (url.pathname === "/api/customers" && !url.searchParams.has("since"))) {
    event.respondWith(staleWhileRevalidate(request, DATA_CACHE));
    return;
  }

  // Only immutable production chunks are safe to reuse without revalidation.
  if (url.pathname.startsWith("/_next/static/")) {
    event.respondWith(immutableChunk(request));
    return;
  }

  // The page document itself: try the network first (so a returning-online user always
  // gets the latest deploy), but keep the last good copy so the map page (not just the
  // generic offline message) actually renders when there's no signal.
  if (request.mode === "navigate") {
    event.respondWith(networkFirstShell(request));
  }
});
