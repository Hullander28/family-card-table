const CACHE = "card-table-v7";
const BASE = "/family-card-table/";

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([
    BASE,
    `${BASE}manifest.webmanifest`,
    `${BASE}icon.svg`,
    `${BASE}themes/classic-green.svg`,
    `${BASE}themes/wood-table.svg`,
    `${BASE}themes/cozy-holiday.svg`,
    `${BASE}themes/game-night-felt.svg`,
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
    await Promise.all(keys.filter((key) => key !== CACHE).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const req = event.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then((res) => {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(BASE, copy));
        return res;
      }).catch(() => caches.match(BASE)),
    );
    return;
  }
  event.respondWith(
    caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      if (res.ok) {
        const copy = res.clone();
        caches.open(CACHE).then((cache) => cache.put(req, copy));
      }
      return res;
    })),
  );
});
