import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { type ChefProposalDetail, LEVEL_LABEL, type Need, type Recipe, type RecipeBody, ingredientKey, needsFor, openShopItem } from "@little-chef/shared";
import type { DB } from "../db";
import { loadKitchen } from "../kitchen";
import { getRecipe, listRecipes, listVersions, searchRecipes } from "../recipes";
import { EditError, EditSchema, applyEdits, ingredientText } from "./edits";
import { type Opened, recordRecipe } from "./sources";

const CARD = "The card is under your answer. Nothing changes until the cook taps Save on it.";

/**
 * Chef's tools. The read tools run without asking. The propose tools only put a
 * card in front of the cook; none of them changes a recipe or the kitchen. Changing
 * this list or its wording changes the prompt of every saved chat, so keep it stable.
 */
export function chefTools(db: DB, opened: Opened, onActivity: (text: string) => void, propose: (detail: ChefProposalDetail, body?: RecipeBody) => void) {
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
    betaZodTool({
      name: "propose_recipe_change",
      description:
        "Put a card under your answer with exact edits to one saved recipe. If the cook saves it, it becomes a new version and the old one stays. Open the current version first: edits use its line numbers. Put all edits to a recipe in one card, and update every step that mentions something you change.",
      inputSchema: z.object({
        recipe_id: z.string(),
        summary: z.string().min(1).max(80).describe('What changes, in a few words, such as "Less pancetta, chill overnight".'),
        edits: z.array(EditSchema).max(30),
        servings: z.number().positive().optional().describe("Only if the number of servings changes."),
      }),
      run: ({ recipe_id, summary, edits, servings }) => {
        const r = getRecipe(db, recipe_id);
        if (!r) return `There is no saved recipe with id ${recipe_id}.`;
        if (opened.recipes[recipe_id]?.version !== r.version.number) return `Open ${r.body.title} first: you have not read its current version, ${r.version.number}.`;
        try {
          const { body, changes } = applyEdits(r.body, edits, servings);
          propose({ kind: "recipe", recipeId: r.id, title: r.body.title, summary, baseVersion: r.version.number, changes }, body);
          onActivity("Writing the change");
          return `${CARD} It shows:\n${changes.map((c) => `- ${c.before ?? "(new)"} -> ${c.after ?? "(removed)"}`).join("\n")}`;
        } catch (err) {
          if (err instanceof EditError) return `No card was made. ${err.message}`;
          throw err;
        }
      },
    }),
    betaZodTool({
      name: "propose_note",
      description: "Put a card under your answer that pins a short lesson to one saved recipe, for the next time it is cooked.",
      inputSchema: z.object({ recipe_id: z.string(), text: z.string().min(1).max(300) }),
      run: ({ recipe_id, text }) => {
        const r = getRecipe(db, recipe_id);
        if (!r) return `There is no saved recipe with id ${recipe_id}.`;
        propose({ kind: "note", recipeId: r.id, title: r.body.title, text: text.trim() });
        return CARD;
      },
    }),
    betaZodTool({
      name: "propose_shopping",
      description: "Put a card under your answer with items to add to the shopping list. Put all items in one card. Check the kitchen first when the items are for a recipe.",
      inputSchema: z.object({
        items: z
          .array(
            z.object({
              name: z.string().min(1).describe('What to buy, such as "Leeks".'),
              amount: z.string().optional().describe('Metric amount or count, such as "500 g" or "3".'),
              recipe_id: z.string().optional().describe("The saved recipe it is for, if any."),
            }),
          )
          .min(1)
          .max(40),
      }),
      run: ({ items }) => {
        const s = loadKitchen(db);
        const listed = items.filter((i) => openShopItem(s, ingredientKey(i.name)));
        const fresh = items.filter((i) => !listed.includes(i));
        const already = listed.length ? ` Already on the list, so left out: ${listed.map((i) => i.name).join(", ")}.` : "";
        if (!fresh.length) return `No card was made.${already}`;
        propose({
          kind: "shopping",
          items: fresh.map((i) => ({ name: i.name.trim(), amount: i.amount?.trim() || null, for: (i.recipe_id && getRecipe(db, i.recipe_id)?.body.title) || null })),
        });
        return CARD + already;
      },
    }),
    betaZodTool({
      name: "propose_week",
      description: "Put a card under your answer that adds saved recipes to This week, the plan the shopping list is built from.",
      inputSchema: z.object({
        recipes: z.array(z.object({ recipe_id: z.string(), servings: z.number().positive().optional().describe("Leave out to use the recipe's own.") })).min(1).max(14),
      }),
      run: ({ recipes }) => {
        const found = recipes.map((x) => ({ x, r: getRecipe(db, x.recipe_id) }));
        const unknown = found.filter((f) => !f.r).map((f) => f.x.recipe_id);
        if (unknown.length) return `No card was made. There is no saved recipe with id ${unknown.join(", ")}.`;
        propose({ kind: "week", recipes: found.map(({ x, r }) => ({ recipeId: r!.id, title: r!.body.title, servings: x.servings ?? r!.body.servings ?? 2 })) });
        return CARD;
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

function bodyText(b: RecipeBody): string {
  const out: string[] = [facts([b.servings != null && `Serves ${b.servings}`, b.activeMin != null && `${b.activeMin} min active`, b.totalMin != null && `${b.totalMin} min total`, b.cuisine, ...b.tags])];
  out.push("", "Ingredients (metric):");
  let group: string | null = null;
  for (const [n, i] of b.ingredients.entries()) {
    if (i.group && i.group !== group) out.push(`${i.group}:`);
    group = i.group;
    out.push(`${n + 1}. ${ingredientText(i)}`);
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
