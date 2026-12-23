import { useEffect, useRef, useState } from "react";
import { formatClock } from "@little-chef/shared";
import { api, onAuthChange, signIn } from "./api";
import { syncRecipes } from "./store";
import { match, navigate, usePath } from "./router";
import { Icon, Overlays } from "./ui";
import type { IconName } from "./icons";
import { left, useNow, useTimers } from "./timers";
import { RecipeList } from "./screens/RecipeList";
import { RecipePage } from "./screens/RecipePage";
import { CookMode } from "./screens/CookMode";
import { Versions } from "./screens/Versions";
import { EditScreen } from "./screens/Edit";
import { LinkScreen, ManualScreen, ScreenshotsScreen } from "./screens/Add";
import { ImportScreen } from "./screens/Imports";
import { ChefChatScreen, ChefHome } from "./screens/Chef";
import { Later } from "./screens/Later";
import { PantryScreen } from "./screens/Pantry";
import { PantrySetup } from "./screens/PantrySetup";
import { UsedUp } from "./screens/UsedUp";

const TABS: Array<[string, string, IconName]> = [
  ["/", "Recipes", "menu_book"],
  ["/pantry", "Pantry", "kitchen"],
  ["/chef", "Chef", "chat_bubble"],
  ["/journal", "Journal", "photo_camera"],
];

function route(path: string) {
  let m: Record<string, string> | null;
  if (path === "/") return { el: <RecipeList />, tab: "/" };
  if ((m = match("/r/:id", path))) return { el: <RecipePage key={m.id} id={m.id!} />, tab: "/" };
  if ((m = match("/r/:id/cook", path))) return { el: <CookMode id={m.id!} />, tab: null };
  if ((m = match("/r/:id/versions", path))) return { el: <Versions id={m.id!} />, tab: "/" };
  if ((m = match("/r/:id/edit", path))) return { el: <EditScreen id={m.id!} />, tab: null };
  if ((m = match("/imports/:id", path))) return { el: <ImportScreen key={m.id} id={m.id!} />, tab: null };
  if (path === "/add/shots") return { el: <ScreenshotsScreen />, tab: null };
  if (path === "/add/link") return { el: <LinkScreen />, tab: null };
  if (path === "/add/manual") return { el: <ManualScreen />, tab: null };
  if ((m = match("/r/:id/used", path))) return { el: <UsedUp id={m.id!} />, tab: null };
  if (path === "/pantry") return { el: <PantryScreen seg="pantry" />, tab: "/pantry" };
  if (path === "/pantry/list") return { el: <PantryScreen seg="list" />, tab: "/pantry" };
  if (path === "/pantry/setup") return { el: <PantrySetup />, tab: null };
  if (path === "/chef") return { el: <ChefHome key="home" />, tab: "/chef" };
  if ((m = match("/chef/r/:id", path))) return { el: <ChefHome key={m.id} recipeId={m.id!} />, tab: "/chef" };
  if ((m = match("/chef/c/:id", path))) return { el: <ChefChatScreen key={m.id} id={m.id!} />, tab: "/chef" };
  if (path === "/journal") return { el: <Later title="Journal" icon="photo_camera" text="Your cook log with photo feedback arrives in a later phase." />, tab: "/journal" };
  return { el: <RecipeList />, tab: "/" };
}

export function App() {
  const path = usePath();
  const { el, tab } = route(path);
  const main = useRef<HTMLElement>(null);
  const [expired, setExpired] = useState(false);
  const [offline, setOffline] = useState(!navigator.onLine);
  const [backupStale, setBackupStale] = useState(false);

  useEffect(() => {
    const off = onAuthChange(setExpired);
    return () => void off();
  }, []);
  useEffect(() => {
    const sync = () => {
      if (navigator.onLine) void syncRecipes().catch(() => {});
    };
    sync();
    api.health().then((h) => setBackupStale(h.backupStale), () => {});
    const on = () => (setOffline(false), sync());
    const off = () => setOffline(true);
    const vis = () => document.visibilityState === "visible" && sync();
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    document.addEventListener("visibilitychange", vis);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      document.removeEventListener("visibilitychange", vis);
    };
  }, []);

  // New screen, start at the top.
  useEffect(() => {
    main.current?.scrollTo(0, 0);
  }, [path]);

  return (
    <div id="app">
      <main id="main" ref={main}>
        {expired && (
          <button className="banner r" style={{ width: "calc(100% - 32px)", marginTop: 8, textAlign: "left" }} onClick={signIn}>
            <Icon name="lock" />
            <span className="grow">Sign-in expired. Tap to sign in again; your recipes still work offline.</span>
          </button>
        )}
        {offline && (
          <div className="banner w" style={{ marginTop: 8 }}>
            <Icon name="cloud_off" />
            <span>Offline. Recipes, cook mode, pantry and the list still work.</span>
          </div>
        )}
        {backupStale && path === "/" && !offline && (
          <div className="banner w" style={{ marginTop: 8 }}>
            <Icon name="warning" />
            <span>No backup in the last two days. Check the Mac mini.</span>
          </div>
        )}
        {el}
      </main>
      {!path.endsWith("/cook") && <MiniTimers withNav={!!tab} raised={tab === "/chef"} />}
      {tab && (
        <nav className="nav" aria-label="Sections">
          {TABS.map(([to, label, icon]) => (
            <button key={to} className={tab === to ? "on" : ""} onClick={() => navigate(to)} aria-current={tab === to ? "page" : undefined}>
              <span className="pill">
                <Icon name={icon} />
              </span>
              {label}
            </button>
          ))}
        </nav>
      )}
      <Overlays />
    </div>
  );
}

/** Running timers stay visible outside cook mode; tap to go back to the stove. */
function MiniTimers({ withNav, raised }: { withNav: boolean; raised: boolean }) {
  const timers = useTimers();
  const now = useNow(timers.length > 0);
  if (!timers.length) return null;
  const list = [...timers].sort((a, b) => left(a, now) - left(b, now)).slice(0, 2);
  return (
    <div className={`minitimers ${withNav ? "" : "nonav"} ${raised ? "raised" : ""}`}>
      {list.map((t) => (
        <button key={t.id} className={t.rang ? "rang" : ""} onClick={() => t.recipeId && navigate(`/r/${t.recipeId}/cook`)} aria-label={`${t.label} timer`}>
          <Icon name={t.rang ? "notifications_active" : "timer"} />
          {t.rang ? "Done" : formatClock(left(t, now))}
        </button>
      ))}
    </div>
  );
}
