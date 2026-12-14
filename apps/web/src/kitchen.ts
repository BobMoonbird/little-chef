import Dexie, { type EntityTable } from "dexie";
import { useLiveQuery } from "dexie-react-hooks";
import { useSyncExternalStore } from "react";
import { type KitchenState, type Op, type OpInput, type SyncResponse, applyOps, emptyKitchen } from "@little-chef/shared";
import { ApiError, api } from "./api";

/**
 * Pantry, shopping list and week plan on the phone. Works with no signal:
 *
 *   view = last state from the server + ops still queued on this phone
 *
 * Every change goes into the outbox and shows at once. A sync sends the outbox,
 * the server applies it with the same reducer and answers with the whole state,
 * and the sent ops leave the outbox. The main app and Groceries each keep their
 * own copy (iOS gives each home-screen app its own storage) and meet on the server.
 */
interface Meta {
  key: string;
  state: KitchenState;
  syncedAt: number;
}
interface Queued {
  seq?: number;
  op: Op;
}

class KitchenDb extends Dexie {
  meta!: EntityTable<Meta, "key">;
  outbox!: EntityTable<Queued, "seq">;
  constructor() {
    super("little-chef-kitchen");
    this.version(1).stores({ meta: "key", outbox: "++seq" });
  }
}
const kdb = new KitchenDb();

/** The kitchen as this phone sees it; undefined while IndexedDB opens. */
export function useKitchen(): KitchenState | undefined {
  return useLiveQuery(kitchenNow, []);
}

/** The kitchen right now, outside React. */
export async function kitchenNow(): Promise<KitchenState> {
  const [base, queued] = await Promise.all([kdb.meta.get("base"), kdb.outbox.orderBy("seq").toArray()]);
  return applyOps(base?.state ?? emptyKitchen(), queued.map((q) => q.op));
}

/** Make a change. It shows at once and syncs when it can. */
export async function act(...inputs: OpInput[]): Promise<void> {
  const at = Date.now();
  await kdb.outbox.bulkAdd(inputs.map((o, i) => ({ op: { ...o, opId: crypto.randomUUID(), at: at + i } as Op })));
  scheduleSync(400);
}

// ---- sync status --------------------------------------------------------------

export interface SyncStatus {
  online: boolean;
  pending: number;
  syncing: boolean;
  syncedAt: number | null;
  authExpired: boolean;
}
let status: SyncStatus = { online: navigator.onLine, pending: 0, syncing: false, syncedAt: null, authExpired: false };
const subs = new Set<() => void>();
const setStatus = (p: Partial<SyncStatus>) => {
  status = { ...status, ...p };
  subs.forEach((s) => s());
};
export const useSyncStatus = () =>
  useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => status,
  );

void (async () => {
  setStatus({ pending: await kdb.outbox.count(), syncedAt: (await kdb.meta.get("base"))?.syncedAt ?? null });
})();
kdb.outbox.hook("creating", () => void Promise.resolve().then(async () => setStatus({ pending: await kdb.outbox.count() })));

let timer: ReturnType<typeof setTimeout> | undefined;
function scheduleSync(ms: number) {
  clearTimeout(timer);
  timer = setTimeout(() => void syncKitchen(), ms);
}

let running: Promise<void> | null = null;
export function syncKitchen(): Promise<void> {
  running ??= (async () => {
    setStatus({ syncing: true });
    try {
      const queued = await kdb.outbox.orderBy("seq").toArray();
      const res: SyncResponse = queued.length ? await api.kitchenSync(queued.map((q) => q.op)) : await api.kitchen();
      await kdb.transaction("rw", kdb.meta, kdb.outbox, async () => {
        await kdb.meta.put({ key: "base", state: res.state, syncedAt: Date.now() });
        await kdb.outbox.bulkDelete(queued.map((q) => q.seq!));
      });
      setStatus({ online: true, syncedAt: Date.now(), authExpired: false });
    } catch (e) {
      // Offline or signed out: the queue stays on the phone for the next try.
      setStatus({ online: e instanceof ApiError && e.status !== 0, authExpired: e instanceof ApiError && e.status === 401 });
    } finally {
      setStatus({ syncing: false, pending: await kdb.outbox.count() });
      running = null;
    }
    if (status.pending && status.online) scheduleSync(1500); // changes made while the request was out
  })();
  return running;
}

/** Sync on open, when the signal comes back, when the app comes to the front, and every minute while open. */
export function startKitchenSync() {
  void syncKitchen();
  window.addEventListener("online", () => (setStatus({ online: true }), void syncKitchen()));
  window.addEventListener("offline", () => setStatus({ online: false }));
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && void syncKitchen());
  setInterval(() => document.visibilityState === "visible" && void syncKitchen(), 60_000);
}
