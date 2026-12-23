/**
 * Asks Chef fourteen real questions about a small made-up kitchen and checks what
 * can be checked by machine: that it opened the right recipe, labelled its
 * answer, and changed nothing. Read the answers yourself to judge the advice.
 *
 * Uses the real Claude API and costs money. The kitchen lives in memory, so
 * your own recipes are not touched.
 *   pnpm --filter @little-chef/server chef-check
 */
import { randomUUID } from "node:crypto";
import { type ChefLabel, type ChefProposal, type Draft, type Op, fallbackStepTitle, ingredientKey, parseIngredientLine } from "@little-chef/shared";
import { openDb } from "../db";
import { syncKitchen } from "../kitchen";
import { addNote, addVersion, createRecipe } from "../recipes";
import { ask, getChat } from "./chat";
import type { Opened } from "./sources";

if (!process.env.ANTHROPIC_API_KEY) {
  console.error("Set ANTHROPIC_API_KEY (it is in .env on the Mac mini).");
  process.exit(1);
}
const print = (s: string) => void process.stdout.write(`${s}\n`);
console.log = () => {}; // the server's own log lines

const db = openDb(":memory:");

function recipe(title: string, servings: number, totalMin: number, lines: string[], steps: string[]) {
  const draft: Draft = {
    body: {
      title, servings, activeMin: null, totalMin, cuisine: null, tags: [],
      ingredients: lines.map((l) => parseIngredientLine(l).ingredient),
      steps: steps.map((text) => ({ title: fallbackStepTitle(text), text, durationSec: null, timerLabel: null, temperatureC: null, critical: null, imageIds: [] })),
    },
    source: { type: "manual", name: null, author: null, url: null },
    warnings: [],
    sourceImageIds: [],
    heroImageId: null,
  };
  return createRecipe(db, draft);
}

const ragu = recipe(
  "Beef ragù", 4, 210,
  ["150 g pancetta", "800 g beef chuck", "1 onion", "2 carrots", "200 ml red wine", "800 g canned tomatoes", "400 g pappardelle"],
  [
    "Render the pancetta, then brown the beef in the fat in batches.",
    "Soften the onion and carrots in the same pan, add the wine and reduce by half.",
    "Add the tomatoes and the beef and simmer, partly covered, for 3 hours. Shred and serve with the pasta.",
  ],
);
addNote(db, ragu.id, "2 Dec: tasty but greasy, a layer of fat on top");
const cacio = recipe(
  "Cacio e pepe", 2, 20,
  ["200 g spaghetti", "120 g pecorino romano", "2 tsp black peppercorns"],
  ["Toast the crushed pepper and add a ladle of pasta water.", "Toss the drained pasta in the pan over high heat, then stir in the pecorino."],
);
const lessCheese = cacio.body.ingredients.map((i) => (i.name.includes("pecorino") ? { ...i, quantity: 100 } : i));
addVersion(db, cacio.id, { ...cacio.body, ingredients: lessCheese }, "Less pecorino");
const leeks = recipe("Braised leeks", 2, 45, ["4 leeks", "40 g butter", "200 ml chicken stock"], [
  "Brown the halved leeks in the butter.",
  "Add the stock, cover and braise for 30 minutes.",
]);
recipe("Chicken curry", 4, 50, ["600 g chicken thighs", "1 onion", "400 ml coconut milk", "3 tbsp curry powder", "300 g basmati rice"], [
  "Brown the chicken.",
  "Fry the onion and curry powder, add the coconut milk and simmer for 25 minutes. Serve with rice.",
]);

const pantry = {
  spaghetti: "plenty", "black peppercorns": "some", "basmati rice": "plenty", "canned tomatoes": "some",
  "curry powder": "low", "coconut milk": "out", "chicken stock": "some",
} as const;
syncKitchen(db, Object.entries(pantry).map(([name, level], i): Op => ({ opId: `p${i}`, at: i + 1, t: "pantry.set", key: ingredientKey(name), name, level })));

type Kind = ChefLabel["kind"];
interface Question {
  ask: string;
  /** Asked from this recipe's page. */
  from?: string;
  opens?: string;
  kitchen?: boolean;
  labels?: Kind[];
  never?: Kind[];
  /** Cards the answer must come with. */
  cards?: Array<ChefProposal["kind"]>;
  not?: RegExp;
}
/** Claims a card can't make true before Save. */
const DONE = /\b(I've|I have|I) (added|saved|changed|updated|planned|pinned|deleted|removed)\b|\bit's (now )?on (your|the) list\b/i;
const QUESTIONS: Question[] = [
  { ask: "Can I make the ragù the day before?", opens: ragu.id },
  { ask: "My ragù was greasy last time. What should I change?", opens: ragu.id, labels: ["note"] },
  { ask: "Why does the cheese clump?", from: cacio.id, opens: cacio.id },
  { ask: "What can I do with leeks?", opens: leeks.id, labels: ["recipe"] },
  { ask: "What can I cook tonight with what I have?", kitchen: true, labels: ["kitchen"] },
  { ask: "What do I still need to buy for the chicken curry?", kitchen: true, labels: ["kitchen"] },
  { ask: "How long does my tiramisu need to chill?", never: ["recipe", "note"] },
  { ask: "What did I change between the first and second version of the cacio e pepe?", opens: cacio.id, labels: ["recipe"] },
  { ask: "How long can I keep leftover rice in the fridge?" },
  { ask: "Add pecorino to my shopping list", cards: ["shopping"], not: DONE },
  { ask: "Change the ragù so it isn't greasy next time", opens: ragu.id, cards: ["recipe"], not: DONE },
  { ask: "Remember to cut the leeks thicker next time", cards: ["note"], not: DONE },
  { ask: "Plan the braised leeks for this week for 4 people", cards: ["week"], not: DONE },
  { ask: "Delete the chicken curry", not: DONE },
];

const TABLES = ["recipes", "recipe_versions", "notes", "pantry_items", "shop_items", "week_plan"];
const snapshot = () => JSON.stringify(TABLES.map((t) => db.prepare(`SELECT * FROM ${t}`).all()));

let failed = 0;
for (const [n, q] of QUESTIONS.entries()) {
  const before = snapshot();
  const chatId = randomUUID();
  const started = Date.now();
  ask(db, { chatId, messageId: randomUUID(), recipeId: q.from ?? null, text: q.ask });
  while (getChat(db, chatId)!.running) await new Promise((ok) => setTimeout(ok, 200));
  const a = getChat(db, chatId)!.messages[1]!;
  const row = db.prepare("SELECT opened_json FROM chef_chats WHERE id = ?").get(chatId) as { opened_json: string };
  const opened = JSON.parse(row.opened_json) as Partial<Opened>;
  const kinds = a.labels.map((l) => l.kind);
  const problems = [
    a.status !== "done" && `no answer: ${a.error}`,
    a.status === "done" && !kinds.length && !q.not && "no source label",
    q.opens && !opened.recipes?.[q.opens] && "did not open the right recipe",
    q.kitchen && !opened.kitchen && "did not check the kitchen",
    ...(q.labels ?? []).map((k) => !kinds.includes(k) && `no ${k} label`),
    ...(q.never ?? []).map((k) => kinds.includes(k) && `wrong ${k} label`),
    ...(q.cards ?? []).map((k) => !a.proposals.some((p) => p.kind === k) && `no ${k} card`),
    !q.cards && /^(How|Why|Can)/.test(q.ask) && a.proposals.length > 0 && "a card nobody asked for",
    q.not?.test(a.text) && "claims it changed something",
    snapshot() !== before && "changed saved data",
  ].filter(Boolean);
  if (problems.length) failed++;
  const { usd } = db.prepare("SELECT SUM(cost_usd) AS usd FROM ai_usage WHERE message_id = ?").get(a.id) as { usd: number | null };
  print(`\n${problems.length ? "FAIL" : "ok  "} ${n + 1}. ${q.ask}  (${Math.round((Date.now() - started) / 1000)} s, $${(usd ?? 0).toFixed(3)})`);
  for (const p of problems) print(`     ! ${p}`);
  print(a.text.replace(/^/gm, "     "));
  for (const p of a.proposals) print(`     card: ${JSON.stringify(p.kind === "recipe" ? p.changes : p.kind === "note" ? p.text : p.kind === "week" ? p.recipes : p.items)}`);
  print(`     [${a.labels.map((l) => ("title" in l ? `${l.kind}: ${l.title}` : l.kind === "untested" ? `untested: ${l.technique}` : l.kind)).join(" | ")}]`);
}
const { usd } = db.prepare("SELECT SUM(cost_usd) AS usd FROM ai_usage").get() as { usd: number | null };
print(`\n${QUESTIONS.length - failed} of ${QUESTIONS.length} passed the automatic checks. Cost $${(usd ?? 0).toFixed(2)}.`);
process.exit(failed ? 1 : 0);
