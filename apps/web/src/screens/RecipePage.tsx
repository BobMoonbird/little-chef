import { useState } from "react";
import type { Ingredient, Recipe } from "@little-chef/shared";
import { cToF, formatAmount, formatShort, missingFor, toUS } from "@little-chef/shared";
import { api } from "../api";
import { putRecipe, removeRecipe, useRecipe } from "../store";
import { back, navigate } from "../router";
import { Empty, Icon, Spinner, Thumb, TopBar, closeSheet, openSheet, toast, viewImages } from "../ui";
import { act, useKitchen } from "../kitchen";
import { ShopForSheet } from "./Pantry";

/** Servings chosen on the recipe page carry into cook mode. */
const servingsKey = (id: string) => `lc.serv.${id}`;
export function useServings(r: Recipe | null | undefined) {
  const [s, setS] = useState<number | null>(() => (r ? Number(sessionStorage.getItem(servingsKey(r.id))) || null : null));
  const base = r?.body.servings ?? null;
  const current = s ?? base;
  const set = (n: number) => {
    if (!r) return;
    setS(n);
    sessionStorage.setItem(servingsKey(r.id), String(n));
  };
  return { servings: current, factor: base && current ? current / base : 1, set };
}

export const unitSystem = (): "metric" | "us" => (localStorage.getItem("lc.units") === "us" ? "us" : "metric");

export function amountText(i: Ingredient, factor: number, system: "metric" | "us"): string {
  const q = i.quantity == null ? null : i.quantity * factor;
  const qm = i.quantityMax == null ? null : i.quantityMax * factor;
  if (system === "us") {
    const a = toUS(q, i.unit);
    const b = toUS(qm, i.unit);
    return formatAmount(a.quantity, b.quantity, a.unit);
  }
  return formatAmount(q, qm, i.unit);
}

export function Ingredients({ r, factor, system }: { r: Recipe; factor: number; system: "metric" | "us" }) {
  let last: string | null = null;
  return (
    <>
      {r.body.ingredients.map((i, n) => {
        const head = i.group && i.group !== last ? i.group : null;
        last = i.group;
        return (
          <div key={n}>
            {head && <div className="grp">{head}</div>}
            <div className="ing">
              <span className="q">{amountText(i, factor, system)}</span>
              <span>
                {i.name}
                {i.prep && <span className="mut">, {i.prep}</span>}
                {i.optional && <span className="opt"> (optional)</span>}
              </span>
            </div>
          </div>
        );
      })}
    </>
  );
}

export function RecipePage({ id }: { id: string }) {
  const r = useRecipe(id);
  const { servings, factor, set } = useServings(r);
  const [system, setSystem] = useState(unitSystem());

  if (r === undefined) return <Spinner />;
  if (r === null)
    return (
      <>
        <TopBar />
        <Empty icon="menu_book">This recipe is not on this phone.</Empty>
      </>
    );

  const hero = r.heroImageId ?? null;
  const time = r.body.totalMin ?? r.body.activeMin;
  const jump = (sec: string) => document.getElementById(sec)?.scrollIntoView({ behavior: "smooth" });
  const toggleUnits = () => {
    const next: "metric" | "us" = system === "metric" ? "us" : "metric";
    localStorage.setItem("lc.units", next);
    setSystem(next);
  };

  return (
    <>
      <TopBar
        right={
          <>
            <button className="ib" aria-label="Versions" onClick={() => navigate(`/r/${id}/versions`)}>
              <Icon name="history" />
            </button>
            <button className="ib" aria-label="Edit" onClick={() => navigate(`/r/${id}/edit`)}>
              <Icon name="edit" />
            </button>
            <button className="ib" aria-label="More" onClick={() => openSheet(<MoreSheet r={r} />)}>
              <Icon name="more_vert" />
            </button>
          </>
        }
      />
      {hero && (
        <button className="hero" style={{ display: "block", width: "calc(100% - 32px)" }} onClick={() => viewImages([hero])}>
          <Thumb id={hero} thumb={false} />
          <span className="tag">From source</span>
        </button>
      )}
      <div className="rt">
        <h1>{r.body.title}</h1>
        <div className="meta">
          {time ? (
            <span>
              <Icon name="schedule" /> {formatShort(time * 60)}
            </span>
          ) : null}
          <button className="vpill" onClick={() => navigate(`/r/${id}/versions`)}>
            v{r.version.number}
          </button>
          {r.source.url ? (
            <a href={r.source.url} target="_blank" rel="noreferrer">
              <Icon name="link" /> {r.source.name ?? "Source"}
            </a>
          ) : r.sourceImageIds.length ? (
            <button className="row" style={{ gap: 4, color: "var(--mut)" }} onClick={() => viewImages(r.sourceImageIds)}>
              <Icon name="image" /> {r.source.name ?? "Screenshots"}
            </button>
          ) : null}
          <Stars r={r} />
        </div>
        <button className="btn f" style={{ width: "100%", marginBottom: 8 }} onClick={() => navigate(`/r/${id}/cook`)}>
          <Icon name="skillet" />
          Cook
        </button>
        <div className="row" style={{ marginBottom: 8 }}>
          <button className="btn o grow" onClick={() => navigate(`/chef/r/${id}`)}>
            <Icon name="chat_bubble" />
            Ask Chef
          </button>
          <PlanButton r={r} servings={servings} />
        </div>
        <MissingLine r={r} servings={servings} />
      </div>
      <div className="jump">
        <button className="chip" onClick={() => jump("ing")}>
          Ingredients
        </button>
        <button className="chip" onClick={() => jump("stp")}>
          Steps
        </button>
        <button className="chip" onClick={() => jump("nts")}>
          Notes
        </button>
      </div>
      <div className="sec" id="ing">
        <h3 className="row">
          <span className="grow">Ingredients</span>
          {servings != null && (
            <span className="stepper">
              <button onClick={() => set(Math.max(1, servings - 1))} aria-label="Fewer servings">
                <Icon name="remove" />
              </button>
              <span>{servings} serv.</span>
              <button onClick={() => set(servings + 1)} aria-label="More servings">
                <Icon name="add" />
              </button>
            </span>
          )}
        </h3>
        <Ingredients r={r} factor={factor} system={system} />
        <button className="chip" style={{ marginTop: 10 }} onClick={toggleUnits}>
          <Icon name="straighten" />
          {system === "metric" ? "Metric" : "US cups and ounces"}
        </button>
      </div>
      <div className="sec" id="stp">
        <h3>Steps</h3>
        {r.body.steps.map((s, i) => {
          const pref = r.timerPrefs[String(i)];
          const sec = pref ?? s.durationSec;
          return (
            <div className="step" key={i}>
              <span className="num">{i + 1}</span>
              <div className="grow">
                {s.title && <h4>{s.title}</h4>}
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
                {sec ? (
                  <span className="tchip static">
                    <Icon name="timer" />
                    {formatShort(sec)}
                  </span>
                ) : null}
                {s.temperatureC != null && (
                  <span className="tchip static">
                    <Icon name="thermostat" />
                    {system === "us" ? `${cToF(s.temperatureC)} °F` : `${s.temperatureC} °C`}
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <Notes r={r} />
      <div style={{ height: 40 }} />
    </>
  );
}

function Stars({ r }: { r: Recipe }) {
  const rate = async (n: number) => {
    try {
      await putRecipe(await api.rate(r.id, r.rating === n ? null : n));
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <span className="row" style={{ gap: 0 }} aria-label="Rating">
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} onClick={() => rate(n)} aria-label={`${n} stars`} style={{ color: "var(--vio)" }}>
          <Icon name="star" fill={(r.rating ?? 0) >= n} />
        </button>
      ))}
    </span>
  );
}

function Notes({ r }: { r: Recipe }) {
  const [text, setText] = useState("");
  const [adding, setAdding] = useState(false);
  const add = async () => {
    if (!text.trim()) return;
    try {
      await putRecipe(await api.addNote(r.id, text.trim()));
      setText("");
      setAdding(false);
    } catch (e) {
      toast((e as Error).message);
    }
  };
  const del = async (nid: string) => {
    try {
      await putRecipe(await api.deleteNote(r.id, nid));
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <div className="sec" id="nts">
      <h3>My notes</h3>
      {r.notes.map((n) => (
        <div className="note" key={n.id}>
          <Icon name="push_pin" />
          <span className="grow">{n.text}</span>
          <button className="ib" onClick={() => del(n.id)} aria-label="Delete note">
            <Icon name="close" />
          </button>
        </div>
      ))}
      {!r.notes.length && !adding && <p className="mut" style={{ marginTop: 0 }}>Lessons from your cooks get pinned here.</p>}
      {adding ? (
        <>
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} autoFocus placeholder="e.g. Take the pan off the heat before the cheese" />
          <div className="row" style={{ justifyContent: "flex-end", marginTop: 8 }}>
            <button className="btn x" onClick={() => setAdding(false)}>
              Cancel
            </button>
            <button className="btn f" onClick={add} disabled={!text.trim()}>
              Pin note
            </button>
          </div>
        </>
      ) : (
        <button className="btn x" onClick={() => setAdding(true)}>
          <Icon name="add" />
          Add note
        </button>
      )}
    </div>
  );
}

function MoreSheet({ r }: { r: Recipe }) {
  const archive = async () => {
    closeSheet();
    try {
      await api.archive(r.id);
      await removeRecipe(r.id);
      back();
      toast("Recipe archived");
    } catch (e) {
      toast((e as Error).message);
    }
  };
  return (
    <>
      <h3>{r.body.title}</h3>
      {r.sourceImageIds.length > 0 && (
        <button
          className="opt"
          onClick={() => {
            closeSheet();
            viewImages(r.sourceImageIds);
          }}
        >
          <span className="ic">
            <Icon name="description" />
          </span>
          <b>View original source</b>
        </button>
      )}
      <button className="opt" onClick={archive}>
        <span className="ic">
          <Icon name="archive" />
        </span>
        <span>
          <b>Archive</b>
          <small>Hidden from your recipes; nothing is deleted</small>
        </span>
      </button>
    </>
  );
}

/** Add the recipe to this week's plan, at the servings shown. */
function PlanButton({ r, servings }: { r: Recipe; servings: number | null }) {
  const k = useKitchen();
  const planned = !!k?.week[r.id];
  return (
    <button
      className={`btn grow ${planned ? "t" : "o"}`}
      aria-pressed={planned}
      onClick={() => {
        if (planned) void act({ t: "week.del", recipeId: r.id });
        else {
          void act({ t: "week.add", recipeId: r.id, servings: servings ?? r.body.servings ?? 2 });
          toast("Added to this week", "Shopping", () => navigate("/pantry/list"));
        }
      }}
    >
      <Icon name={planned ? "event_available" : "calendar_add_on"} />
      {planned ? "This week" : "Plan"}
    </button>
  );
}

/** What this recipe lacks, from the pantry; one tap to put it on the list. */
function MissingLine({ r, servings }: { r: Recipe; servings: number | null }) {
  const k = useKitchen();
  if (!k || (!k.settings.setupDone && !Object.keys(k.pantry).length)) return null;
  const missing = missingFor(k, r).filter((n) => !n.onList);
  if (!missing.length) return null;
  return (
    <button
      className="row sm"
      style={{ marginBottom: 12, textAlign: "left", width: "100%" }}
      onClick={() => openSheet(<ShopForSheet plans={[{ recipe: r, servings: servings ?? r.body.servings ?? 1 }]} />)}
    >
      <span className="miss">
        <Icon name="add_shopping_cart" />
        {missing.length} to buy
      </span>
      <span className="mut grow" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {missing.map((n) => n.name).join(", ")}
      </span>
    </button>
  );
}
