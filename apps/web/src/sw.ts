/// <reference lib="webworker" />
import { cleanupOutdatedCaches, createHandlerBoundToURL, precacheAndRoute } from "workbox-precaching";
import { NavigationRoute, registerRoute } from "workbox-routing";
import { CacheFirst, NetworkFirst } from "workbox-strategies";
import { ExpirationPlugin } from "workbox-expiration";

declare const self: ServiceWorkerGlobalScope;

// App shell: precached, so the app opens with no signal.
precacheAndRoute(self.__WB_MANIFEST);
cleanupOutdatedCaches();
// Groceries (/shop) is its own page so it opens straight to the list, offline too.
registerRoute(new NavigationRoute(createHandlerBoundToURL("/shop.html"), { allowlist: [/^\/shop(\/|$)/] }));
registerRoute(new NavigationRoute(createHandlerBoundToURL("/index.html"), { denylist: [/^\/api\//, /^\/media\//, /^\/health/, /^\/cdn-cgi\//, /^\/signin/, /^\/shop(\/|$)/] }));

// Recipe photos never change once saved.
registerRoute(
  ({ url }) => url.pathname.startsWith("/media/"),
  new CacheFirst({ cacheName: "media", plugins: [new ExpirationPlugin({ maxEntries: 2000, purgeOnQuotaError: true })] }),
);

// Icon font from Google Fonts.
registerRoute(({ url }) => url.origin === "https://fonts.googleapis.com", new NetworkFirst({ cacheName: "font-css", networkTimeoutSeconds: 3 }));
registerRoute(({ url }) => url.origin === "https://fonts.gstatic.com", new CacheFirst({ cacheName: "fonts", plugins: [new ExpirationPlugin({ maxEntries: 10 })] }));

// A new version takes over at once instead of waiting for every window to
// close, which an installed iPhone app almost never does. The page reloads
// into it (src/update.ts).
self.addEventListener("install", () => void self.skipWaiting());
self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim()));
self.addEventListener("message", (e) => {
  if (e.data?.type === "SKIP_WAITING") void self.skipWaiting();
});

// Timers ring through Web Push when the app is closed or the phone is locked.
self.addEventListener("push", (event) => {
  const data = (event.data?.json() ?? {}) as { title?: string; body?: string; id?: string; recipeId?: string | null };
  event.waitUntil(
    self.registration.showNotification(data.title ?? "Cheff Guy", {
      body: data.body ?? "",
      tag: data.id,
      icon: "/icon-192.png",
      data: { url: data.recipeId ? `/r/${data.recipeId}/cook` : "/" },
      requireInteraction: true,
    } as NotificationOptions),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const url = (event.notification.data as { url?: string } | undefined)?.url ?? "/";
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
      const win = wins[0];
      if (win) {
        await win.focus();
        if ("navigate" in win) await (win as WindowClient).navigate(url).catch(() => {});
        return;
      }
      await self.clients.openWindow(url);
    })(),
  );
});
