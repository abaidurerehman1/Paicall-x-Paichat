/*
 * OPS-05: service worker of the staff app (/s/<token>), registered with that link as its scope.
 *  - Offline: pages and app files are served from the cache when there is no signal, and the
 *    staff member's task data falls back to the last copy (network first, then cache). What they
 *    do offline is queued by the page itself (IndexedDB) and sent when the signal returns.
 *  - Push notifications: shown with the task; a tap opens it in their app.
 */
const CACHE = "staff-app-v1";

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    for (const key of await caches.keys()) if (key !== CACHE) await caches.delete(key);
    await self.clients.claim();
  })());
});

async function networkFirst(request) {
  const cache = await caches.open(CACHE);
  try {
    const response = await fetch(request);
    if (response.ok) cache.put(request, response.clone());
    return response;
  } catch (e) {
    const cached = await cache.match(request, { ignoreVary: true });
    if (cached) return cached;
    throw e;
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return; // writes go through the page's queue
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  const isAppData = url.pathname.startsWith("/api/public/staff-app/");
  const isPage = request.mode === "navigate";
  const isAsset = url.pathname.startsWith("/assets/") || url.pathname.startsWith("/src/") || url.pathname.startsWith("/@") || url.pathname.startsWith("/node_modules/") || url.pathname === "/favicon.png";
  if (isAppData || isPage || isAsset) event.respondWith(networkFirst(request));
});

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: "New update", body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(data.title || "Tasks", {
    body: data.body || "", tag: data.tag, renotify: Boolean(data.tag), icon: "/favicon.png", badge: "/favicon.png",
    data: { url: data.url || "" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data && event.notification.data.url ? event.notification.data.url : "", self.registration.scope).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const w of windows) {
      if (w.url.startsWith(self.registration.scope)) {
        await w.focus();
        return w.navigate(target);
      }
    }
    return self.clients.openWindow(target);
  })());
});
