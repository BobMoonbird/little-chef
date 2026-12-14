import { useMemo, useState } from "react";
import type { Recipe } from "@little-chef/shared";
import { useRecipes } from "../store";
import { useKitchen } from "../kitchen";
import { missingFor } from "@little-chef/shared";
import { navigate } from "../router";
import { Empty, Icon, Spinner, Thumb, openSheet } from "../ui";
import { AddSheet } from "./Add";
import { ImportsBanner } from "./Imports";

const timeLabel = (r: Recipe) => {
  const m = r.body.totalMin ?? r.body.activeMin;
  if (!m) return null;
  return m >= 60 ? `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60}` : ""}` : `${m} min`;
};

function matches(r: Recipe, q: string): boolean {
  const hay = [r.body.title, r.body.cuisine, ...r.body.tags, ...r.body.ingredients.map((i) => i.name), ...r.notes.map((n) => n.text)]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "");
  return q
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .split(/\s+/)
    .filter(Boolean)
    .every((t) => hay.includes(t));
}

export function RecipeList() {
  const recipes = useRecipes();
  const kitchen = useKitchen();
  const [q, setQ] = useState(sessionStorage.getItem("lc.q") ?? "");
  const [filter, setFilter] = useState(sessionStorage.getItem("lc.f") ?? "All");

  const tags = useMemo(() => {
    const count = new Map<string, number>();
    for (const r of recipes ?? []) for (const t of r.body.tags) count.set(t, (count.get(t) ?? 0) + 1);
    return [...count.entries()]
      .filter(([, n]) => n >= 2)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([t]) => t);
  }, [recipes]);

  const shown = useMemo(() => {
    const list = (recipes ?? []).filter((r) => {
      if (q && !matches(r, q)) return false;
      if (filter === "This week") return !!kitchen?.week[r.id];
      if (filter === "Cookable now") return !!kitchen && missingFor(kitchen, r).length === 0;
      if (filter === "Quick") return (r.body.totalMin ?? r.body.activeMin ?? 999) <= 30;
      if (filter === "Favourites") return (r.rating ?? 0) >= 4;
      if (filter !== "All") return r.body.tags.includes(filter);
      return true;
    });
    return list.sort((a, b) => (b.lastCookedAt ?? b.createdAt).localeCompare(a.lastCookedAt ?? a.createdAt));
  }, [recipes, q, filter, kitchen]);
  const planned = kitchen ? Object.keys(kitchen.week).length : 0;
  const hasPantry = !!kitchen && Object.keys(kitchen.pantry).length > 0;

  const setF = (f: string) => {
    setFilter(f);
    sessionStorage.setItem("lc.f", f);
  };

  return (
    <>
      <div className="top">
        <h1>Recipes</h1>
      </div>
      <label className="search">
        <Icon name="search" />
        <input
          placeholder="Search recipes or ingredients"
          value={q}
          onChange={(e) => {
            setQ(e.target.value);
            sessionStorage.setItem("lc.q", e.target.value);
          }}
          type="search"
          enterKeyHint="search"
        />
        {q && (
          <button onClick={() => (setQ(""), sessionStorage.removeItem("lc.q"))} aria-label="Clear search">
            <Icon name="close" />
          </button>
        )}
      </label>
      <div className="chips">
        {["All", ...(planned || filter === "This week" ? ["This week"] : []), ...(hasPantry ? ["Cookable now"] : []), "Quick", "Favourites", ...tags].map((f) => (
          <button key={f} className={`chip ${filter === f ? "on" : ""}`} onClick={() => setF(f)}>
            {f === "This week" && <Icon name="event_available" />}
            {f === "Cookable now" && <Icon name="restaurant" />}
            {f === "Quick" && <Icon name="schedule" />}
            {f === "Favourites" && <Icon name="star" />}
            {f.charAt(0).toUpperCase() + f.slice(1)}
          </button>
        ))}
      </div>
      <ImportsBanner />
      {recipes === undefined ? (
        <Spinner />
      ) : recipes.length === 0 ? (
        <Empty icon="menu_book">
          <p>Your recipes will live here.</p>
          <button className="btn f" onClick={() => openSheet(<AddSheet />)}>
            <Icon name="add" />
            Add your first recipe
          </button>
        </Empty>
      ) : shown.length === 0 ? (
        <Empty icon="search">Nothing matches.</Empty>
      ) : (
        <div className="rlist">
          {shown.map((r) => (
            <button key={r.id} className="rc" onClick={() => navigate(`/r/${r.id}`)}>
              <span className="th">
                <Thumb id={r.heroImageId ?? (r.source.type === "link" ? r.sourceImageIds[0] : null)} />
              </span>
              <b>{r.body.title}</b>
              <small>{[timeLabel(r), `v${r.version.number}`, r.rating ? "★".repeat(Math.round(r.rating)) : null].filter(Boolean).join(" · ")}</small>
            </button>
          ))}
        </div>
      )}
      <button className="fab" onClick={() => openSheet(<AddSheet />)}>
        <Icon name="add" />
        Add
      </button>
    </>
  );
}
