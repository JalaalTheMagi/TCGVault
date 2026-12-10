const CACHE = "tcg-vault-shell-v16.1";
const CORE = ["./", "./index.html", "./styles.css", "./app.js?v=16.1", "./v14.js", "./v16.js?v=16.1", "./config.js", "./manifest.webmanifest", "./icon.svg"];
self.addEventListener("install", event => { event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(CORE))); self.skipWaiting(); });
self.addEventListener("activate", event => { event.waitUntil((async () => { const keys = await caches.keys(); await Promise.all(keys.filter(key => key.startsWith("tcg-vault-shell-") && key !== CACHE).map(key => caches.delete(key))); await self.clients.claim(); })()); });
self.addEventListener("fetch", event => { if (new URL(event.request.url).origin !== location.origin) return; event.respondWith(caches.match(event.request).then(cached => cached || fetch(event.request).then(response => { if (response && response.ok) caches.open(CACHE).then(cache => cache.put(event.request, response.clone())); return response; }))); });
