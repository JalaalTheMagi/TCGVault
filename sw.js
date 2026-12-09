const CACHE="tcg-vault-shell-v13",CORE=["./","./index.html","./styles.css","./app.js","./diagnostics.js","./v13.js","./config.js","./manifest.webmanifest","./icon.svg"];
self.addEventListener("install",e=>e.waitUntil(caches.open(CACHE).then(c=>c.addAll(CORE)).then(()=>self.skipWaiting())));
self.addEventListener("activate",e=>e.waitUntil((async()=>{const keys=await caches.keys();await Promise.all(keys.filter(k=>k.startsWith("tcg-vault-shell-")&&k!==CACHE).map(k=>caches.delete(k)));await self.clients.claim()})()));
self.addEventListener("fetch",e=>{if(new URL(e.request.url).origin===location.origin)e.respondWith(caches.match(e.request).then(r=>r||fetch(e.request).then(v=>{if(v.ok)caches.open(CACHE).then(c=>c.put(e.request,v.clone()));return v})))});
