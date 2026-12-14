import { useMemo, useState } from "react";
import { type Level, type Place, PLACES, PLACE_LABEL, commonStaples, ingredientKey, placeForNew, setupCandidates } from "@little-chef/shared";
import { act, useKitchen } from "../kitchen";
import { useRecipes } from "../store";
import { back } from "../router";
import { Icon, Spinner, TopBar, toast } from "../ui";

type Pick = Level | null;
const CYCLE: Pick[] = [null, "plenty", "low"];
const LABEL: Record<string, string> = { plenty: "Have", low: "Low" };

/**
 * First fill: keepers from Boris's recipes, most used first, then common staples.
 * Tap once for "have", twice for "low", three times to clear.
 */
export function PantrySetup() {
  const recipes = useRecipes();
  const s = useKitchen();
  const [picks, setPicks] = useState<Record<string, Pick>>({});
  const [extra, setExtra] = useState<Array<{ key: string; name: string; place: Place; fromRecipes: number }>>([]);
  const [q, setQ] = useState("");

  const candidates = useMemo(() => {
    if (!recipes || !s) return null;
    const list = setupCandidates(recipes, commonStaples()).filter((c) => !s.pantry[c.key]);
    return [...extra, ...list.filter((c) => !extra.some((e) => e.key === c.key))];
  }, [recipes, s, extra]);

  if (!candidates || !s) return <Spinner />;
  const count = Object.values(picks).filter(Boolean).length;
  const cycle = (k: string) => setPicks({ ...picks, [k]: CYCLE[(CYCLE.indexOf(picks[k] ?? null) + 1) % CYCLE.length]! });
  const save = async () => {
    const chosen = candidates.filter((c) => picks[c.key]);
    await act(
      ...chosen.map((c) => ({ t: "pantry.set" as const, key: c.key, name: c.name, place: c.place, level: picks[c.key]! })),
      { t: "settings" as const, setupDone: true },
    );
    toast(`${chosen.length} items in the pantry`);
    back("/pantry");
  };

  return (
    <>
      <TopBar
        title="Fill the pantry"
        right={
          <button
            className="btn x"
            onClick={() => {
              void act({ t: "settings", setupDone: true });
              back("/pantry");
            }}
          >
            Skip
          </button>
        }
      />
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          const name = q.trim();
          if (!name) return;
          const key = ingredientKey(name);
          if (!candidates.some((c) => c.key === key)) setExtra([{ key, name: name.charAt(0).toUpperCase() + name.slice(1), place: placeForNew(key), fromRecipes: 0 }, ...extra]);
          setPicks({ ...picks, [key]: "plenty" });
          setQ("");
        }}
      >
        <Icon name="add" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Add something else" enterKeyHint="done" autoComplete="off" />
      </form>
      {PLACES.map((place) => {
        const list = candidates.filter((c) => c.place === place);
        if (!list.length) return null;
        return (
          <section key={place}>
            <div className="kgrp">{PLACE_LABEL[place]}</div>
            {list.map((c) => {
              const p = picks[c.key] ?? null;
              return (
                <button key={c.key} className="pi" onClick={() => cycle(c.key)} aria-pressed={!!p}>
                  <span className={`ck ${p ? "on" : ""}`}>{p && <Icon name="check" />}</span>
                  <b>{c.name}</b>
                  {c.fromRecipes > 0 && <small className="mut">{c.fromRecipes > 1 ? `${c.fromRecipes} recipes` : "1 recipe"}</small>}
                  {p && <span className={`lvl ${p}`}>{LABEL[p]}</span>}
                </button>
              );
            })}
          </section>
        );
      })}
      <div className="bar">
        <button className="btn f grow" disabled={!count} onClick={() => void save()}>
          Save {count || ""}
        </button>
      </div>
    </>
  );
}
