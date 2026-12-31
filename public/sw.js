const CACHE = "card-table-v3";
const BASE = "/family-card-table/";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([
    BASE,
    `${BASE}manifest.webmanifest`,
    `${BASE}icon.svg`,
    `${BASE}themes/classic-green.svg`,
    `${BASE}themes/wood-table.svg`,
    `${BASE}fonts/nunito-latin-800-normal.woff2`,
    `${BASE}fonts/nunito-latin-900-normal.woff2`,
    `${BASE}fonts/lilita-one-latin-400-normal.woff2`,
    `${BASE}fonts/poppins-latin-900-italic.woff2`,
  ])));
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    // Cache storage is shared by every GitHub Pages project on this origin.
    await Promise.all(keys.filter((key) => key.startsWith("card-table-") && key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== "GET" || url.origin !== location.origin || !url.pathname.startsWith(BASE)) return;
  const hashed = url.pathname.includes("/assets/") || url.pathname.includes("/fonts/") || url.pathname.includes("/themes/");
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (hashed) {
      const hit = await cache.match(event.request);
      if (hit) return hit;
    }
    try {
      const fresh = event.request.mode === "navigate"
        ? await fetch(event.request.url, { cache: "no-cache", credentials: "same-origin" })
        : await fetch(event.request);
      if (fresh.ok) cache.put(event.request, fresh.clone());
      return fresh;
    } catch (error) {
      const hit = await cache.match(event.request);
      if (hit) return hit;
      if (event.request.mode === "navigate") {
        const shell = await cache.match(BASE);
        if (shell) return shell;
      }
      throw error;
    }
  })());
});
