import * as webpush from "web-push";
import type { TimerInput } from "@little-chef/shared";
import { config } from "./config";
import { type DB, getSetting, now, setSetting } from "./db";
import { log } from "./log";

/**
 * Cook-mode timers ring on the phone even when the app is in the background or
 * the phone is locked: the phone tells the server when each timer ends, and the
 * server sends a Web Push at that moment. iOS delivers Web Push to home-screen
 * web apps once you allow notifications.
 */

export function vapidPublicKey(db: DB): string {
  let pub = getSetting(db, "vapid_public");
  let priv = getSetting(db, "vapid_private");
  if (!pub || !priv) {
    const keys = webpush.generateVAPIDKeys();
    pub = keys.publicKey;
    priv = keys.privateKey;
    setSetting(db, "vapid_public", pub);
    setSetting(db, "vapid_private", priv);
  }
  webpush.setVapidDetails(config.push.subject, pub, priv);
  return pub;
}

export function saveSubscription(db: DB, sub: { endpoint: string; keys: { p256dh: string; auth: string } }) {
  db.prepare("INSERT INTO push_subscriptions (endpoint, keys_json, created_at) VALUES (?, ?, ?) ON CONFLICT(endpoint) DO UPDATE SET keys_json = excluded.keys_json").run(
    sub.endpoint,
    JSON.stringify(sub.keys),
    now(),
  );
}

export function upsertTimer(db: DB, t: TimerInput) {
  db.prepare(
    `INSERT INTO timers (id, label, ends_at, recipe_id, notified, created_at) VALUES (?, ?, ?, ?, 0, ?)
     ON CONFLICT(id) DO UPDATE SET label = excluded.label, ends_at = excluded.ends_at, notified = 0`,
  ).run(t.id, t.label, t.endsAt, t.recipeId, now());
}

export function deleteTimer(db: DB, id: string) {
  db.prepare("DELETE FROM timers WHERE id = ?").run(id);
}

async function sendAll(db: DB, payload: object) {
  const subs = db.prepare("SELECT endpoint, keys_json FROM push_subscriptions").all() as Array<{ endpoint: string; keys_json: string }>;
  await Promise.all(
    subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: JSON.parse(s.keys_json) }, JSON.stringify(payload), { TTL: 300, urgency: "high" });
      } catch (err) {
        const code = (err as { statusCode?: number }).statusCode;
        if (code === 404 || code === 410) db.prepare("DELETE FROM push_subscriptions WHERE endpoint = ?").run(s.endpoint);
        else log.warn("push failed", { code, err: String(err) });
      }
    }),
  );
}

/** Check every second for timers that have ended and ring them. */
export function startTimerLoop(db: DB) {
  vapidPublicKey(db);
  const tick = async () => {
    const due = db.prepare("SELECT * FROM timers WHERE notified = 0 AND ends_at <= ?").all(Date.now()) as Array<{ id: string; label: string; recipe_id: string | null }>;
    for (const t of due) {
      db.prepare("UPDATE timers SET notified = 1 WHERE id = ?").run(t.id);
      await sendAll(db, { kind: "timer", id: t.id, title: `${t.label} is done`, body: "Timer finished", recipeId: t.recipe_id });
    }
    // Forget timers that rang more than a day ago.
    db.prepare("DELETE FROM timers WHERE notified = 1 AND ends_at < ?").run(Date.now() - 86_400_000);
  };
  const handle = setInterval(() => void tick().catch((e) => log.error("timer loop", { err: String(e) })), 1000);
  handle.unref();
}
