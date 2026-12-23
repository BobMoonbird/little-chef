import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { type Ingredient, LEVEL_LABEL, type Need, type Recipe, type RecipeBody, formatAmount, needsFor } from "@little-chef/shared";
import type { DB } from "../db";
import { loadKitchen } from "../kitchen";
import { getRecipe, listRecipes, listVersions, searchRecipes } from "../recipes";
import { type Opened, recordRecipe } from "./sources";

/**
 * Chef's read tools. They run without asking; nothing here writes. Changing
 * this list or its wording changes the prompt of every saved chat, so keep it stable.
 */
export function chefTools(db: DB, opened: Opened, onActivity: (text: string) => void) {
  return [
    betaZodTool({
      name: "search_recipes",
      description:
        "Find the cook's saved recipes by dish, ingredient, tag or note. Returns ids, titles and key facts, not the recipe itself. If nothing matches, it lists every saved recipe so you can judge for yourself.",
      inputSchema: z.object({ query: z.string().describe('A few words such as "leek" or "pasta cheese". Empty lists every recipe.') }),
      run: ({ query }) => {
        onActivity("Looking through your recipes");
        const ids = query.trim() ? searchRecipes(db, query) : [];
        const found = ids.map((id) => getRecipe(db, id)).filter((r) => r !== null);
        const recipes = found.length ? found : listRecipes(db);
        if (!recipes.length) return "No recipes are saved yet.";
        const head = found.length ? `${found.length} match "${query}":` : query.trim() ? `Nothing matches "${query}". All ${recipes.length} saved recipes:` : `All ${recipes.length} saved recipes:`;
        return [head, ...recipes.slice(0, 80).map(summary)].join("\n");
      },
    }),
    betaZodTool({
      name: "open_recipe",
      description:
        "Read one saved recipe in full: ingredients, steps, the cook's own notes, rating and version history. Open a recipe before saying anything about what it contains. Give a version number only to compare with an older version.",
      inputSchema: z.object({ recipe_id: z.string(), version: z.number().int().optional() }),
      run: ({ recipe_id, version }) => {
        const r = getRecipe(db, recipe_id);
        if (!r) return `There is no saved recipe with id ${recipe_id}. Use search_recipes to find the id.`;
        onActivity(`Reading ${r.body.title}`);
        const versions = listVersions(db, r.id);
        const old = version != null && version !== r.version.number ? versions.find((v) => v.number === version) : undefined;
        if (version != null && version !== r.version.number && !old) return `${r.body.title} has no version ${version}. Versions: ${versions.map((v) => v.number).join(", ")}.`;
        recordRecipe(opened, r);
        return old ? `OLD VERSION ${old.number} of ${r.body.title} (the current one is ${r.version.number})\n\n${bodyText(old.body)}` : recipeText(r, versions);
      },
    }),
    betaZodTool({
      name: "check_kitchen",
      description:
        "Read the pantry, the shopping list and the recipes planned for this week, and work out what given recipes still need. The pantry tracks only things that keep (dry goods, spices, freezer, long-life fridge), so fresh items are normally absent from it.",
      inputSchema: z.object({ recipe_ids: z.array(z.string()).max(20).describe("Recipes to check against the pantry. Empty for the kitchen alone.") }),
      run: ({ recipe_ids }) => {
        onActivity("Checking your pantry");
        opened.kitchen = true;
        return kitchenText(db, recipe_ids);
      },
    }),
  ];
}

const facts = (parts: Array<string | null | false | undefined>) => parts.filter(Boolean).join(", ");

function summary(r: Recipe): string {
  const time = r.body.totalMin ?? r.body.activeMin;
  return `- ${r.id} | ${r.body.title} | ${facts([
    time != null && `${time} min`,
    r.body.cuisine,
    ...r.body.tags,
    r.rating != null && `rated ${r.rating}/5`,
    r.notes.length > 0 && `${r.notes.length} notes`,
    r.lastCookedAt ? `last cooked ${r.lastCookedAt.slice(0, 10)}` : "not cooked yet",
  ])}`;
}

function ingredientLine(i: Ingredient): string {
  const amount = formatAmount(i.quantity, i.quantityMax, i.unit);
  return `- ${[amount, i.name].filter(Boolean).join(" ")}${i.prep ? `, ${i.prep}` : ""}${i.optional ? " (optional)" : ""}`;
}

function bodyText(b: RecipeBody): string {
  const out: string[] = [facts([b.servings != null && `Serves ${b.servings}`, b.activeMin != null && `${b.activeMin} min active`, b.totalMin != null && `${b.totalMin} min total`, b.cuisine, ...b.tags])];
  out.push("", "Ingredients (metric):");
  let group: string | null = null;
  for (const i of b.ingredients) {
    if (i.group && i.group !== group) out.push(`${i.group}:`);
    group = i.group;
    out.push(ingredientLine(i));
  }
  out.push("", "Steps:");
  b.steps.forEach((s, n) => {
    const extra = facts([s.durationSec != null && `timer ${Math.round(s.durationSec / 6) / 10} min`, s.temperatureC != null && `${s.temperatureC} °C`, s.critical && `critical: ${s.critical}`]);
    out.push(`${n + 1}. ${s.title ? `${s.title}: ` : ""}${s.text}${extra ? ` [${extra}]` : ""}`);
  });
  return out.join("\n");
}

function recipeText(r: Recipe, versions: Array<{ number: number; createdAt: string; changelog: string }>): string {
  return [
    `${r.body.title}`,
    `id ${r.id}, version ${r.version.number}, ${facts([
      r.rating != null ? `rated ${r.rating}/5` : "not rated",
      r.lastCookedAt ? `last cooked ${r.lastCookedAt.slice(0, 10)}` : "not cooked yet",
      r.source.name && `source: ${r.source.name}`,
    ])}`,
    bodyText(r.body),
    "",
    r.notes.length ? "The cook's notes:" : "The cook has no notes on this recipe.",
    ...r.notes.map((n) => `- note ${n.id} (${n.createdAt.slice(0, 10)}): ${n.text}`),
    "",
    "Versions:",
    ...versions.map((v) => `- v${v.number} (${v.createdAt.slice(0, 10)}): ${v.changelog}`),
  ].join("\n");
}

function kitchenText(db: DB, recipeIds: string[]): string {
  const s = loadKitchen(db);
  const pantry = Object.values(s.pantry).filter((p) => !p.basic);
  const open = Object.values(s.shop).filter((i) => !i.done);
  const out: string[] = [];
  if (pantry.length) {
    out.push("Pantry:");
    for (const level of ["plenty", "some", "low", "out"] as const) {
      const names = pantry.filter((p) => p.level === level).map((p) => p.name);
      if (names.length) out.push(`- ${LEVEL_LABEL[level]}: ${names.join(", ")}`);
    }
  } else out.push("The pantry has not been filled in, so what is at home is unknown.");
  out.push("", open.length ? "Shopping list:" : "The shopping list is empty.");
  for (const i of open) out.push(`- ${i.name}${i.amount ? ` ${i.amount}` : ""}`);
  const week = Object.values(s.week).map((w) => ({ w, r: getRecipe(db, w.recipeId) }));
  out.push("", week.some((x) => x.r) ? "Planned this week:" : "Nothing is planned this week.");
  for (const { w, r } of week) if (r) out.push(`- ${r.body.title} (id ${r.id}), ${w.servings} servings`);
  for (const id of recipeIds) {
    const r = getRecipe(db, id);
    out.push("");
    if (!r) {
      out.push(`There is no saved recipe with id ${id}.`);
      continue;
    }
    const needs = needsFor(s, [{ recipe: r, servings: s.week[id]?.servings ?? r.body.servings ?? 1 }]);
    const list = (st: Need["status"]) => needs.filter((n) => n.status === st).map((n) => (n.onList ? `${n.name} (on the list)` : n.name)).join(", ") || "none";
    out.push(`For ${r.body.title}: have ${list("have")}; low ${list("low")}; not in the pantry ${list("missing")}.`);
  }
  return out.join("\n");
}
