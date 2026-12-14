import { useEffect, useState } from "react";
import type { Recipe } from "@little-chef/shared";
import { cToF, formatClock, formatShort } from "@little-chef/shared";
import { api } from "../api";
import { putRecipe, useRecipe } from "../store";
import { back, navigate } from "../router";
import { act, kitchenNow } from "../kitchen";
import { usedItems } from "./UsedUp";
import { Empty, Icon, Spinner, Thumb, TopBar, closeSheet, openSheet, toast, viewImages } from "../ui";
import { addMinute, dismiss, ensurePush, left, startTimer, togglePause, unlockAudio, useNow, useTimers } from "../timers";
import { Ingredients, unitSystem, useServings } from "./RecipePage";

/** Keep the screen on while cooking. */
function useWakeLock() {
  useEffect(() => {
    let lock: WakeLockSentinel | null = null;
    let stopped = false;
    const get = async () => {
      try {
        if (!stopped && document.visibilityState === "visible") lock = await navigator.wakeLock?.request("screen");
      } catch {
        /* not allowed right now; retried when the page is visible again */
      }
    };
    void get();
    const onVis = () => void get();
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", onVis);
      void lock?.release();
    };
  }, []);
}

const doneKey = (id: string) => `lc.done.${id}`;

export function CookMode({ id }: { id: string }) {
  const r = useRecipe(id);
  const { servings, factor } = useServings(r);
  const [done, setDone] = useState<Set<number>>(() => new Set(JSON.parse(sessionStorage.getItem(doneKey(id)) ?? "[]") as number[]));
  const timers = useTimers();
  useWakeLock();

  useEffect(() => {
    sessionStorage.setItem(doneKey(id), JSON.stringify([...done]));
  }, [done, id]);

  if (r === undefined) return <Spinner />;
  if (r === null)
    return (
      <>
        <TopBar />
        <Empty icon="menu_book">This recipe is not on this phone.</Empty>
      </>
    );

  const system = unitSystem();
  const next = r.body.steps.findIndex((_, i) => !done.has(i));
  const toggle = (i: number) => {
    const s = new Set(done);
    if (s.has(i)) s.delete(i);
    else s.add(i);
    setDone(s);
  };

  const finish = async () => {
    try {
      await putRecipe(await api.cooked(r.id));
    } catch {
      /* offline: still finish */
    }
    sessionStorage.removeItem(doneKey(id));
    for (const t of timers.filter((t) => t.recipeId === r.id)) dismiss(t.id);
    toast("Nice. Logged as cooked today.");
    const k = await kitchenNow();
    if (k?.week[r.id]) void act({ t: "week.del", recipeId: r.id });
    if (k && usedItems(k, r).length) navigate(`/r/${r.id}/used`, { replace: true });
    else back(`/r/${r.id}`);
  };

  return (
    <>
      <div className="top">
        <button className="ib" onClick={() => back(`/r/${r.id}`)} aria-label="Leave cook mode">
          <Icon name="close" />
        </button>
        <h2>{r.body.title}</h2>
        <button
          className="ib"
          aria-label="New timer"
          onClick={() => {
            unlockAudio();
            openSheet(<TimerSheet recipe={r} step={null} />);
          }}
        >
          <Icon name="more_time" />
        </button>
      </div>
      <TimerTray />
      <div className="pad" style={{ paddingBottom: 8 }}>
        <button
          className="chip"
          onClick={() =>
            openSheet(
              <>
                <h3>Ingredients{servings ? ` for ${servings}` : ""}</h3>
                <Ingredients r={r} factor={factor} system={system} />
              </>,
            )
          }
        >
          <Icon name="list" />
          Ingredients{servings ? ` for ${servings}` : ""}
        </button>
      </div>
      {r.notes.length > 0 && (
        <div className="pad" style={{ paddingBottom: 8 }}>
          {r.notes.map((n) => (
            <div className="note" key={n.id}>
              <Icon name="push_pin" />
              <span>{n.text}</span>
            </div>
          ))}
        </div>
      )}
      {r.body.steps.map((s, i) => {
        const dn = done.has(i);
        const sec = r.timerPrefs[String(i)] ?? s.durationSec;
        const running = timers.find((t) => t.recipeId === r.id && t.step === i && !t.rang);
        return (
          <div key={i} className={`cookstep ${dn ? "done" : ""} ${i === next ? "next" : ""}`}>
            <button className="check" onClick={() => toggle(i)} aria-label={dn ? `Step ${i + 1} not done` : `Mark step ${i + 1} done`} aria-pressed={dn}>
              {dn && <Icon name="check" />}
            </button>
            <div className="grow">
              <h4>
                {i + 1}. {s.title}
              </h4>
              <p>{s.text}</p>
              {s.critical && (
                <div className="crit">
                  <Icon name="priority_high" />
                  {s.critical}
                </div>
              )}
              {s.imageIds.map((img) => (
                <button key={img} className="src" onClick={() => viewImages(s.imageIds)}>
                  <Thumb id={img} />
                  <span className="tag">From source</span>
                </button>
              ))}
              <div>
                {sec ? (
                  <button
                    className={`tchip ${running ? "run" : ""}`}
                    onClick={() => {
                      unlockAudio();
                      openSheet(<TimerSheet recipe={r} step={i} />);
                    }}
                  >
                    <Icon name="timer" />
                    {running ? "Running" : formatShort(sec)}
                  </button>
                ) : null}
                {s.temperatureC != null && (
                  <span className="tchip static">
                    <Icon name="thermostat" />
                    {system === "us" ? `${cToF(s.temperatureC)} °F` : `${s.temperatureC} °C`}
                  </span>
                )}
              </div>
            </div>
          </div>
        );
      })}
      <div style={{ height: 16 }} />
      <div className="bar">
        <button className="btn f grow" onClick={finish}>
          <Icon name="check_circle" />
          Finish cooking
        </button>
      </div>
    </>
  );
}

/** Running timers, soonest first. */
export function TimerTray() {
  const timers = useTimers();
  const now = useNow(timers.length > 0);
  const [pushHint, setPushHint] = useState(() => "Notification" in window && Notification.permission === "default");
  if (!timers.length) return null;
  const list = [...timers].sort((a, b) => Number(b.rang) - Number(a.rang) || left(a, now) - left(b, now));
  return (
    <div className="ttray">
      {list.map((t) => (
        <div key={t.id} className={`trow ${t.rang ? "rang" : ""} ${t.endsAt == null ? "pa" : ""}`}>
          <Icon name={t.rang ? "notifications_active" : "timer"} fill />
          <div className="grow">
            <b>{t.rang ? "Done" : formatClock(left(t, now))}</b>
            <small>
              {t.label}
              {t.step != null ? ` · Step ${t.step + 1}` : ""}
            </small>
          </div>
          {!t.rang && (
            <>
              <button className="ib" onClick={() => addMinute(t.id)} aria-label={`Add a minute to ${t.label}`}>
                +1
              </button>
              <button className="ib" onClick={() => togglePause(t.id)} aria-label={t.endsAt == null ? `Resume ${t.label}` : `Pause ${t.label}`}>
                <Icon name={t.endsAt == null ? "play_arrow" : "pause"} />
              </button>
            </>
          )}
          <button className="ib" onClick={() => dismiss(t.id)} aria-label={`Dismiss ${t.label}`}>
            <Icon name="close" />
          </button>
        </div>
      ))}
      {pushHint ? (
        <button
          className="hint"
          onClick={async () => {
            const r = await ensurePush().catch(() => "unsupported" as const);
            setPushHint(false);
            toast(r === "on" ? "Timers will ring on the lock screen" : r === "denied" ? "Notifications are off in Settings" : "Add the app to your Home Screen for lock-screen alerts");
          }}
        >
          <Icon name="notifications" />
          Tap to ring on the lock screen too
        </button>
      ) : (
        <div className="hint">
          <Icon name="lock" />
          Rings on the lock screen too
        </div>
      )}
    </div>
  );
}

const QUICK = [30, 60, 90, 120, 300, 600];

export function TimerSheet({ recipe, step }: { recipe: Recipe | null; step: number | null }) {
  const s = step != null && recipe ? recipe.body.steps[step] : null;
  const base = s?.durationSec ?? 300;
  const pref = step != null && recipe ? recipe.timerPrefs[String(step)] : undefined;
  const [sec, setSec] = useState(pref ?? base);
  const [name, setName] = useState(s ? s.timerLabel ?? s.title ?? `Step ${step! + 1}` : "Timer");
  const [remember, setRemember] = useState(false);

  const start = async () => {
    startTimer({ label: name.trim() || "Timer", seconds: sec, recipeId: recipe?.id ?? null, step });
    closeSheet();
    toast(`${name || "Timer"} started, ${formatShort(sec)}`);
    if (remember && recipe && step != null) {
      void api
        .timerPref(recipe.id, step, sec === base ? null : sec)
        .then(putRecipe)
        .catch(() => toast("Couldn't save the time for next time"));
    }
    if ("Notification" in window && Notification.permission === "default") void ensurePush().catch(() => {});
  };

  return (
    <>
      <h3>{step != null ? `Step ${step + 1} timer` : "New timer"}</h3>
      <div className="field">
        <label htmlFor="tname">Name</label>
        <input id="tname" value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="row" style={{ justifyContent: "center", gap: 16, margin: "20px 0 4px" }}>
        <button className="round" onClick={() => setSec(Math.max(10, sec - 60))} aria-label="Minus 1 minute">
          −1
        </button>
        <div className="big" aria-live="polite">
          {formatClock(sec)}
        </div>
        <button className="round" onClick={() => setSec(sec + 60)} aria-label="Plus 1 minute">
          +1
        </button>
      </div>
      <p className="sm mut" style={{ textAlign: "center", margin: "0 0 14px" }}>
        {s?.durationSec ? `Recipe says ${formatShort(s.durationSec)}` : "Free timer"}
      </p>
      <div className="chips" style={{ padding: "0 0 14px", justifyContent: "center", flexWrap: "wrap" }}>
        {QUICK.map((x) => (
          <button key={x} className={`chip ${sec === x ? "on" : ""}`} onClick={() => setSec(x)}>
            {formatShort(x)}
          </button>
        ))}
      </div>
      {step != null && recipe && (
        <label className="row" style={{ padding: "8px 0 16px", gap: 12 }}>
          <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} style={{ width: 22, height: 22, accentColor: "var(--vio)" }} />
          <span>Remember {formatShort(sec)} for next time</span>
        </label>
      )}
      <button className="btn f" style={{ width: "100%" }} onClick={start}>
        Start {formatClock(sec)}
      </button>
    </>
  );
}
