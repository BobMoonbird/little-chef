import { useState } from "react";
import { signIn } from "../api";
import { act, syncKitchen, useKitchen, useSyncStatus } from "../kitchen";
import { Icon, Overlays, Spinner } from "../ui";
import { AddToList, ShoppingList } from "../screens/ShoppingList";

const DETAILS = "lc.groc.details";

/** The shopping list, opened straight from the Home Screen. Ticks work with no signal. */
export function Groceries() {
  const s = useKitchen();
  const st = useSyncStatus();
  const [details, setDetails] = useState(localStorage.getItem(DETAILS) === "1");
  const open = s ? Object.values(s.shop).filter((i) => !i.done).length : 0;
  const bought = s ? Object.values(s.shop).filter((i) => i.done).length : 0;
  const toggleDetails = () => {
    localStorage.setItem(DETAILS, details ? "0" : "1");
    setDetails(!details);
  };

  return (
    <div id="app">
      <main id="main">
        <div className="gtop">
          <h1>Groceries</h1>
          {bought > 0 && !open && (
            <button className="btn x" onClick={() => void act({ t: "shop.clearDone" })}>
              Clear
            </button>
          )}
          <button className={`ib ${details ? "on" : ""}`} aria-label="Show amounts and recipes" aria-pressed={details} onClick={toggleDetails}>
            <Icon name="description" />
          </button>
          <button className="ib" aria-label="Sync now" onClick={() => void syncKitchen()}>
            <Icon name={!st.online ? "cloud_off" : st.syncing || st.pending ? "sync" : "cloud_done"} />
          </button>
        </div>
        {st.authExpired && (
          <button className="status off" style={{ width: "calc(100% - 32px)" }} onClick={signIn}>
            <Icon name="lock" />
            Sign in again to sync. Ticks are kept on this phone.
          </button>
        )}
        {s ? <ShoppingList s={s} big details={details} /> : <Spinner />}
        {s && <AddToList s={s} />}
      </main>
      <Overlays />
    </div>
  );
}
