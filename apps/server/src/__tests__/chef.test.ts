import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ChefChat, ChefMessage, ChefProposal, Draft, Recipe } from "@little-chef/shared";
import { ingredientKey } from "@little-chef/shared";
import type { Hono } from "hono";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Config } from "../config";
import type { DB } from "../db";
import { applyEdits } from "../chef/edits";
import { resolveSources, visibleSoFar } from "../chef/sources";
import { type Reply, fakeClaude } from "./fake-claude";

const draft: Draft = {
  body: {
    title: "Beef ragù", servings: 4, activeMin: 30, totalMin: 180, cuisine: "Italian", tags: ["pasta"],
    ingredients: [
      { group: null, quantity: 500, quantityMax: null, unit: "g", name: "beef chuck", prep: "diced", optional: false, original: "500 g beef chuck" },
      { group: null, quantity: 400, quantityMax: null, unit: "g", name: "canned tomatoes", prep: null, optional: false, original: "1 can tomatoes" },
    ],
    steps: [{ title: "Brown the beef", text: "Brown the beef in batches.", durationSec: 600, timerLabel: "Brown", temperatureC: null, critical: null, imageIds: [] }],
  },
  source: { type: "manual", name: null, author: null, url: null },
  warnings: [], sourceImageIds: [], heroImageId: null,
};

let claude: Awaited<ReturnType<typeof fakeClaude>>;
let script: (body: Parameters<Parameters<typeof fakeClaude>[0]>[0], call: number) => Reply;
let db: DB;
let app: Hono;
let recipeId: string;
let mod: typeof import("../chef/chat");
let recipes: typeof import("../recipes");

beforeAll(async () => {
  claude = await fakeClaude((b, n) => script(b, n));
  Object.assign(process.env, { AUTH_MODE: "off", HOST: "127.0.0.1", ANTHROPIC_API_KEY: "test", ANTHROPIC_BASE_URL: claude.url });
  const { openDb } = await import("../db");
  const { createApp } = await import("../app");
  mod = await import("../chef/chat");
  recipes = await import("../recipes");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-chef-"));
  db = openDb(path.join(dir, "c.db"));
  app = createApp(db, { auth: { mode: "off" }, dataDir: dir, webDir: dir, mediaDir: dir, backup: { dir }, anthropic: { configured: true } } as unknown as Config);
  recipeId = recipes.createRecipe(db, draft).id;
  recipes.addNote(db, recipeId, "Too greasy, use less fat");
});
afterAll(() => claude.close());
beforeEach(() => (claude.requests.length = 0));

const post = (url: string, body?: unknown) => app.request(url, { method: "POST", body: JSON.stringify(body ?? {}), headers: { "content-type": "application/json" } });
const chat = async (id: string) => (await (await app.request(`/api/chef/chats/${id}`)).json()) as ChefChat;
const finished = async (id: string) => {
  for (let i = 0; i < 200; i++) {
    const c = await chat(id);
    if (!c.running) return c;
    await new Promise((ok) => setTimeout(ok, 20));
  }
  throw new Error("never finished");
};
const question = (text: string, chatId: string = randomUUID(), rid: string | null = null) => ({ chatId, messageId: randomUUID(), recipeId: rid, text });

describe("source labels", () => {
  const opened = { kitchen: false, recipes: { r1: { title: "Ragù", version: 2, updatedAt: "", noteIds: ["n1"] } } };
  it("keeps what was opened and drops the rest", () => {
    const r = resolveSources("Chill it [[note:n1]]. Reheat gently [[recipe:r1]]. Add butter [[recipe:nope]] [[kitchen]][[untested:emulsification]].", opened);
    expect(r.text).toBe("Chill it. Reheat gently. Add butter.");
    expect(r.labels).toEqual([
      { kind: "note", recipeId: "r1", title: "Ragù" },
      { kind: "recipe", recipeId: "r1", title: "Ragù", version: 2 },
      { kind: "untested", technique: "emulsification" },
    ]);
    expect(r.dropped).toEqual(["recipe:nope", "kitchen"]);
    expect(resolveSources("Sure [[recipe:nope]]", opened).labels).toEqual([{ kind: "untested", technique: null }]);
  });
  it("never shows part of a mark while streaming, and only grows", () => {
    const raw = "Use **less** fat [[recipe:r1]], then [rest] it. [[untested:x]]";
    let prev = "";
    for (let i = 0; i <= raw.length; i++) {
      const v = visibleSoFar(raw.slice(0, i));
      expect(v.startsWith(prev)).toBe(true);
      expect(v).not.toContain("[[");
      prev = v;
    }
    expect(prev).toBe("Use **less** fat, then [rest] it.");
  });
});

describe("chef chat", () => {
  it("opens the recipe, answers with labels and logs the cost", async () => {
    script = (_b, n) => (n === 1 ? { tool: { name: "open_recipe", input: { recipe_id: recipeId } } } : { text: `Yes. Chill it overnight [[recipe:${recipeId}]].` });
    const q = question("Can I make it the day before?", undefined, recipeId);
    const started = (await (await post("/api/chef/ask", q)).json()) as ChefChat;
    expect(started).toMatchObject({ running: true, recipeId, title: "Can I make it the day before?" });
    await post("/api/chef/ask", q); // the same request again changes nothing
    const c = await finished(q.chatId);
    expect(c.messages).toHaveLength(2);
    expect(c.messages[1]).toMatchObject({ status: "done", text: "Yes. Chill it overnight.", labels: [{ kind: "recipe", recipeId, title: "Beef ragù", version: 1 }] });

    const [first, second] = claude.requests;
    expect(first).toMatchObject({ model: "claude-opus-5-6", fallbacks: "default", output_config: { effort: "medium" } });
    expect(first).not.toHaveProperty("thread");
    expect(JSON.stringify(first!.messages[0])).toContain(`Asked from the recipe page of \\"Beef ragù\\" (id ${recipeId})`);
    const result = JSON.stringify(second!.messages.at(-1));
    expect(result).toContain("500 g beef chuck, diced");
    expect(result).toContain("Too greasy, use less fat");
    const usage = db.prepare("SELECT * FROM ai_usage WHERE message_id = ?").all(c.messages[1]!.id) as Array<{ cost_usd: number }>;
    expect(usage).toHaveLength(2);
    expect(usage[0]!.cost_usd).toBeCloseTo((1000 * 4 + 100 * 20 + 2000 * 0.2) / 1e6);
  });

  it("sends earlier turns back unchanged and says when a recipe changed", async () => {
    script = (_b, n) => (n === 1 ? { tool: { name: "open_recipe", input: { recipe_id: recipeId } } } : { text: `Answer ${n} [[recipe:${recipeId}]]` });
    const q = question("First");
    await post("/api/chef/ask", q);
    await finished(q.chatId);
    const before = claude.requests[1]!;
    await new Promise((ok) => setTimeout(ok, 5));
    recipes.addVersion(db, recipeId, { ...draft.body, servings: 6 }, "Serves 6");
    await post("/api/chef/ask", question("Second", q.chatId));
    const c = await finished(q.chatId);
    const after = claude.requests[2]!;
    const bare = (ms: typeof after.messages) => JSON.stringify(ms, (k, v) => (k === "cache_control" ? undefined : v));
    expect(bare(after.messages.slice(0, 3))).toBe(bare(before.messages));
    expect(after.system).toEqual(before.system);
    expect(after.tools).toEqual(before.tools);
    expect(after.messages.map((m) => m.role)).toEqual(["user", "assistant", "user", "assistant", "user"]);
    expect(after.messages[3]!.content[0]).toMatchObject({ type: "thinking", signature: "sig_2" });
    expect(JSON.stringify(after.messages[4])).toContain("changed since you opened it: it is now version 2");
    expect(c.messages[3]!.labels).toHaveLength(1); // opened earlier in the chat still counts
  });

  it("keeps going when nobody listens, and streams to a phone that does", async () => {
    script = () => ({ text: "Low heat, then rest it for ten minutes before you slice it [[untested:carryover heat]].", waitMs: 150 });
    const q = question("How do I rest a steak?");
    const c = (await (await post("/api/chef/ask", q)).json()) as ChefChat;
    expect((await post("/api/chef/ask", question("And another?", q.chatId))).status).toBe(409);
    const res = await app.request(`/api/chef/answers/${c.messages[1]!.id}/stream`);
    expect(res.headers.get("cache-control")).toContain("no-transform");
    const events = (await res.text()).split("\n\n").filter((e) => e.startsWith("data: {")).map((e) => JSON.parse(e.slice(6)) as ChefMessage);
    expect(events.length).toBeGreaterThan(2);
    expect(events.some((e) => e.status === "running" && e.text)).toBe(true);
    expect(events.at(-1)).toMatchObject({ status: "done", labels: [{ kind: "untested", technique: "carryover heat" }] });
    expect(await chat(q.chatId)).toMatchObject({ running: false, messages: [{}, { text: events.at(-1)!.text }] });
    expect(await (await app.request(`/api/chef/answers/${c.messages[1]!.id}/stream`)).text()).toContain("event: end");
  });

  // The SDK itself tries an overloaded API three times before giving up.
  it("explains a failure, retries, and leaves failed exchanges out of later turns", async () => {
    script = (_b, n) => (n <= 3 ? { status: 529 } : n === 4 ? { stop: "refusal" } : { text: "Fine now [[untested:heat]]" });
    const q = question("Why?");
    await post("/api/chef/ask", q);
    expect((await finished(q.chatId)).messages[1]).toMatchObject({ status: "failed", error: "Claude is busy. Try again in a minute." });
    await post(`/api/chef/chats/${q.chatId}/retry`);
    expect((await finished(q.chatId)).messages[1]).toMatchObject({ status: "failed", error: "Chef can't help with that one." });
    await post("/api/chef/ask", question("Something else", q.chatId));
    expect((await finished(q.chatId)).messages.map((m) => m.status)).toEqual(["done", "failed", "done", "done"]);
    expect(claude.requests[4]!.messages).toHaveLength(1);
    expect((await post(`/api/chef/chats/${q.chatId}/retry`)).status).toBe(409);
  });

  it("stops a runaway search, marks answers cut off by a restart, and deletes chats", async () => {
    script = () => ({ tool: { name: "search_recipes", input: { query: "" } } });
    const q = question("Loop");
    await post("/api/chef/ask", q);
    expect((await finished(q.chatId)).messages[1]!.status).toBe("failed");
    expect(claude.requests).toHaveLength(12);
    db.prepare("UPDATE chef_messages SET status = 'running' WHERE chat_id = ? AND role = 'assistant'").run(q.chatId);
    mod.failInterruptedAnswers(db);
    expect((await chat(q.chatId)).messages[1]).toMatchObject({ status: "failed", error: "The server restarted during this answer." });
    expect((await app.request(`/api/chef/chats/${q.chatId}`, { method: "DELETE" })).status).toBe(200);
    expect(db.prepare("SELECT COUNT(*) AS n FROM chef_messages WHERE chat_id = ?").get(q.chatId)).toEqual({ n: 0 });
  });

  it("drops a declined model's unfinished work when a fallback took over", () => {
    const m = mod.forReplay({
      role: "assistant",
      content: [
        { type: "thinking", thinking: "", signature: "a" },
        { type: "text", text: "Half" },
        { type: "fallback", from: { model: "a" }, to: { model: "b" } } as never,
        { type: "thinking", thinking: "", signature: "b" },
        { type: "text", text: "Whole" },
      ],
    });
    expect((m.content as Array<{ type: string }>).map((b) => b.type)).toEqual(["text", "fallback", "thinking", "text"]);
  });

  it("reads the kitchen and checks a recipe against it", async () => {
    const { syncKitchen } = await import("../kitchen");
    const key = ingredientKey("canned tomatoes");
    syncKitchen(db, [{ opId: "1", at: 1, t: "pantry.set", key, name: "Canned tomatoes", level: "low" }]);
    script = (_b, n) => (n === 1 ? { tool: { name: "check_kitchen", input: { recipe_ids: [recipeId] } } } : { text: "Tomatoes are low [[kitchen]]" });
    const q = question("Do I have what I need?");
    await post("/api/chef/ask", q);
    expect((await finished(q.chatId)).messages[1]!.labels).toEqual([{ kind: "kitchen" }]);
    const result = JSON.stringify(claude.requests[1]!.messages.at(-1));
    expect(result).toContain("- Low: Canned tomatoes");
    expect(result).toMatch(/For Beef ragù: have none; low [^;]*omatoes; not in the pantry Beef chuck/);
  });
});

describe("recipe edits", () => {
  const body: Draft["body"] = {
    ...draft.body,
    steps: ["Brown the beef in batches.", "Simmer for 3 hours at 90 °C.", "Serve."].map((text, i) => ({ title: `Step ${i + 1}`, text, durationSec: null, timerLabel: null, temperatureC: null, critical: null, imageIds: i ? [] : ["img"] })),
  };
  it("counts every line in the recipe as it was, and reads amounts and times in code", () => {
    const r = applyEdits(body, [
      { part: "ingredient", action: "add", line: 1, text: "1 lb pancetta, diced" },
      { part: "ingredient", action: "change", line: 2, text: "800 g canned tomatoes" },
      { part: "step", action: "change", line: 1, text: "Brown the beef for 10 minutes." },
      { part: "step", action: "add", line: 2, text: "Chill overnight, then lift off the fat.", title: "Chill" },
      { part: "step", action: "remove", line: 3 },
    ], 6);
    expect(r.body.servings).toBe(6);
    expect(r.body.ingredients.map((i) => [i.quantity, i.unit, i.name, i.prep])).toEqual([[500, "g", "beef chuck", "diced"], [455, "g", "pancetta", "diced"], [800, "g", "canned tomatoes", null]]);
    expect(r.body.steps.map((s) => [s.title, s.durationSec])).toEqual([["Step 1", 600], ["Step 2", null], ["Chill", null]]);
    expect(r.body.steps[0]!.imageIds).toEqual(["img"]);
    expect(r.changes).toHaveLength(6);
    expect(r.changes).toContainEqual({ before: "400 g canned tomatoes", after: "800 g canned tomatoes" });
    expect(r.changes).toContainEqual({ before: "Step 3: Serve.", after: null });
  });
  it("refuses edits that don't fit the recipe", () => {
    expect(applyEdits({ ...body, steps: body.steps.map((s) => ({ ...s, title: "" })) }, [{ part: "step", action: "change", line: 2, text: "Add the tomatoes and the beef and simmer." }]).body.steps[1]!.title).toBe("");
    expect(() => applyEdits(body, [{ part: "step", action: "change", line: 9, text: "x" }])).toThrow("There is no step 9");
    expect(() => applyEdits(body, [{ part: "ingredient", action: "change", line: 1 }])).toThrow("needs text");
    expect(() => applyEdits(body, [{ part: "step", action: "remove", line: 1 }, { part: "step", action: "change", line: 1, text: "x" }])).toThrow("Two edits");
    expect(() => applyEdits(body, [{ part: "ingredient", action: "change", line: 1, text: "500 g beef chuck, diced" }])).toThrow("change nothing");
  });
});

describe("cards", () => {
  type Decided = { proposal: ChefProposal; recipe: Recipe | null };
  const decide = async (id: string, what: string) => (await (await post(`/api/chef/proposals/${id}/${what}`)).json()) as Decided;
  const lastRequest = () => JSON.stringify(claude.requests.at(-1)!.messages.at(-1));
  /** One question; Claude calls these tools in turn, then answers. */
  const run = async (tools: Array<NonNullable<Reply["tool"]>>, chatId?: string, end: Reply = { text: "Done [[untested:heat]]" }) => {
    claude.requests.length = 0;
    script = (_b, n) => (tools[n - 1] ? { tool: tools[n - 1]! } : end);
    const q = question("Fix it", chatId);
    await post("/api/chef/ask", q);
    const c = await finished(q.chatId);
    return { chatId: q.chatId, answer: c.messages.at(-1)! };
  };
  const open = (id: string) => ({ name: "open_recipe", input: { recipe_id: id } });
  const change = (id: string, text: string) => ({ name: "propose_recipe_change", input: { recipe_id: id, summary: "Less beef", edits: [{ part: "ingredient", action: "change", line: 1, text }] } });

  it("saves a recipe change once, as a version from Chef that Restore undoes", async () => {
    const id = recipes.createRecipe(db, draft).id;
    recipes.setTimerPref(db, id, 0, 90);
    const { chatId, answer } = await run([open(id), change(id, "300 g beef chuck, diced")]);
    const p = answer.proposals[0]!;
    expect(p).toMatchObject({ kind: "recipe", status: "pending", baseVersion: 1, changes: [{ before: "500 g beef chuck, diced", after: "300 g beef chuck, diced" }] });
    expect(recipes.getRecipe(db, id)!.version.number).toBe(1);

    const saved = await decide(p.id, "save");
    expect(saved.proposal).toMatchObject({ status: "saved", savedVersion: 2 });
    expect(saved.recipe).toMatchObject({ version: { number: 2, createdFrom: "tweak", changelog: "Less beef" }, timerPrefs: { "0": 90 } });
    await decide(p.id, "save");
    await decide(p.id, "skip");
    expect(recipes.listVersions(db, id)).toHaveLength(2);

    await run([], chatId);
    expect(lastRequest()).toContain('The cook saved your change to \\"Beef ragù\\" (Less beef); it is now version 2');
    await run([], chatId);
    expect(lastRequest()).not.toContain("The cook saved");
    const v1 = recipes.listVersions(db, id).find((v) => v.number === 1)!;
    expect(recipes.restoreVersion(db, id, v1.id)!.body).toEqual(draft.body);
  });

  it("refuses to save over a recipe that changed, and makes Chef read it again first", async () => {
    const id = recipes.createRecipe(db, draft).id;
    const { chatId, answer } = await run([open(id), change(id, "300 g beef chuck")]);
    recipes.addVersion(db, id, { ...draft.body, servings: 8 }, "Serves 8");
    expect((await decide(answer.proposals[0]!.id, "save")).proposal.status).toBe("stale");
    expect(recipes.getRecipe(db, id)!.body.servings).toBe(8);
    const again = await run([change(id, "300 g beef chuck"), open(id), change(id, "300 g beef chuck")], chatId);
    expect(JSON.stringify(claude.requests[1]!.messages.at(-1))).toContain("Open Beef ragù first");
    expect(again.answer.proposals).toMatchObject([{ baseVersion: 2, status: "pending" }]);
  });

  it("adds a note, shopping items and a plan only on Save", async () => {
    const { loadKitchen, syncKitchen } = await import("../kitchen");
    const id = recipes.createRecipe(db, draft).id;
    syncKitchen(db, [{ opId: "leek", at: Date.now(), t: "shop.add", id: "leek", name: "Leeks", amount: "2" }]);
    const { answer } = await run([
      { name: "propose_note", input: { recipe_id: id, text: "Skim the fat" } },
      { name: "propose_shopping", input: { items: [{ name: "Leeks", amount: "2" }, { name: "Beef chuck", amount: "500 g", recipe_id: id }, { name: "Butter" }] } },
      { name: "propose_week", input: { recipes: [{ recipe_id: id }] } },
    ]);
    const list = () => Object.values(loadKitchen(db).shop).map((i) => [i.name, i.amount, i.from[0]]);
    const [note, shop, week] = answer.proposals;
    expect(shop).toMatchObject({ items: [{ name: "Beef chuck" }, { name: "Butter" }] });
    expect(list()).toHaveLength(1);
    expect((await decide(note!.id, "save")).recipe!.notes[0]!.text).toBe("Skim the fat");
    syncKitchen(db, [{ opId: "butter", at: Date.now(), t: "shop.add", id: "butter", name: "Butter", amount: "250 g" }]);
    await decide(shop!.id, "save");
    await decide(shop!.id, "save");
    expect(list()).toEqual(expect.arrayContaining([["Leeks", "2", undefined], ["Beef chuck", "500 g", "Beef ragù"], ["Butter", "250 g", undefined]]));
    expect(list()).toHaveLength(3);
    expect((await decide(week!.id, "skip")).proposal.status).toBe("skipped");
    expect(loadKitchen(db).week).toEqual({});
  });

  it("shows no card from an answer that failed", async () => {
    const { answer } = await run([{ name: "propose_note", input: { recipe_id: recipeId, text: "x" } }], undefined, { stop: "refusal" });
    expect(answer).toMatchObject({ status: "failed", proposals: [] });
    expect(db.prepare("SELECT COUNT(*) AS n FROM chef_proposals WHERE message_id = ?").get(answer.id)).toEqual({ n: 0 });
  });
});
