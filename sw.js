// 有网时取最新版，没网时用上次存下的版本
const CACHE = "six-tens-v2";
const FILES = ["./", "sync.js", "manifest.webmanifest", "icon-180.png", "icon-192.png", "icon-512.png"];
self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", (e) => { 
  e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k.startsWith("six-tens-") && k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
 });
self.addEventListener("fetch", (e) => {
  if (e.request.method !== "GET" || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const res = await fetch(e.request);
      if (res.ok) await cache.put(e.request, res.clone());
      return res;
    } catch (err) {
      const hit = await cache.match(e.request, { ignoreSearch: true });
      return hit || (e.request.mode === "navigate" && await cache.match("./")) || Response.error();
    }
  })());
});
