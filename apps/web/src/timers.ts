import { useEffect, useState, useSyncExternalStore } from "react";
import { api } from "./api";

/**
 * Cook-mode timers. Several run at once, each named, each adjustable. A timer is
 * stored as its end time, so it survives the app being closed; the server also
 * knows the end time and sends a push notification when it rings, which reaches a
 * locked phone.
 */
export interface Timer {
  id: string;
  label: string;
  recipeId: string | null;
  step: number | null;
  /** Epoch ms when it rings; null while paused. */
  endsAt: number | null;
  /** Seconds left while paused. */
  remaining: number;
  rang: boolean;
}

const KEY = "lc.timers";
let timers: Timer[] = load();
const subs = new Set<() => void>();

function load(): Timer[] {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "[]") as Timer[];
  } catch {
    return [];
  }
}

function commit(next: Timer[]) {
  timers = next;
  localStorage.setItem(KEY, JSON.stringify(timers));
  subs.forEach((s) => s());
}

export const left = (t: Timer, now = Date.now()) => (t.endsAt == null ? t.remaining : Math.max(0, (t.endsAt - now) / 1000));

function tellServer(t: Timer) {
  if (t.endsAt == null || t.rang) void api.deleteTimer(t.id).catch(() => {});
  else void api.putTimer({ id: t.id, label: t.label, endsAt: t.endsAt, recipeId: t.recipeId }).catch(() => {});
}

export function startTimer(opts: { label: string; seconds: number; recipeId: string | null; step: number | null }): Timer {
  const t: Timer = { id: crypto.randomUUID(), label: opts.label || "Timer", recipeId: opts.recipeId, step: opts.step, endsAt: Date.now() + opts.seconds * 1000, remaining: opts.seconds, rang: false };
  commit([...timers, t]);
  tellServer(t);
  return t;
}

function update(id: string, fn: (t: Timer) => Timer) {
  let changed: Timer | undefined;
  commit(timers.map((t) => (t.id === id ? (changed = fn(t)) : t)));
  if (changed) tellServer(changed);
}

export const addMinute = (id: string) =>
  update(id, (t) => (t.endsAt == null ? { ...t, remaining: t.remaining + 60 } : { ...t, endsAt: Math.max(Date.now(), t.endsAt) + 60_000, rang: false }));

export const togglePause = (id: string) =>
  update(id, (t) => (t.endsAt == null ? { ...t, endsAt: Date.now() + t.remaining * 1000 } : { ...t, remaining: left(t), endsAt: null }));

export function dismiss(id: string) {
  const t = timers.find((x) => x.id === id);
  commit(timers.filter((x) => x.id !== id));
  if (t) void api.deleteTimer(t.id).catch(() => {});
  if (!timers.some((x) => x.rang)) stopAlarm();
}

export function useTimers(): Timer[] {
  return useSyncExternalStore(
    (l) => {
      subs.add(l);
      return () => subs.delete(l);
    },
    () => timers,
  );
}

/** Re-render once a second while any timer runs. */
export function useNow(active: boolean): number {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!active) return;
    const h = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(h);
  }, [active]);
  return now;
}

// ---- ringing ----------------------------------------------------------------

let audio: AudioContext | null = null;
let alarm: ReturnType<typeof setInterval> | null = null;

/** Call from a tap so iOS lets the page play sound later. */
export function unlockAudio() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {
    /* no audio */
  }
}

function beep() {
  if (!audio) return;
  const o = audio.createOscillator();
  const g = audio.createGain();
  o.frequency.value = 880;
  g.gain.setValueAtTime(0.0001, audio.currentTime);
  g.gain.exponentialRampToValueAtTime(0.4, audio.currentTime + 0.02);
  g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.35);
  o.connect(g).connect(audio.destination);
  o.start();
  o.stop(audio.currentTime + 0.4);
}

function startAlarm() {
  if (alarm) return;
  beep();
  alarm = setInterval(beep, 700);
}
function stopAlarm() {
  if (alarm) clearInterval(alarm);
  alarm = null;
}

/** Runs for the app's lifetime: marks timers that reached zero and rings. */
export function startTimerWatch() {
  setInterval(() => {
    const now = Date.now();
    const due = timers.filter((t) => !t.rang && t.endsAt != null && t.endsAt <= now);
    if (due.length) {
      commit(timers.map((t) => (due.includes(t) ? { ...t, rang: true } : t)));
      startAlarm();
      navigator.vibrate?.([300, 100, 300]);
    }
  }, 500);
}

// ---- push ---------------------------------------------------------------------

/**
 * Ask once for notifications so timers ring when the phone is locked. Must be
 * called from a tap. On iPhone this only works in the app installed on the Home
 * Screen.
 */
export async function ensurePush(): Promise<"on" | "denied" | "unsupported"> {
  if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return "unsupported";
  const perm = Notification.permission === "default" ? await Notification.requestPermission() : Notification.permission;
  if (perm !== "granted") return "denied";
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) {
    const { key } = await api.pushKey();
    sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlB64(key) });
  }
  await api.subscribe(sub.toJSON());
  return "on";
}

function urlB64(s: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (s.length % 4)) % 4);
  const raw = atob((s + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}
