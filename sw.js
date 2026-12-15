// Service worker: makes the app installable, and always fetches the app's own files fresh from GitHub
// (GitHub Pages lets browsers cache for 10 minutes, which made updates show up late).
self.addEventListener("install", e => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || e.request.method !== "GET") return;   // images and APIs: untouched
  // a fresh request by URL (navigation requests can't be re-sent with new cache settings)
  e.respondWith(fetch(u.href, { cache: "no-store", credentials: "same-origin" }).catch(() => fetch(e.request)));
});
