import { type ChefProposal, type ChefProposalDetail, type Op, type Recipe, type RecipeBody, RecipeBodySchema, ingredientKey, openShopItem } from "@little-chef/shared";
import { type DB, newId, now } from "../db";
import { loadKitchen, syncKitchen } from "../kitchen";
import { addNote, addVersion, getRecipe, setTimerPref } from "../recipes";

/**
 * Chef's cards. Chef can only add a pending row here; what a card describes
 * happens when the cook taps Save, through the same code as doing it by hand.
 */
interface Row {
  id: string;
  message_id: string;
  detail_json: string;
  body_json: string | null;
  status: ChefProposal["status"];
  saved_version: number | null;
  decided_at: string | null;
}

const toProposal = (r: Row): ChefProposal => ({ ...(JSON.parse(r.detail_json) as ChefProposalDetail), id: r.id, status: r.status, savedVersion: r.saved_version });

export function addProposal(db: DB, messageId: string, detail: ChefProposalDetail, body: RecipeBody | null = null): void {
  db.prepare("INSERT INTO chef_proposals (id, message_id, detail_json, body_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)").run(
    newId(), messageId, JSON.stringify(detail), body && JSON.stringify(body), now(),
  );
}

export const proposalsFor = (db: DB, messageId: string) =>
  (db.prepare("SELECT * FROM chef_proposals WHERE message_id = ? ORDER BY rowid").all(messageId) as Row[]).map(toProposal);

/** Cards of an answer that failed were never shown. */
export const dropProposals = (db: DB, messageId: string) => void db.prepare("DELETE FROM chef_proposals WHERE message_id = ?").run(messageId);

const rowOf = (db: DB, id: string) => db.prepare("SELECT * FROM chef_proposals WHERE id = ?").get(id) as Row | undefined;

function decide(db: DB, id: string, status: Row["status"], version: number | null = null): ChefProposal {
  db.prepare("UPDATE chef_proposals SET status = ?, saved_version = ?, decided_at = ? WHERE id = ?").run(status, version, now(), id);
  return toProposal(rowOf(db, id)!);
}

export function skipProposal(db: DB, id: string): ChefProposal | null {
  const row = rowOf(db, id);
  if (!row) return null;
  return row.status === "pending" || row.status === "stale" ? decide(db, id, "skipped") : toProposal(row);
}

/** Do what the card says, once. A recipe that changed after Chef read it makes the card stale instead. */
export function saveProposal(db: DB, id: string): { proposal: ChefProposal; recipe: Recipe | null } | null {
  return db.transaction(() => {
    const row = rowOf(db, id);
    if (!row) return null;
    const p = toProposal(row);
    if (p.status !== "pending") return { proposal: p, recipe: "recipeId" in p ? getRecipe(db, p.recipeId) : null };
    switch (p.kind) {
      case "recipe": {
        const cur = getRecipe(db, p.recipeId);
        if (!cur || cur.version.number !== p.baseVersion) return { proposal: decide(db, id, "stale"), recipe: cur };
        const body = RecipeBodySchema.parse(JSON.parse(row.body_json!));
        let recipe = addVersion(db, p.recipeId, body, p.summary, "tweak")!;
        // Remembered timers are kept by step number: drop those whose step is no longer the same.
        for (const n of Object.keys(cur.timerPrefs)) if (cur.body.steps[Number(n)]?.text !== body.steps[Number(n)]?.text) recipe = setTimerPref(db, p.recipeId, Number(n), null)!;
        return { proposal: decide(db, id, "saved", recipe.version.number), recipe };
      }
      case "note": {
        if (!getRecipe(db, p.recipeId)) return { proposal: decide(db, id, "stale"), recipe: null };
        return { recipe: addNote(db, p.recipeId, p.text), proposal: decide(db, id, "saved") };
      }
      case "shopping": {
        const s = loadKitchen(db);
        const at = Date.now();
        // Added by hand since: adding again would double the amount.
        const items = p.items.filter((i) => !openShopItem(s, ingredientKey(i.name)));
        syncKitchen(db, items.map((i, n): Op => ({ t: "shop.add", opId: `chef:${id}:${n}`, at: at + n, id: newId(), name: i.name, amount: i.amount, from: i.for ?? "Chef" })));
        return { proposal: decide(db, id, "saved"), recipe: null };
      }
      case "week": {
        const at = Date.now();
        const recipes = p.recipes.filter((r) => getRecipe(db, r.recipeId));
        syncKitchen(db, recipes.map((r, n): Op => ({ t: "week.add", opId: `chef:${id}:${n}`, at: at + n, recipeId: r.recipeId, servings: r.servings })));
        return { proposal: decide(db, id, "saved"), recipe: null };
      }
    }
  })();
}

const describe = (p: ChefProposalDetail): string => {
  switch (p.kind) {
    case "recipe": return `your change to "${p.title}" (${p.summary})`;
    case "note": return `your note on "${p.title}"`;
    case "shopping": return `your shopping items (${p.items.map((i) => i.name).join(", ")})`;
    case "week": return `your plan for this week (${p.recipes.map((r) => r.title).join(", ")})`;
  }
};

/** What the cook did with cards since Chef last heard, for the next message. */
export function decisionsSince(db: DB, chatId: string, since: string): string[] {
  const rows = db
    .prepare("SELECT p.* FROM chef_proposals p JOIN chef_messages m ON m.id = p.message_id WHERE m.chat_id = ? AND p.decided_at > ? ORDER BY p.decided_at")
    .all(chatId, since) as Row[];
  return rows.map((r) => {
    const what = describe(toProposal(r));
    if (r.status === "saved") return `The cook saved ${what}${r.saved_version ? `; it is now version ${r.saved_version}` : ""}`;
    if (r.status === "skipped") return `The cook skipped ${what}`;
    return `The app could not save ${what}, because the recipe changed after you read it`;
  });
}
