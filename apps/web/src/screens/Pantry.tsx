import { useMemo, useState } from "react";
import {
  type KitchenState,
  type Level,
  type Need,
  type PantryItem,
  type Place,
  type Recipe,
  LEVELS,
  LEVEL_LABEL,
  PLACES,
  PLACE_LABEL,
  SECTION_LABEL,
  type Section,
  displayName,
  ingredientKey,
  needsFor,
  openShopItem,
  runningLow,
} from "@little-chef/shared";
import { act, useKitchen } from "../kitchen";
import { useRecipes } from "../store";
import { navigate } from "../router";
import { Empty, Icon, Spinner, closeSheet, openSheet, toast } from "../ui";
import { AddToList, ShoppingList } from "./ShoppingList";

/** Pantry tab: what's in the kitchen, and the shopping list. */
export function PantryScreen({ seg }: { seg: "pantry" | "list" }) {
  const s = useKitchen();
  if (!s) return <Spinner />;
  const open = Object.values(s.shop).filter((i) => !i.done).length;
  return (
    <>
      <div className="top">
        <h1>{seg === "pantry" ? "Pantry" : "Shopping"}</h1>
        {seg === "list" && (
          <>
            <button className="ib" aria-label="Section order" onClick={() => openSheet(<SectionsSheet s={s} />)}>
              <Icon name="tune" />
            </button>
            <button className="btn t" style={{ height: 40 }} onClick={() => openSheet(<GroceriesSheet />)}>
              <Icon name="phone_iphone" />
              Groceries
            </button>
          </>
        )}
      </div>
      <div className="seg" role="tablist">
        <button role="tab" className={seg === "pantry" ? "on" : ""} aria-selected={seg === "pantry"} onClick={() => navigate("/pantry", { replace: true })}>
          Pantry
        </button>
        <button role="tab" className={seg === "list" ? "on" : ""} aria-selected={seg === "list"} onClick={() => navigate("/pantry/list", { replace: true })}>
          Shopping{open ? ` · ${open}` : ""}
        </button>
      </div>
      {seg === "pantry" ? <PantryList s={s} /> : <ShoppingPanel s={s} />}
    </>
  );
}

// ---- pantry -------------------------------------------------------------------

function PantryList({ s }: { s: KitchenState }) {
  const [q, setQ] = useState("");
  const items = Object.values(s.pantry).sort((a, b) => a.name.localeCompare(b.name));
  const key = ingredientKey(q);
  const shown = q ? items.filter((p) => p.name.toLowerCase().includes(q.toLowerCase()) || p.key.includes(key)) : items;
  const exact = q.trim() && items.some((p) => p.key === key);

  if (!items.length && !s.settings.setupDone)
    return (
      <Empty icon="kitchen">
        <p>Tick what's in your kitchen once. After that, shopping and cooking keep it up to date.</p>
        <button className="btn f" onClick={() => navigate("/pantry/setup")}>
          Fill the pantry
        </button>
      </Empty>
    );

  const add = () => {
    const name = q.trim();
    if (!name) return;
    void act({ t: "pantry.set", key, name: name.charAt(0).toUpperCase() + name.slice(1), level: "plenty" });
    setQ("");
    toast(`${displayName(name)} added`);
  };

  return (
    <>
      <form
        className="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (!exact) add();
        }}
      >
        <Icon name="search" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find or add" type="search" enterKeyHint="done" autoComplete="off" />
        {q && (
          <button type="button" onClick={() => setQ("")} aria-label="Clear">
            <Icon name="close" />
          </button>
        )}
      </form>
      {q.trim() && !exact && (
        <button className="pi" onClick={add}>
          <Icon name="add" />
          <b>Add “{q.trim()}”</b>
        </button>
      )}
      {PLACES.map((place) => {
        const list = shown.filter((p) => p.place === place && !p.basic);
        if (!list.length) return null;
        return (
          <section key={place}>
            <div className="kgrp">{PLACE_LABEL[place]}</div>
            {list.map((p) => (
              <PantryRow key={p.key} s={s} p={p} />
            ))}
          </section>
        );
      })}
      {shown.some((p) => p.basic) && (
        <section>
          <div className="kgrp">Always have</div>
          {shown
            .filter((p) => p.basic)
            .map((p) => (
              <button key={p.key} className="pi" onClick={() => openSheet(<PantrySheet s={s} p={p} />)}>
                <b>{p.name}</b>
              </button>
            ))}
        </section>
      )}
      {!s.settings.setupDone && (
        <div className="pad" style={{ paddingTop: 16 }}>
          <button className="btn o" onClick={() => navigate("/pantry/setup")}>
            Fill from my recipes
          </button>
        </div>
      )}
      <div style={{ height: 24 }} />
    </>
  );
}

function PantryRow({ s, p }: { s: KitchenState; p: PantryItem }) {
  const listed = !!openShopItem(s, p.key);
  return (
    <button className="pi" onClick={() => openSheet(<PantrySheet s={s} p={p} />)}>
      <b>{p.name}</b>
      {listed && <Icon name="shopping_cart" />}
      <span className={`lvl ${p.level}`}>{LEVEL_LABEL[p.level]}</span>
    </button>
  );
}

export function addToList(name: string, opts: { amount?: string | null; from?: string; section?: Section } = {}) {
  return act({ t: "shop.add", id: crypto.randomUUID(), name, amount: opts.amount ?? null, from: opts.from, section: opts.section });
}

function PantrySheet({ s, p }: { s: KitchenState; p: PantryItem }) {
  // Read the live item: the sheet stays open while levels change.
  const live = useKitchen()?.pantry[p.key] ?? p;
  const listed = !!openShopItem(useKitchen() ?? s, p.key);
  const setLevel = (level: Level) => {
    void act({ t: "pantry.set", key: p.key, level });
    if ((level === "low" || level === "out") && !listed) {
      closeSheet();
      toast(`${p.name}: ${LEVEL_LABEL[level].toLowerCase()}`, "Add to list", () => void addToList(p.name, { from: level === "out" ? "Ran out" : "Running low" }));
    }
  };
  return (
    <>
      <h3>{live.name}</h3>
      {!live.basic && (
        <div className="lvls">
          {LEVELS.map((l) => (
            <button key={l} className={`${live.level === l ? "on" : ""} ${l === "low" || l === "out" ? "r" : ""}`} onClick={() => setLevel(l)}>
              {LEVEL_LABEL[l]}
            </button>
          ))}
        </div>
      )}
      <div className="row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 8 }}>
        {PLACES.map((pl: Place) => (
          <button key={pl} className={`chip ${live.place === pl ? "on" : ""}`} onClick={() => void act({ t: "pantry.set", key: p.key, place: pl })}>
            {PLACE_LABEL[pl]}
          </button>
        ))}
      </div>
      <Toggle label="Staple" hint="Suggest for the list when low" on={live.staple} set={(v) => void act({ t: "pantry.set", key: p.key, staple: v })} />
      <Toggle label="Always have" hint="Never counts as missing" on={live.basic} set={(v) => void act({ t: "pantry.set", key: p.key, basic: v })} />
      <div className="row" style={{ marginTop: 16 }}>
        <button
          className="btn x danger"
          onClick={() => {
            void act({ t: "pantry.del", key: p.key });
            closeSheet();
            toast(`${p.name} removed from the pantry`);
          }}
        >
          <Icon name="delete" />
          Remove
        </button>
        <span className="grow" />
        <button
          className="btn t"
          disabled={listed}
          onClick={() => {
            void addToList(p.name, { from: "From pantry" });
            closeSheet();
            toast(`${p.name} added to the list`);
          }}
        >
          <Icon name={listed ? "check" : "add_shopping_cart"} />
          {listed ? "On the list" : "To list"}
        </button>
      </div>
    </>
  );
}

export function Toggle({ label, hint, on, set }: { label: string; hint?: string; on: boolean; set: (v: boolean) => void }) {
  return (
    <button className="toggle" role="switch" aria-checked={on} onClick={() => set(!on)}>
      <span className="grow">
        <b style={{ display: "block" }}>{label}</b>
        {hint && <small className="mut">{hint}</small>}
      </span>
      <span className={`sw ${on ? "on" : ""}`} />
    </button>
  );
}

// ---- shopping -------------------------------------------------------------------

const DISMISS = "lc.lowDismissed";

function ShoppingPanel({ s }: { s: KitchenState }) {
  const low = runningLow(s);
  const [dismissed, setDismissed] = useState(localStorage.getItem(DISMISS) ?? "");
  const lowSig = low.map((p) => `${p.key}:${p.level}`).sort().join("|");
  return (
    <>
      <WeekCard s={s} />
      {low.length > 0 && dismissed !== lowSig && (
        <div className="banner r" style={{ display: "block" }}>
          <b>Running low:</b> {low.map((p) => p.name).join(", ")}
          <div className="row" style={{ marginTop: 8, justifyContent: "flex-end" }}>
            <button className="btn x" style={{ color: "inherit" }} onClick={() => (localStorage.setItem(DISMISS, lowSig), setDismissed(lowSig))}>
              Not now
            </button>
            <button
              className="btn f"
              onClick={() => {
                void Promise.all(low.map((p) => addToList(p.name, { from: p.level === "out" ? "Ran out" : "Running low" })));
                toast(`${low.length} added`);
              }}
            >
              Add {low.length === 1 ? "" : low.length === 2 ? "both" : "all"}
            </button>
          </div>
        </div>
      )}
      <ShoppingList s={s} />
      <AddToList s={s} />
    </>
  );
}

/** This week's recipes, and one button to shop for them. */
function WeekCard({ s }: { s: KitchenState }) {
  const recipes = useRecipes();
  const plans = useMemo(
    () =>
      Object.values(s.week)
        .sort((a, b) => a.addedAt - b.addedAt)
        .map((w) => ({ recipe: recipes?.find((r) => r.id === w.recipeId), servings: w.servings }))
        .filter((p): p is { recipe: Recipe; servings: number } => !!p.recipe),
    [s.week, recipes],
  );
  if (!plans.length) return null;
  return (
    <div className="card wk">
      <div className="row" style={{ marginBottom: 8 }}>
        <Icon name="event_available" />
        <b className="grow">This week</b>
        <button className="btn f" style={{ height: 36 }} onClick={() => openSheet(<ShopForSheet plans={plans} />)}>
          <Icon name="add_shopping_cart" />
          Shop for these
        </button>
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
        {plans.map(({ recipe, servings }) => (
          <span key={recipe.id} className="chip">
            <button onClick={() => navigate(`/r/${recipe.id}`)}>
              {recipe.body.title} <span className="mut">· {servings} serv.</span>
            </button>
            <button aria-label={`Remove ${recipe.body.title} from this week`} onClick={() => void act({ t: "week.del", recipeId: recipe.id })}>
              <Icon name="close" />
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

/**
 * What the chosen recipes need that the kitchen lacks, merged across recipes.
 * Missing and low are ticked; what the pantry has sits below, unticked.
 */
export function ShopForSheet({ plans }: { plans: Array<{ recipe: Recipe; servings: number }> }) {
  const s = useKitchen();
  const needs = useMemo(() => (s ? needsFor(s, plans) : []), [s, plans]);
  const [picked, setPicked] = useState<Set<string> | null>(null);
  if (!s) return <Spinner />;
  const toBuy = needs.filter((n) => (n.status === "missing" || n.status === "low") && !n.onList);
  const sel = picked ?? new Set(toBuy.map((n) => n.key));
  const toggle = (k: string) => {
    const next = new Set(sel);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setPicked(next);
  };
  const have = needs.filter((n) => n.status === "have" && !n.onList);
  const listed = needs.filter((n) => n.onList);
  const from = plans.length === 1 ? plans[0]!.recipe.body.title : "This week";
  const row = (n: Need) => (
    <button key={n.key} className="gi" style={{ paddingLeft: 0 }} onClick={() => toggle(n.key)}>
      <span className={`ck ${sel.has(n.key) ? "on" : ""}`}>{sel.has(n.key) && <Icon name="check" />}</span>
      <span className="body">
        <b>
          {n.name} {n.status === "low" && <span className="lowtag sm">· low</span>}
        </b>
        <small>{[n.amount, plans.length > 1 ? n.recipes.join(", ") : null].filter(Boolean).join(" · ")}</small>
      </span>
    </button>
  );
  return (
    <>
      <h3>{plans.length === 1 ? "Missing for this recipe" : `Shop for ${plans.length} recipes`}</h3>
      {toBuy.length === 0 && <p className="mut">You have everything{listed.length ? " or it's already on the list" : ""}.</p>}
      {toBuy.map(row)}
      {have.length > 0 && (
        <>
          <div className="kgrp" style={{ paddingLeft: 0 }}>
            In the pantry
          </div>
          {have.map(row)}
        </>
      )}
      {listed.length > 0 && (
        <p className="sm mut" style={{ marginTop: 12 }}>
          On the list already: {listed.map((n) => n.name).join(", ")}
        </p>
      )}
      <div className="row" style={{ marginTop: 16 }}>
        <span className="grow" />
        <button
          className="btn f"
          disabled={!sel.size}
          onClick={() => {
            const chosen = needs.filter((n) => sel.has(n.key));
            void act(...chosen.map((n) => ({ t: "shop.add" as const, id: crypto.randomUUID(), name: n.name, amount: n.amount, from: plans.length === 1 ? from : n.recipes.join(", "), section: undefined })));
            closeSheet();
            toast(`${chosen.length} added to the list`);
          }}
        >
          <Icon name="add_shopping_cart" />
          Add {sel.size} to list
        </button>
      </div>
    </>
  );
}

function SectionsSheet({ s }: { s: KitchenState }) {
  const order = s.settings.sectionOrder;
  const move = (i: number, d: number) => {
    const next = [...order];
    const [x] = next.splice(i, 1);
    next.splice(i + d, 0, x!);
    void act({ t: "settings", sectionOrder: next });
    closeSheet();
    openSheet(<SectionsSheet s={{ ...s, settings: { ...s.settings, sectionOrder: next } }} />);
  };
  return (
    <>
      <h3>Sections, in store order</h3>
      {order.map((sec, i) => (
        <div key={sec} className="secrow">
          <span>{SECTION_LABEL[sec]}</span>
          <button className="ib" aria-label={`Move ${SECTION_LABEL[sec]} up`} disabled={i === 0} onClick={() => move(i, -1)}>
            <Icon name="arrow_upward" />
          </button>
          <button className="ib" aria-label={`Move ${SECTION_LABEL[sec]} down`} disabled={i === order.length - 1} onClick={() => move(i, 1)}>
            <Icon name="arrow_downward" />
          </button>
        </div>
      ))}
    </>
  );
}

function GroceriesSheet() {
  const url = `${location.origin}/shop`;
  return (
    <>
      <h3>Groceries on your Home Screen</h3>
      <div className="opt">
        <span className="ic">1</span>
        <span>
          Open <b style={{ display: "inline" }}>{url.replace(/^https?:\/\//, "")}</b> in Safari
        </span>
      </div>
      <div className="opt">
        <span className="ic">
          <Icon name="ios_share" />
        </span>
        <span>Share, then Add to Home Screen</span>
      </div>
      <div className="opt">
        <span className="ic">
          <Icon name="shopping_cart" />
        </span>
        <span>Sign in once. It works without signal in the shop.</span>
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <span className="grow" />
        <button
          className="btn t"
          onClick={() => {
            void navigator.clipboard?.writeText(url).then(() => toast("Link copied"), () => {});
          }}
        >
          Copy link
        </button>
      </div>
    </>
  );
}
