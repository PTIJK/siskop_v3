const CACHE = "nexcoop-member-shell-v1";
const base = new URL("./", self.location.href).pathname;
self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll([base + "offline.html"])));
});
self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((key) => key.startsWith("nexcoop-member-shell-") && key !== CACHE).map((key) => caches.delete(key)))));
});
self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (event.request.mode !== "navigate" || url.origin !== self.location.origin || !url.pathname.startsWith("/anggota/")) return;
  event.respondWith(fetch(event.request).catch(() => caches.match(base + "offline.html")));
});
