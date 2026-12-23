import { registerSW } from "virtual:pwa-register";

/**
 * Keep the installed app current. An iPhone Home Screen app is rarely closed,
 * so it doesn't look for a new version on its own: check whenever the app comes
 * to the front and every 30 minutes. A new service worker takes over at once
 * (sw.ts) and the page reloads into the new version, but never in the middle
 * of cooking, editing or a chat: there it waits until the app goes to the background.
 */
const BUSY = [/\/cook$/, /\/edit$/, /^\/add\//, /^\/imports\//, /^\/pantry\/setup$/, /\/used$/, /^\/chef(\/|$)/];

export function startUpdates() {
  registerSW({
    immediate: true,
    onRegisteredSW(_url, reg) {
      if (!reg) return;
      const check = () => {
        if (navigator.onLine) void reg.update().catch(() => {});
      };
      document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
      setInterval(check, 30 * 60_000);
    },
    onNeedReload() {
      const busy = () => BUSY.some((re) => re.test(location.pathname));
      if (!busy() || document.visibilityState === "hidden") return location.reload();
      const later = () => {
        if (document.visibilityState === "hidden" || !busy()) {
          document.removeEventListener("visibilitychange", later);
          window.removeEventListener("popstate", later);
          location.reload();
        }
      };
      document.addEventListener("visibilitychange", later);
      window.addEventListener("popstate", later);
    },
  });
}
