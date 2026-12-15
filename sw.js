// Minimal service worker: lets the phone install the app; always uses the network for fresh results.
self.addEventListener("install", e => self.skipWaiting());
self.addEventListener("activate", e => self.clients.claim());
self.addEventListener("fetch", () => {});
