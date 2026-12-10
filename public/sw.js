/**
 * The Obsidian Path — offline service worker.
 *
 * Strategy (deliberately simple, no build-tool coupling):
 *  - Navigations: network-first with cache fallback → the app opens offline
 *    after a single online visit, and always gets fresh HTML when online.
 *  - Static assets (/_next/static/*, manifest, icons, fonts, css/js):
 *    stale-while-revalidate → instant loads, background refresh.
 *  - Everything else (API-ish, cross-origin): passthrough, never cached.
 *
 * Bump CACHE when the deploy changes shell assets that must refresh eagerly.
 */
const CACHE = "obsidian-path-v1";
const PRECACHE = ["/", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches
      .open(CACHE)
      .then((cache) => cache.addAll(PRECACHE))
      .catch(() => {
        /* offline install — shell precache retries on next visit */
      })
      .then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // never touch cross-origin

  // Navigations: network first, fall back to the cached shell when offline.
  if (request.mode === "navigate") {
    event.respondWith(
      fetch(request).catch(() => caches.match("/").then((res) => res || Response.error()))
    );
    return;
  }

  // Immutable-ish static assets: stale-while-revalidate.
  const cacheable =
    url.pathname.startsWith("/_next/static/") ||
    /\.(?:js|css|png|svg|webmanifest|woff2?)$/.test(url.pathname);
  if (!cacheable) return;

  event.respondWith(
    caches.match(request).then((cached) => {
      const network = fetch(request)
        .then((res) => {
          if (res && res.status === 200 && res.type === "basic") {
            const copy = res.clone();
            caches.open(CACHE).then((cache) => cache.put(request, copy));
          }
          return res;
        })
        .catch(() => cached);
      return cached || network;
    })
  );
});