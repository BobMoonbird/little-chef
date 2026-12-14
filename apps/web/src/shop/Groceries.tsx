import { useEffect, useState } from "react";
import { signIn } from "../api";
import { act, syncKitchen, useKitchen, useSyncStatus } from "../kitchen";
import { Icon, Overlays, Spinner } from "../ui";
import { AddToList, ShoppingList } from "../screens/ShoppingList";

const ago = (t: number | null, now: number) => {
  if (!t) return "not synced yet";
  const m = Math.round((now - t) / 60000);
  return m < 1 ? "synced" : m < 60 ? `synced ${m} min ago` : `synced ${Math.round(m / 60)} h ago`;
};

/** The shopping list, opened straight from the Home Screen. Ticks work with no signal. */
export function Groceries() {
  const s = useKitchen();
  const st = useSyncStatus();
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  const open = s ? Object.values(s.shop).filter((i) => !i.done).length : 0;
  const bought = s ? Object.values(s.shop).filter((i) => i.done).length : 0;

  return (
    <div id="app">
      <main id="main">
        <div className="gtop">
          <h1>Groceries{open ? <span className="mut" style={{ fontWeight: 500 }}> · {open}</span> : null}</h1>
          {bought > 0 && !open && (
            <button className="btn x" onClick={() => void act({ t: "shop.clearDone" })}>
              Clear
            </button>
          )}
          <button className="ib" aria-label="Sync now" onClick={() => void syncKitchen()}>
            <Icon name={st.syncing ? "sync" : st.online ? "cloud_done" : "cloud_off"} />
          </button>
        </div>
        {st.authExpired ? (
          <button className="status off" style={{ width: "calc(100% - 32px)" }} onClick={signIn}>
            <Icon name="lock" />
            Sign in again to sync. Ticks are kept on this phone.
          </button>
        ) : !st.online ? (
          <div className="status off">
            <Icon name="cloud_off" />
            Offline{st.pending ? ` · ${st.pending} change${st.pending > 1 ? "s" : ""} saved on this phone` : " · changes are saved on this phone"}
          </div>
        ) : st.pending ? (
          <div className="status">
            <Icon name="sync" />
            Sending {st.pending}…
          </div>
        ) : (
          <div className="status">
            <Icon name="cloud_done" />
            {ago(st.syncedAt, now)}
          </div>
        )}
        {s ? <ShoppingList s={s} big /> : <Spinner />}
        {s && <AddToList s={s} />}
      </main>
      <Overlays />
    </div>
  );
}
