/*
 * DSH-05: service worker of the dashboard (/app), registered from Settings → Notifications when someone
 * turns on push in their browser. Only shows push notifications and opens their link on tap; it caches
 * nothing (the dashboard is online-only).
 */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

self.addEventListener("push", (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: "New notification", body: event.data ? event.data.text() : "" }; }
  event.waitUntil(self.registration.showNotification(data.title || "Notification", {
    body: data.body || "", tag: data.tag, icon: "/favicon.png", badge: "/favicon.png", data: { url: data.url || "/app" },
  }));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = (event.notification.data && event.notification.data.url) || "/app";
  // Only links inside this site.
  const url = new URL(raw, self.location.origin);
  const target = url.origin === self.location.origin ? url.href : `${self.location.origin}/app`;
  event.waitUntil((async () => {
    const open = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const client of open) {
      if (client.url.startsWith(`${self.location.origin}/app`) && "focus" in client) {
        await client.focus();
        if ("navigate" in client) await client.navigate(target);
        return;
      }
    }
    await self.clients.openWindow(target);
  })());
});
