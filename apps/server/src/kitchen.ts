import { type KitchenState, type Op, applyOps, emptyKitchen, prune } from "@little-chef/shared";
import type { DB } from "./db";

/** Read the whole kitchen: a few hundred rows at most for one cook. */
export function loadKitchen(db: DB): KitchenState {
  const s = emptyKitchen();
  for (const r of db.prepare("SELECT json FROM pantry_items").all() as Array<{ json: string }>) {
    const p = JSON.parse(r.json);
    s.pantry[p.key] = p;
  }
  for (const r of db.prepare("SELECT json FROM shop_items").all() as Array<{ json: string }>) {
    const i = JSON.parse(r.json);
    s.shop[i.id] = i;
  }
  for (const r of db.prepare("SELECT json FROM week_plan").all() as Array<{ json: string }>) {
    const w = JSON.parse(r.json);
    s.week[w.recipeId] = w;
  }
  const meta = db.prepare("SELECT key, json FROM kitchen_meta").all() as Array<{ key: string; json: string }>;
  for (const m of meta) {
    if (m.key === "settings") s.settings = { ...s.settings, ...JSON.parse(m.json) };
    if (m.key === "gone") s.gone = JSON.parse(m.json);
  }
  return s;
}

function save(db: DB, s: KitchenState): void {
  db.exec("DELETE FROM pantry_items; DELETE FROM shop_items; DELETE FROM week_plan;");
  const p = db.prepare("INSERT INTO pantry_items (key, json) VALUES (?, ?)");
  for (const it of Object.values(s.pantry)) p.run(it.key, JSON.stringify(it));
  const sh = db.prepare("INSERT INTO shop_items (id, json) VALUES (?, ?)");
  for (const it of Object.values(s.shop)) sh.run(it.id, JSON.stringify(it));
  const w = db.prepare("INSERT INTO week_plan (recipe_id, json) VALUES (?, ?)");
  for (const it of Object.values(s.week)) w.run(it.recipeId, JSON.stringify(it));
  const m = db.prepare("INSERT INTO kitchen_meta (key, json) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET json = excluded.json");
  m.run("settings", JSON.stringify(s.settings));
  m.run("gone", JSON.stringify(s.gone));
}

/**
 * Apply a batch of ops from a phone and return the new state. Ops are sorted by
 * time so two phones' queues interleave sensibly; ones seen before are skipped.
 */
export function syncKitchen(db: DB, ops: Op[], now = Date.now()): { state: KitchenState; applied: string[] } {
  return db.transaction(() => {
    const seen = db.prepare("SELECT 1 FROM applied_ops WHERE op_id = ?");
    const fresh = ops.filter((o) => !seen.get(o.opId)).sort((a, b) => a.at - b.at);
    // A phone with a clock far in the future must not lock items forever.
    const clamped = fresh.map((o) => (o.at > now + 60_000 ? { ...o, at: now } : o));
    let state = loadKitchen(db);
    if (clamped.length) state = applyOps(state, clamped);
    state = prune(state, now);
    save(db, state);
    const mark = db.prepare("INSERT OR IGNORE INTO applied_ops (op_id, at) VALUES (?, ?)");
    for (const o of fresh) mark.run(o.opId, now);
    db.prepare("DELETE FROM applied_ops WHERE at < ?").run(now - 90 * 864e5);
    return { state, applied: ops.map((o) => o.opId) };
  })();
}
