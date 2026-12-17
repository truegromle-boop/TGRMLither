const CACHE_PREFIX = "tgrmlither-";
const CACHE = "tgrmlither-v23";
const ASSETS = ["./", "./index.html", "./processing-worker.js", "./animation-engine.js", "./gif-encoder.js", "./manifest.webmanifest", "./icon.svg"];

function inScope(url) {
  return url.origin === self.location.origin && url.href.startsWith(self.registration.scope);
}

function appAssetPath(url) {
  return ASSETS.some(asset => new URL(asset, self.registration.scope).pathname === url.pathname);
}

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE).map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", event => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (!inScope(url)) return;

  const navigation = request.mode === "navigate";
  if (!navigation && !appAssetPath(url)) return;

  // Network-first for the app shell and runtime assets: online users immediately get the new
  // index/worker/engine matching a release; the versioned cache remains the offline fallback.
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try {
      const response = await fetch(request, { cache: "no-store" });
      if (response.ok && response.type === "basic") {
        try { await cache.put(navigation ? new URL("./index.html", self.registration.scope).href : request, response.clone()); } catch (error) { /* A cache failure must not block the app. */ }
      }
      return response;
    } catch (error) {
      const cached = await cache.match(navigation ? new URL("./index.html", self.registration.scope).href : request);
      if (cached) return cached;
      if (navigation) {
        return new Response("TGRMLither is offline and no cached app copy is available.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" }
        });
      }
      throw error;
    }
  })());
});
