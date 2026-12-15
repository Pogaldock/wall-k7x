// Service worker: makes the app installable, and always asks GitHub for the newest version of the app's own files
// (GitHub Pages tells browsers to cache for 10 minutes, which would make updates show up late).
self.addEventListener("install", e => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;   // images and APIs: untouched
  e.respondWith(fetch(e.request, { cache: "no-store" }).catch(() => caches.match(e.request)));
});
