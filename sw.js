// Offline app shell: the app's own files are cached; server calls always go to the network
// (data lives in IndexedDB, so the app works with no signal).
const CACHE = "cpc-din-v3.9.2";
const SHELL = ["./", "./index.html", "./manifest.webmanifest", "./css/app.css", "./js/app.js", "./js/views.js", "./js/model.js",
  "./js/sync.js", "./js/store.js", "./js/cloud.js", "./js/laytime.js", "./js/util.js", "./js/ui.js", "./js/views2.js",
  "./js/forms.js", "./js/reports.js", "./js/alerts.js", "./js/views3.js", "./js/mpd.js", "./js/mpdviews.js", "./js/emd.js", "./js/emdviews.js", "./js/hra.js", "./js/hraviews.js", "./js/imports.js", "./js/grid.js", "./js/payroll.js", "./js/appraisal.js", "./js/incentive.js", "./js/vessel.js", "./js/vesselviews.js", "./js/env.js", "./js/mpe.js", "./js/rwriter.js", "./lib/jspdf.umd.min.js", "./lib/jspdf.plugin.autotable.min.js",
  "./lib/exceljs.min.js", "./icons/cpc_logo.png",
  "./icons/icon-192.png", "./icons/icon-512.png", "./icons/maskable-512.png", "./icons/apple-touch-icon.png",
  "./icons/favicon-32.png", "./icons/chev_down.png"];

self.addEventListener("install", (e) => {
  // cache: "reload" skips the browser's own HTTP cache, which holds GitHub Pages files for 10 minutes: without it a new
  // release is not picked up until that time is up, however often the page is reloaded.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: "reload" })))).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;     // Supabase: network only
  // app files: use the network when there is signal (so updates arrive), the cache when there is not
  e.respondWith(fetch(e.request, { cache: "no-cache" }).then((r) => {       // no-cache: ask the server every time (a 304 keeps it cheap), so an update arrives at once
    if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then((r) => r || caches.match("./index.html"))));
});

// an alert notification was tapped: open CPC-DIN on the Alerts screen
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((cs) => {
    const c = cs.find((x) => x.url.startsWith(self.registration.scope));
    if (c) { c.focus(); return c.navigate ? c.navigate(self.registration.scope + "index.html#alerts") : null; }
    return self.clients.openWindow("./index.html#alerts");
  }));
});
