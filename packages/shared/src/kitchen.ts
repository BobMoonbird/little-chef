/**
 * Pantry, shopping list and the week's plan: one small state shared by the
 * main app, the Groceries app and the server.
 *
 * Every change is an Op with an id and a time. The phone applies ops at once
 * and queues them; the server applies the same ops with the same reducer and
 * answers with the whole state. A later change to the same thing wins.
 */
import { z } from "zod";
import { formatQuantity } from "./units";
import type { Recipe } from "./recipe";
import { PLACES, SECTIONS, type Place, type Section, guessSection, ingredientKey, isBasic, lookup, placeForNew } from "./catalog";

export const LEVELS = ["plenty", "some", "low", "out"] as const;
export type Level = (typeof LEVELS)[number];
export const LEVEL_LABEL: Record<Level, string> = { plenty: "Plenty", some: "Some", low: "Low", out: "Out" };
export const haveIt = (l: Level | null | undefined) => l === "plenty" || l === "some" || l === "low";

const SectionZ = z.enum(SECTIONS);
const PlaceZ = z.enum(PLACES);
const LevelZ = z.enum(LEVELS);

export const PantryItemSchema = z.object({
  key: z.string(),
  name: z.string(),
  place: PlaceZ,
  level: LevelZ,
  /** Offered for the list when it runs low. */
  staple: z.boolean(),
  /** Always in the kitchen (salt, water): never missing, never on the list. */
  basic: z.boolean(),
  updatedAt: z.number(),
});
export type PantryItem = z.infer<typeof PantryItemSchema>;

export const ShopItemSchema = z.object({
  id: z.string(),
  key: z.string(),
  name: z.string(),
  /** "150 g", "2", "150 g + 2 tbsp"; null when no amount is known. */
  amount: z.string().nullable(),
  /** Where it came from: recipe titles, "Running low", "Typed in". */
  from: z.array(z.string()),
  section: SectionZ,
  done: z.boolean(),
  doneAt: z.number().nullable(),
  /** The pantry level before ticking, so an untick puts it back. */
  restocked: z.object({ prev: LevelZ.nullable() }).nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type ShopItem = z.infer<typeof ShopItemSchema>;

export const WeekEntrySchema = z.object({ recipeId: z.string(), servings: z.number().positive(), addedAt: z.number() });
export type WeekEntry = z.infer<typeof WeekEntrySchema>;

export const KitchenSettingsSchema = z.object({
  /** Store sections in walking order. */
  sectionOrder: z.array(SectionZ),
  /** Section remembered for names the catalogue doesn't know, or that Boris moved. */
  sectionFor: z.record(z.string(), SectionZ),
  /** The first-fill screen was finished or skipped. */
  setupDone: z.boolean(),
});
export type KitchenSettings = z.infer<typeof KitchenSettingsSchema>;

export const KitchenStateSchema = z.object({
  pantry: z.record(z.string(), PantryItemSchema),
  shop: z.record(z.string(), ShopItemSchema),
  week: z.record(z.string(), WeekEntrySchema),
  /** Removed pantry keys and list ids with the time, so an older offline change can't bring them back. */
  gone: z.record(z.string(), z.number()),
  settings: KitchenSettingsSchema,
});
export type KitchenState = z.infer<typeof KitchenStateSchema>;

export function emptyKitchen(): KitchenState {
  return { pantry: {}, shop: {}, week: {}, gone: {}, settings: { sectionOrder: [...SECTIONS], sectionFor: {}, setupDone: false } };
}

const Base = { opId: z.string().min(1), at: z.number() };
export const OpSchema = z.discriminatedUnion("t", [
  z.object({ ...Base, t: z.literal("pantry.set"), key: z.string().min(1), name: z.string().min(1).optional(), place: PlaceZ.optional(), level: LevelZ.optional(), staple: z.boolean().optional(), basic: z.boolean().optional() }),
  z.object({ ...Base, t: z.literal("pantry.del"), key: z.string().min(1) }),
  z.object({ ...Base, t: z.literal("shop.add"), id: z.string().min(1), name: z.string().min(1), amount: z.string().nullable().optional(), from: z.string().optional(), section: SectionZ.optional() }),
  z.object({ ...Base, t: z.literal("shop.tick"), id: z.string().min(1), done: z.boolean() }),
  z.object({ ...Base, t: z.literal("shop.edit"), id: z.string().min(1), name: z.string().min(1).optional(), amount: z.string().nullable().optional(), section: SectionZ.optional() }),
  z.object({ ...Base, t: z.literal("shop.del"), id: z.string().min(1) }),
  z.object({ ...Base, t: z.literal("shop.clearDone") }),
  z.object({ ...Base, t: z.literal("week.add"), recipeId: z.string().min(1), servings: z.number().positive() }),
  z.object({ ...Base, t: z.literal("week.del"), recipeId: z.string().min(1) }),
  z.object({ ...Base, t: z.literal("settings"), sectionOrder: z.array(SectionZ).optional(), setupDone: z.boolean().optional() }),
]);
export type Op = z.infer<typeof OpSchema>;
/** An op as the UI writes it; the store adds opId and at. */
export type OpInput = Op extends infer T ? (T extends Op ? Omit<T, "opId" | "at"> : never) : never;

export const SyncRequestSchema = z.object({ ops: z.array(OpSchema).max(500) });
export type SyncResponse = { state: KitchenState; applied: string[] };

/** Section for a name: what Boris chose before, else the catalogue. */
export function sectionOf(s: KitchenState, key: string): Section {
  return s.settings.sectionFor[key] ?? guessSection(key);
}

function clone(s: KitchenState): KitchenState {
  return { pantry: { ...s.pantry }, shop: { ...s.shop }, week: { ...s.week }, gone: { ...s.gone }, settings: { ...s.settings, sectionFor: { ...s.settings.sectionFor } } };
}

/** Open (not yet bought) list item for a key, if any. */
export function openShopItem(s: KitchenState, key: string): ShopItem | undefined {
  return Object.values(s.shop).find((i) => !i.done && i.key === key);
}

/** Apply ops in order. Pure: returns a new state. */
export function applyOps(state: KitchenState, ops: Op[]): KitchenState {
  const s = clone(state);
  for (const op of ops) applyOne(s, op);
  return s;
}

function applyOne(s: KitchenState, op: Op): void {
  switch (op.t) {
    case "pantry.set": {
      const key = op.key;
      const cur = s.pantry[key];
      if (cur && cur.updatedAt > op.at) return;
      if (!cur && (s.gone[`p:${key}`] ?? 0) > op.at) return;
      const name = op.name ?? cur?.name ?? key.charAt(0).toUpperCase() + key.slice(1);
      s.pantry[key] = {
        key,
        name,
        place: op.place ?? cur?.place ?? placeForNew(key, sectionOf(s, key)),
        level: op.level ?? cur?.level ?? "some",
        staple: op.staple ?? cur?.staple ?? lookup(key)?.staple ?? false,
        basic: op.basic ?? cur?.basic ?? isBasic(key),
        updatedAt: op.at,
      };
      delete s.gone[`p:${key}`];
      return;
    }
    case "pantry.del": {
      const cur = s.pantry[op.key];
      if (cur && cur.updatedAt > op.at) return;
      delete s.pantry[op.key];
      s.gone[`p:${op.key}`] = op.at;
      return;
    }
    case "shop.add": {
      if (s.shop[op.id] || (s.gone[`s:${op.id}`] ?? 0) > 0) return; // already applied, or removed since
      const key = ingredientKey(op.name);
      const from = op.from ? [op.from] : [];
      const open = openShopItem(s, key);
      if (open) {
        // Same thing already on the list: merge where it came from and how much.
        s.shop[open.id] = {
          ...open,
          from: [...new Set([...open.from, ...from])],
          amount: mergeAmounts(open.amount, op.amount ?? null),
          updatedAt: Math.max(open.updatedAt, op.at),
        };
        return;
      }
      if (op.section) s.settings.sectionFor[key] = op.section;
      s.shop[op.id] = {
        id: op.id, key, name: op.name.trim(), amount: op.amount ?? null, from, section: op.section ?? sectionOf(s, key),
        done: false, doneAt: null, restocked: null, createdAt: op.at, updatedAt: op.at,
      };
      return;
    }
    case "shop.tick": {
      const it = s.shop[op.id];
      if (!it || it.updatedAt > op.at || it.done === op.done) return;
      const p = s.pantry[it.key];
      if (op.done) {
        // Bought: a tracked item is restocked; a new keeper joins the pantry.
        let restocked: ShopItem["restocked"] = null;
        if (p) {
          restocked = { prev: p.level };
          s.pantry[it.key] = { ...p, level: "plenty", updatedAt: op.at };
        } else if (isKeeper(it.key, it.section)) {
          restocked = { prev: null };
          s.pantry[it.key] = { key: it.key, name: it.name, place: placeForNew(it.key, it.section), level: "plenty", staple: lookup(it.key)?.staple ?? false, basic: false, updatedAt: op.at };
          delete s.gone[`p:${it.key}`];
        }
        s.shop[op.id] = { ...it, done: true, doneAt: op.at, restocked, updatedAt: op.at };
      } else {
        // Unticked: put the pantry back the way it was, unless it changed since.
        if (it.restocked && p && p.updatedAt === it.doneAt) {
          if (it.restocked.prev) s.pantry[it.key] = { ...p, level: it.restocked.prev, updatedAt: op.at };
          else delete s.pantry[it.key];
        }
        s.shop[op.id] = { ...it, done: false, doneAt: null, restocked: null, updatedAt: op.at };
      }
      return;
    }
    case "shop.edit": {
      const it = s.shop[op.id];
      if (!it || it.updatedAt > op.at) return;
      const name = op.name?.trim() ?? it.name;
      const key = op.name ? ingredientKey(name) : it.key;
      if (op.section) s.settings.sectionFor[key] = op.section;
      s.shop[op.id] = { ...it, name, key, amount: op.amount !== undefined ? op.amount : it.amount, section: op.section ?? (op.name ? sectionOf(s, key) : it.section), updatedAt: op.at };
      return;
    }
    case "shop.del": {
      const it = s.shop[op.id];
      if (it && it.updatedAt > op.at) return;
      delete s.shop[op.id];
      s.gone[`s:${op.id}`] = op.at;
      return;
    }
    case "shop.clearDone": {
      for (const it of Object.values(s.shop)) if (it.done && (it.doneAt ?? 0) <= op.at) delete s.shop[it.id];
      return;
    }
    case "week.add": {
      const cur = s.week[op.recipeId];
      if (cur && cur.addedAt > op.at) return;
      if ((s.gone[`w:${op.recipeId}`] ?? 0) > op.at) return;
      s.week[op.recipeId] = { recipeId: op.recipeId, servings: op.servings, addedAt: op.at };
      delete s.gone[`w:${op.recipeId}`];
      return;
    }
    case "week.del": {
      const cur = s.week[op.recipeId];
      if (cur && cur.addedAt > op.at) return;
      delete s.week[op.recipeId];
      s.gone[`w:${op.recipeId}`] = op.at;
      return;
    }
    case "settings": {
      if (op.sectionOrder) {
        const seen = [...new Set(op.sectionOrder)];
        s.settings.sectionOrder = [...seen, ...SECTIONS.filter((x) => !seen.includes(x))];
      }
      if (op.setupDone !== undefined) s.settings.setupDone = op.setupDone;
      return;
    }
  }
}

/** Whether the pantry tracks this: the catalogue says so, or it's bought in a keeper section. */
export function isKeeper(key: string, section: Section): boolean {
  if (isBasic(key)) return false;
  const e = lookup(key);
  return e ? e.place !== null : section === "dry" || section === "spices" || section === "frozen";
}

/** Drop bought items after a day and tombstones after 60 days. Server side. */
export function prune(s: KitchenState, now: number): KitchenState {
  const out = clone(s);
  for (const it of Object.values(out.shop)) if (it.done && (it.doneAt ?? now) < now - 36 * 3600e3) delete out.shop[it.id];
  for (const [k, t] of Object.entries(out.gone)) if (t < now - 60 * 864e5) delete out.gone[k];
  return out;
}

/** "150 g" + "2 tbsp" → "150 g + 2 tbsp"; "150 g" + "100 g" → "250 g". */
export function mergeAmounts(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  const parts = new Map<string, number>();
  const loose: string[] = [];
  for (const piece of `${a} + ${b}`.split(" + ")) {
    const m = piece.trim().match(/^(\d+(?:\.\d+)?)\s*(.*)$/);
    if (m) parts.set(m[2]!, (parts.get(m[2]!) ?? 0) + Number(m[1]));
    else if (piece.trim()) loose.push(piece.trim());
  }
  const out = [...parts.entries()].map(([u, q]) => [String(Math.round(q * 100) / 100), u].filter(Boolean).join(" "));
  return [...out, ...new Set(loose)].join(" + ") || null;
}

// ---- what a recipe needs ------------------------------------------------------

export type NeedStatus = "have" | "low" | "missing" | "basic";
export interface Need {
  key: string;
  name: string;
  amount: string | null;
  recipes: string[];
  status: NeedStatus;
  /** Already on the shopping list, not bought yet. */
  onList: boolean;
  section: Section;
}

function amountOf(q: number | null, unit: string | null, factor: number): string | null {
  if (q == null) return null;
  const n = Math.round(q * factor * 100) / 100;
  const text = formatQuantity(n, unit);
  return unit && unit !== "pc" ? `${text} ${unit}` : text;
}

/** Status of one ingredient against the pantry. */
export function needStatus(s: KitchenState, key: string): NeedStatus {
  const p = s.pantry[key];
  if (p?.basic || (!p && isBasic(key))) return "basic";
  if (!p || p.level === "out") return "missing";
  if (p.level === "low") return "low";
  return "have";
}

/**
 * Everything the given recipes need, merged by ingredient across recipes, with
 * amounts scaled to the planned servings. Optional lines are left out.
 */
export function needsFor(s: KitchenState, plans: Array<{ recipe: Recipe; servings: number }>): Need[] {
  const byKey = new Map<string, Need>();
  for (const { recipe, servings } of plans) {
    const factor = recipe.body.servings ? servings / recipe.body.servings : 1;
    for (const ing of recipe.body.ingredients) {
      if (ing.optional) continue;
      const key = ingredientKey(ing.name);
      const amount = amountOf(ing.quantityMax ?? ing.quantity, ing.unit, factor);
      const cur = byKey.get(key);
      if (cur) {
        cur.amount = mergeAmounts(cur.amount, amount);
        if (!cur.recipes.includes(recipe.body.title)) cur.recipes.push(recipe.body.title);
        continue;
      }
      byKey.set(key, {
        key,
        name: s.pantry[key]?.name ?? ing.name.charAt(0).toUpperCase() + ing.name.slice(1),
        amount,
        recipes: [recipe.body.title],
        status: needStatus(s, key),
        onList: !!openShopItem(s, key),
        section: sectionOf(s, key),
      });
    }
  }
  return [...byKey.values()];
}

/** Ingredients a recipe still lacks (not basic, not in the pantry or out). */
export function missingFor(s: KitchenState, recipe: Recipe): Need[] {
  return needsFor(s, [{ recipe, servings: recipe.body.servings ?? 1 }]).filter((n) => n.status === "missing");
}

/** Staples that are low or out and not yet on the list. */
export function runningLow(s: KitchenState): PantryItem[] {
  return Object.values(s.pantry).filter((p) => p.staple && !p.basic && (p.level === "low" || p.level === "out") && !openShopItem(s, p.key));
}

/** Candidates for the first-fill screen: keepers from Boris's recipes, then common staples. */
export function setupCandidates(recipes: Recipe[], staples: string[]): Array<{ key: string; name: string; place: Place; fromRecipes: number }> {
  const count = new Map<string, { name: string; n: number }>();
  for (const r of recipes)
    for (const ing of r.body.ingredients) {
      const key = ingredientKey(ing.name);
      const c = count.get(key);
      if (c) c.n++;
      else count.set(key, { name: ing.name, n: 1 });
    }
  const out: Array<{ key: string; name: string; place: Place; fromRecipes: number }> = [];
  const seen = new Set<string>();
  const add = (key: string, name: string, n: number) => {
    if (seen.has(key) || isBasic(key)) return;
    const e = lookup(key);
    // Keepers only: skip what the catalogue calls fresh; unknown names are offered, Boris decides.
    if (e && e.place === null) return;
    seen.add(key);
    out.push({ key, name: name.charAt(0).toUpperCase() + name.slice(1), place: placeForNew(key), fromRecipes: n });
  };
  for (const [key, { name, n }] of [...count.entries()].sort((a, b) => b[1].n - a[1].n)) add(key, name, n);
  for (const key of staples) add(key, key, 0);
  return out;
}
