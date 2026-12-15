import { useState } from "react";
import { type KitchenState, type Section, type ShopItem, SECTIONS, SECTION_LABEL, ingredientKey, sectionOf } from "@little-chef/shared";
import { act } from "../kitchen";
import { Icon, closeSheet, openSheet, toast } from "../ui";

const detail = (i: ShopItem) => [i.amount, i.from.filter((f) => f !== "Typed in").join(", ")].filter(Boolean).join(" · ");

/** Where an item came from that is a status, not a recipe. Groceries leaves these out. */
const STATUS_TAGS = new Set(["Typed in", "Running low", "Ran out", "From pantry"]);
/** Amount and the recipes an item is for, as Groceries shows it when details are on. */
const recipeDetail = (i: ShopItem) => [i.amount, i.from.filter((f) => !STATUS_TAGS.has(f)).join(", ")].filter(Boolean).join(" · ");

/** Open items grouped by store section in walking order. */
export function groupBySection(s: KitchenState, items: ShopItem[]): Array<[Section, ShopItem[]]> {
  return s.settings.sectionOrder
    .map((sec): [Section, ShopItem[]] => [sec, items.filter((i) => i.section === sec).sort((a, b) => a.createdAt - b.createdAt)])
    .filter(([, list]) => list.length > 0);
}

/** Open items as one flat list, still in store walking order. */
export function inWalkingOrder(s: KitchenState, items: ShopItem[]): ShopItem[] {
  return groupBySection(s, items).flatMap(([, list]) => list);
}

export const tick = (i: ShopItem, done: boolean) => act({ t: "shop.tick", id: i.id, done });

/**
 * The shopping list, as both apps show it. In Groceries a tap anywhere on a row
 * ticks it; in the main app the box ticks and the name opens the item.
 */
export function ShoppingList({ s, big, details }: { s: KitchenState; big?: boolean; details?: boolean }) {
  const open = Object.values(s.shop).filter((i) => !i.done);
  const bought = Object.values(s.shop)
    .filter((i) => i.done)
    .sort((a, b) => (b.doneAt ?? 0) - (a.doneAt ?? 0));
  const [showBought, setShowBought] = useState(false);

  return (
    <div className={big ? "groc" : ""}>
      {big &&
        inWalkingOrder(s, open).map((i) => {
          const d = details ? recipeDetail(i) : "";
          return (
            <button key={i.id} className="gi" onClick={() => void tick(i, true)}>
              <span className="ck" />
              <span className="body">
                <b>{i.name}</b>
                {d && <small>{d}</small>}
              </span>
            </button>
          );
        })}
      {!big && groupBySection(s, open).map(([sec, list]) => (
        <section key={sec}>
          <div className="kgrp">{SECTION_LABEL[sec]}</div>
          {list.map((i) => (
              <div key={i.id} className="gi">
                <button className="ck" aria-label={`Bought ${i.name}`} onClick={() => void tick(i, true)} />
                <button className="body" onClick={() => openSheet(<ShopItemSheet s={s} item={i} />)}>
                  <b>{i.name}</b>
                  {detail(i) && <small>{detail(i)}</small>}
                </button>
                <button
                  className="ib"
                  aria-label={`Remove ${i.name}`}
                  onClick={() => {
                    void act({ t: "shop.del", id: i.id });
                    toast(`${i.name} removed`, "Undo", () => void act({ t: "shop.add", id: crypto.randomUUID(), name: i.name, amount: i.amount, section: i.section, from: i.from[0] }));
                  }}
                >
                  <Icon name="close" />
                </button>
              </div>
          ))}
        </section>
      ))}
      {!open.length && (
        <div className="empty">
          <Icon name={bought.length ? "check_circle" : "shopping_cart"} />
          <div>{bought.length ? "All done." : "The list is empty."}</div>
        </div>
      )}
      {bought.length > 0 && (
        <>
          <button className="kgrp" style={{ width: "100%" }} onClick={() => setShowBought(!showBought)}>
            <span className="grow" style={{ textAlign: "left" }}>
              Bought · {bought.length}
            </span>
            <Icon name={showBought ? "expand_less" : "expand_more"} />
          </button>
          {showBought &&
            bought.map((i) => (
              <button key={i.id} className="gi ticked" onClick={() => void tick(i, false)}>
                <span className="ck on">
                  <Icon name="check" />
                </span>
                <span className="body">
                  <b>{i.name}</b>
                </span>
              </button>
            ))}
        </>
      )}
      <div style={{ height: 16 }} />
    </div>
  );
}

/** The add field at the bottom of the list. */
export function AddToList({ s }: { s: KitchenState }) {
  const [v, setV] = useState("");
  return (
    <form
      className="compose"
      onSubmit={(e) => {
        e.preventDefault();
        const name = v.trim();
        if (!name) return;
        const onList = Object.values(s.shop).some((i) => !i.done && i.key === ingredientKey(name));
        void act({ t: "shop.add", id: crypto.randomUUID(), name: name.charAt(0).toUpperCase() + name.slice(1), from: "Typed in" });
        setV("");
        if (onList) toast(`${name} is already on the list`);
      }}
    >
      <input value={v} onChange={(e) => setV(e.target.value)} placeholder="Add an item" enterKeyHint="done" autoComplete="off" />
      <button className="send" aria-label="Add" disabled={!v.trim()}>
        <Icon name="add" />
      </button>
    </form>
  );
}

function ShopItemSheet({ s, item }: { s: KitchenState; item: ShopItem }) {
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(item.amount ?? "");
  const [section, setSection] = useState<Section>(item.section);
  const save = () => {
    void act({
      t: "shop.edit",
      id: item.id,
      ...(name.trim() && name.trim() !== item.name ? { name: name.trim() } : {}),
      amount: amount.trim() || null,
      ...(section !== item.section ? { section } : {}),
    });
    closeSheet();
  };
  return (
    <>
      <div className="field">
        <label>Item</label>
        <input value={name} onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="field">
        <label>Amount</label>
        <input value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="—" />
      </div>
      {item.from.length > 0 && <p className="sm mut">{item.from.join(", ")}</p>}
      <div className="kgrp" style={{ padding: "12px 0 6px" }}>
        Section
      </div>
      <div className="row" style={{ flexWrap: "wrap", gap: 6, marginBottom: 16 }}>
        {SECTIONS.map((sec) => (
          <button key={sec} className={`chip ${section === sec ? "on" : ""}`} onClick={() => setSection(sec)}>
            {SECTION_LABEL[sec]}
          </button>
        ))}
      </div>
      {section !== sectionOf(s, item.key) && <p className="sm mut" style={{ marginTop: -8 }}>{name} will go to {SECTION_LABEL[section]} from now on.</p>}
      <div className="row">
        <button
          className="btn x danger"
          onClick={() => {
            void act({ t: "shop.del", id: item.id });
            closeSheet();
          }}
        >
          <Icon name="delete" />
          Remove
        </button>
        <span className="grow" />
        <button className="btn f" onClick={save}>
          Save
        </button>
      </div>
    </>
  );
}
