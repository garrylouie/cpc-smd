// Offline app shell: the app's own files are cached; server calls always go to the network
// (data lives in IndexedDB, so the app works with no signal).
const CACHE = "cpc-smd-v1.0.0";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./css/app.css", "./js/app.js", "./js/views.js", "./js/model.js",
  "./js/sync.js", "./js/store.js", "./js/cloud.js", "./js/laytime.js", "./js/util.js", "./js/ui.js",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png", "./icons/chev_down.png"];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;     // Supabase: network only
  // app files: use the network when there is signal (so updates arrive), the cache when there is not
  e.respondWith(fetch(e.request).then((r) => {
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))));
});
