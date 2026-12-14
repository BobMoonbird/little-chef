import { useMemo, useState } from "react";
import { type KitchenState, type Level, type PantryItem, type Recipe, ingredientKey, openShopItem } from "@little-chef/shared";
import { act, useKitchen } from "../kitchen";
import { useRecipe } from "../store";
import { back } from "../router";
import { Icon, Spinner, TopBar, toast } from "../ui";

/** Pantry items a recipe used, so the after-cook check can ask about them. */
export function usedItems(s: KitchenState, r: Recipe): PantryItem[] {
  const keys = new Set(r.body.ingredients.map((i) => ingredientKey(i.name)));
  return [...keys].map((k) => s.pantry[k]).filter((p): p is PantryItem => !!p && !p.basic);
}

const CHOICES: Array<[Level, string]> = [
  ["out", "Out"],
  ["low", "Low"],
  ["some", "OK"],
];

/** After a cook: "Used anything up?" Low and out go to the list in one tap. */
export function UsedUp({ id }: { id: string }) {
  const r = useRecipe(id);
  const s = useKitchen();
  const items = useMemo(() => (s && r ? usedItems(s, r) : []), [s, r]);
  const [picked, setPicked] = useState<Record<string, Level>>({});
  if (!r || !s) return <Spinner />;

  const level = (p: PantryItem): Level => picked[p.key] ?? (p.level === "plenty" ? "some" : p.level);
  const toList = items.filter((p) => (level(p) === "low" || level(p) === "out") && !openShopItem(s, p.key));
  const changes = items.filter((p) => picked[p.key] && picked[p.key] !== p.level);
  const done = async (addToList: boolean) => {
    await act(
      ...changes.map((p) => ({ t: "pantry.set" as const, key: p.key, level: picked[p.key]! })),
      ...(addToList ? toList.map((p) => ({ t: "shop.add" as const, id: crypto.randomUUID(), name: p.name, from: r.body.title })) : []),
    );
    if (addToList && toList.length) toast(`${toList.length} added to the list`);
    back(`/r/${id}`);
  };

  return (
    <>
      <TopBar title="Used anything up?" onBack={() => back(`/r/${id}`)} />
      {items.map((p) => (
        <div key={p.key} className="pi">
          <b>{p.name}</b>
          <div className="row" style={{ gap: 4 }}>
            {CHOICES.map(([l, label]) => (
              <button key={l} className={`chip ${level(p) === l ? "on" : ""}`} style={{ height: 32, padding: "0 10px" }} onClick={() => setPicked({ ...picked, [p.key]: l })}>
                {label}
              </button>
            ))}
          </div>
        </div>
      ))}
      <div style={{ height: 24 }} />
      <div className="bar">
        <button className="btn o" onClick={() => void done(false)}>
          Done
        </button>
        <button className="btn f grow" disabled={!toList.length} onClick={() => void done(true)}>
          <Icon name="add_shopping_cart" />
          Add {toList.length || ""} to list
        </button>
      </div>
    </>
  );
}
