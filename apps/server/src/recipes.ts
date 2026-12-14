import type { Draft, Note, Recipe, RecipeBody, VersionSummary } from "@little-chef/shared";
import { RecipeBodySchema, SourceSchema } from "@little-chef/shared";
import { type DB, newId, now } from "./db";

interface RecipeRow {
  id: string;
  title: string;
  source_json: string;
  source_image_ids: string;
  hero_image_id: string | null;
  current_version_id: string;
  timer_prefs: string;
  rating: number | null;
  last_cooked_at: string | null;
  created_at: string;
  updated_at: string;
}

interface VersionRow {
  id: string;
  recipe_id: string;
  number: number;
  changelog: string;
  created_from: VersionSummary["createdFrom"];
  body_json: string;
  created_at: string;
}

const versionSummary = (v: VersionRow): VersionSummary => ({
  id: v.id,
  number: v.number,
  changelog: v.changelog,
  createdFrom: v.created_from,
  createdAt: v.created_at,
});

function notesFor(db: DB, recipeId: string): Note[] {
  return (db.prepare("SELECT * FROM notes WHERE recipe_id = ? ORDER BY pinned DESC, created_at DESC").all(recipeId) as Array<{
    id: string; text: string; pinned: number; created_at: string;
  }>).map((n) => ({ id: n.id, text: n.text, pinned: Boolean(n.pinned), createdAt: n.created_at }));
}

function hydrate(db: DB, row: RecipeRow): Recipe {
  const v = db.prepare("SELECT * FROM recipe_versions WHERE id = ?").get(row.current_version_id) as VersionRow;
  return {
    id: row.id,
    body: RecipeBodySchema.parse(JSON.parse(v.body_json)),
    source: SourceSchema.parse(JSON.parse(row.source_json)),
    sourceImageIds: JSON.parse(row.source_image_ids),
    heroImageId: row.hero_image_id,
    version: versionSummary(v),
    notes: notesFor(db, row.id),
    timerPrefs: JSON.parse(row.timer_prefs),
    rating: row.rating,
    lastCookedAt: row.last_cooked_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listRecipes(db: DB): Recipe[] {
  const rows = db.prepare("SELECT * FROM recipes WHERE archived = 0 ORDER BY COALESCE(last_cooked_at, created_at) DESC").all() as RecipeRow[];
  return rows.map((r) => hydrate(db, r));
}

export function getRecipe(db: DB, id: string): Recipe | null {
  const row = db.prepare("SELECT * FROM recipes WHERE id = ? AND archived = 0").get(id) as RecipeRow | undefined;
  return row ? hydrate(db, row) : null;
}

function indexForSearch(db: DB, recipeId: string): void {
  const r = getRecipe(db, recipeId);
  db.prepare("DELETE FROM recipes_fts WHERE recipe_id = ?").run(recipeId);
  if (!r) return;
  db.prepare("INSERT INTO recipes_fts (recipe_id, title, ingredients, steps, notes) VALUES (?, ?, ?, ?, ?)").run(
    recipeId,
    [r.body.title, r.body.cuisine, ...r.body.tags].filter(Boolean).join(" "),
    r.body.ingredients.map((i) => i.name).join(" \n"),
    r.body.steps.map((s) => `${s.title} ${s.text}`).join(" \n"),
    r.notes.map((n) => n.text).join(" \n"),
  );
}

/** Save an approved import draft as a new recipe at v1. */
export function createRecipe(db: DB, draft: Draft): Recipe {
  const id = newId();
  const vid = newId();
  const t = now();
  db.transaction(() => {
    db.prepare(
      `INSERT INTO recipes (id, title, source_json, source_image_ids, hero_image_id, current_version_id, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    ).run(id, draft.body.title, JSON.stringify(draft.source), JSON.stringify(draft.sourceImageIds), draft.heroImageId, vid, t, t);
    db.prepare(
      `INSERT INTO recipe_versions (id, recipe_id, number, changelog, created_from, body_json, created_at) VALUES (?, ?, 1, ?, 'import', ?, ?)`,
    ).run(vid, id, draft.source.type === "manual" ? "Written by hand" : "Imported from source", JSON.stringify(draft.body), t);
    indexForSearch(db, id);
  })();
  return getRecipe(db, id)!;
}

/** Every edit makes a new version; the old ones stay so any change can be undone. */
export function addVersion(db: DB, recipeId: string, body: RecipeBody, changelog: string, from: VersionSummary["createdFrom"] = "manual"): Recipe | null {
  const exists = db.prepare("SELECT id FROM recipes WHERE id = ?").get(recipeId);
  if (!exists) return null;
  const vid = newId();
  const t = now();
  db.transaction(() => {
    const { n } = db.prepare("SELECT COALESCE(MAX(number), 0) + 1 AS n FROM recipe_versions WHERE recipe_id = ?").get(recipeId) as { n: number };
    db.prepare(
      `INSERT INTO recipe_versions (id, recipe_id, number, changelog, created_from, body_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).run(vid, recipeId, n, changelog, from, JSON.stringify(body), t);
    db.prepare("UPDATE recipes SET current_version_id = ?, title = ?, updated_at = ? WHERE id = ?").run(vid, body.title, t, recipeId);
    indexForSearch(db, recipeId);
  })();
  return getRecipe(db, recipeId);
}

export function listVersions(db: DB, recipeId: string): Array<VersionSummary & { body: RecipeBody }> {
  return (db.prepare("SELECT * FROM recipe_versions WHERE recipe_id = ? ORDER BY number DESC").all(recipeId) as VersionRow[]).map((v) => ({
    ...versionSummary(v),
    body: RecipeBodySchema.parse(JSON.parse(v.body_json)),
  }));
}

export function restoreVersion(db: DB, recipeId: string, versionId: string): Recipe | null {
  const v = db.prepare("SELECT * FROM recipe_versions WHERE id = ? AND recipe_id = ?").get(versionId, recipeId) as VersionRow | undefined;
  if (!v) return null;
  return addVersion(db, recipeId, RecipeBodySchema.parse(JSON.parse(v.body_json)), `Restored v${v.number}`, "restore");
}

export function addNote(db: DB, recipeId: string, text: string, pinned = true): Recipe | null {
  if (!db.prepare("SELECT id FROM recipes WHERE id = ?").get(recipeId)) return null;
  db.prepare("INSERT INTO notes (id, recipe_id, text, pinned, created_at) VALUES (?, ?, ?, ?, ?)").run(newId(), recipeId, text, pinned ? 1 : 0, now());
  touch(db, recipeId);
  indexForSearch(db, recipeId);
  return getRecipe(db, recipeId);
}

export function deleteNote(db: DB, recipeId: string, noteId: string): Recipe | null {
  db.prepare("DELETE FROM notes WHERE id = ? AND recipe_id = ?").run(noteId, recipeId);
  touch(db, recipeId);
  indexForSearch(db, recipeId);
  return getRecipe(db, recipeId);
}

export function setTimerPref(db: DB, recipeId: string, step: number, seconds: number | null): Recipe | null {
  const row = db.prepare("SELECT timer_prefs FROM recipes WHERE id = ?").get(recipeId) as { timer_prefs: string } | undefined;
  if (!row) return null;
  const prefs = JSON.parse(row.timer_prefs) as Record<string, number>;
  if (seconds == null) delete prefs[String(step)];
  else prefs[String(step)] = seconds;
  db.prepare("UPDATE recipes SET timer_prefs = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(prefs), now(), recipeId);
  return getRecipe(db, recipeId);
}

export function markCooked(db: DB, recipeId: string): Recipe | null {
  const t = now();
  db.prepare("UPDATE recipes SET last_cooked_at = ?, updated_at = ? WHERE id = ?").run(t, t, recipeId);
  return getRecipe(db, recipeId);
}

export function setRating(db: DB, recipeId: string, rating: number | null): Recipe | null {
  db.prepare("UPDATE recipes SET rating = ?, updated_at = ? WHERE id = ?").run(rating, now(), recipeId);
  return getRecipe(db, recipeId);
}

/** Archive rather than delete: the source and its images are never thrown away. */
export function archiveRecipe(db: DB, recipeId: string): boolean {
  const r = db.prepare("UPDATE recipes SET archived = 1, updated_at = ? WHERE id = ?").run(now(), recipeId);
  db.prepare("DELETE FROM recipes_fts WHERE recipe_id = ?").run(recipeId);
  return r.changes > 0;
}

function touch(db: DB, recipeId: string) {
  db.prepare("UPDATE recipes SET updated_at = ? WHERE id = ?").run(now(), recipeId);
}

/** Full-text search over title, ingredients, steps and notes. Returns recipe ids, best first. */
export function searchRecipes(db: DB, q: string): string[] {
  const terms = q
    .toLowerCase()
    .split(/\s+/)
    .map((t) => t.replace(/["*^():]/g, ""))
    .filter(Boolean);
  if (!terms.length) return [];
  const match = terms.map((t) => `"${t}"*`).join(" ");
  return (db.prepare("SELECT recipe_id FROM recipes_fts WHERE recipes_fts MATCH ? ORDER BY bm25(recipes_fts, 0, 10, 4, 1, 2)").all(match) as Array<{ recipe_id: string }>).map(
    (r) => r.recipe_id,
  );
}
