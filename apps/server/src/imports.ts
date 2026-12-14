import fs from "node:fs/promises";
import path from "node:path";
import Anthropic from "@anthropic-ai/sdk";
import type { Draft, ImportJob, Recipe } from "@little-chef/shared";
import { DraftSchema } from "@little-chef/shared";
import { type DB, newId, now } from "./db";
import { extractFromImages, extractFromPageText, titleSteps } from "./claude";
import { draftFromExtraction } from "./importers/draft";
import { draftFromStructured, fetchPage, instructionsOf, parsePage, imageUrlOf } from "./importers/link";
import { fetchImage, findDuplicateRecipe, getImage, storeImage } from "./images";
import { createRecipe } from "./recipes";
import { log } from "./log";

interface ImportRow {
  id: string;
  kind: ImportJob["kind"];
  status: ImportJob["status"];
  url: string | null;
  image_ids: string;
  draft_json: string | null;
  error: string | null;
  duplicate_of: string | null;
  recipe_id: string | null;
  attempts: number;
  created_at: string;
}

const toJob = (r: ImportRow): ImportJob => ({
  id: r.id,
  kind: r.kind,
  status: r.status,
  url: r.url,
  imageIds: JSON.parse(r.image_ids),
  draft: r.draft_json ? DraftSchema.parse(JSON.parse(r.draft_json)) : null,
  error: r.error,
  duplicateOf: r.duplicate_of,
  recipeId: r.recipe_id,
  createdAt: r.created_at,
});

export function getImport(db: DB, id: string): ImportJob | null {
  const r = db.prepare("SELECT * FROM imports WHERE id = ?").get(id) as ImportRow | undefined;
  return r ? toJob(r) : null;
}

/** Imports waiting for you: being read, ready to review, or failed. */
export function openImports(db: DB): ImportJob[] {
  return (db.prepare("SELECT * FROM imports WHERE status IN ('queued','running','ready','failed') ORDER BY created_at DESC").all() as ImportRow[]).map(toJob);
}

export function createImport(db: DB, kind: ImportJob["kind"], opts: { url?: string; imageIds?: string[] }): ImportJob {
  const id = newId();
  const t = now();
  db.prepare("INSERT INTO imports (id, kind, status, url, image_ids, created_at, updated_at) VALUES (?, ?, 'queued', ?, ?, ?, ?)").run(
    id,
    kind,
    opts.url ?? null,
    JSON.stringify(opts.imageIds ?? []),
    t,
    t,
  );
  kick();
  return getImport(db, id)!;
}

export function retryImport(db: DB, id: string): ImportJob | null {
  db.prepare("UPDATE imports SET status = 'queued', error = NULL, attempts = 0, updated_at = ? WHERE id = ? AND status = 'failed'").run(now(), id);
  kick();
  return getImport(db, id);
}

export function discardImport(db: DB, id: string): boolean {
  return db.prepare("UPDATE imports SET status = 'discarded', updated_at = ? WHERE id = ? AND status IN ('ready','failed','queued')").run(now(), id).changes > 0;
}

/** Save the reviewed draft as a recipe. Nothing enters the vault without this step. */
export function saveImport(db: DB, id: string, draft: Draft): Recipe | null {
  const job = getImport(db, id);
  if (!job || job.status !== "ready") return null;
  const recipe = createRecipe(db, draft);
  db.prepare("UPDATE imports SET status = 'saved', recipe_id = ?, draft_json = ?, updated_at = ? WHERE id = ?").run(recipe.id, JSON.stringify(draft), now(), id);
  return recipe;
}

// ---------------------------------------------------------------------------
// Worker: one job at a time, in this process. Jobs survive restarts because
// they live in SQLite; anything left "running" by a crash is re-queued at boot.

let ctx: { db: DB; mediaDir: string } | null = null;
let busy = false;

export function startImportWorker(db: DB, mediaDir: string) {
  ctx = { db, mediaDir };
  db.prepare("UPDATE imports SET status = 'queued' WHERE status = 'running'").run();
  kick();
}

function kick() {
  if (ctx && !busy) setImmediate(() => void work());
}

async function work() {
  if (!ctx || busy) return;
  busy = true;
  try {
    for (;;) {
      const row = ctx.db.prepare("SELECT * FROM imports WHERE status = 'queued' ORDER BY created_at LIMIT 1").get() as ImportRow | undefined;
      if (!row) break;
      ctx.db.prepare("UPDATE imports SET status = 'running', attempts = attempts + 1, updated_at = ? WHERE id = ?").run(now(), row.id);
      try {
        const draft = row.kind === "screenshots" ? await runScreenshots(ctx.db, row) : await runLink(ctx.db, ctx.mediaDir, row);
        const dup = findDuplicateRecipe(ctx.db, draft.sourceImageIds) ?? findRecipeBySourceUrl(ctx.db, draft.source.url);
        ctx.db.prepare("UPDATE imports SET status = 'ready', draft_json = ?, duplicate_of = ?, error = NULL, updated_at = ? WHERE id = ?").run(
          JSON.stringify(draft),
          dup,
          now(),
          row.id,
        );
        log.info("import ready", { id: row.id, kind: row.kind });
      } catch (err) {
        const transient = err instanceof Anthropic.APIConnectionError || err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError;
        const retry = transient && row.attempts + 1 < 3;
        ctx.db.prepare("UPDATE imports SET status = ?, error = ?, updated_at = ? WHERE id = ?").run(retry ? "queued" : "failed", friendly(err), now(), row.id);
        log.warn("import failed", { id: row.id, err: String(err), retry });
        if (retry) await new Promise((r) => setTimeout(r, 5000));
      }
    }
  } finally {
    busy = false;
  }
}

function friendly(err: unknown): string {
  if (err instanceof Anthropic.AuthenticationError) return "The server's Claude API key was rejected. Check ANTHROPIC_API_KEY.";
  if (err instanceof Anthropic.RateLimitError) return "Claude is busy right now. Try again in a minute.";
  if (err instanceof Anthropic.APIConnectionError) return "Could not reach Claude. Check the Mac mini's internet connection.";
  if (err instanceof Anthropic.APIError) return `Claude returned an error (${err.status ?? "unknown"}).`;
  return err instanceof Error ? err.message : String(err);
}

function findRecipeBySourceUrl(db: DB, url: string | null): string | null {
  if (!url) return null;
  const r = db.prepare("SELECT id FROM recipes WHERE archived = 0 AND json_extract(source_json, '$.url') = ?").get(url) as { id: string } | undefined;
  return r?.id ?? null;
}

async function readImage(id: string) {
  const img = getImage(ctx!.db, id);
  if (!img) throw new Error("A screenshot of this import is missing.");
  const data = await fs.readFile(path.join(ctx!.mediaDir, img.path));
  const mime = img.mime as "image/jpeg" | "image/png" | "image/webp" | "image/gif";
  return { data, mime };
}

async function runScreenshots(db: DB, row: ImportRow): Promise<Draft> {
  const ids = JSON.parse(row.image_ids) as string[];
  const images = await Promise.all(ids.map(readImage));
  const x = await extractFromImages(db, images);
  if (!x.isRecipe) throw new Error("No recipe found in these screenshots.");
  return draftFromExtraction(x, { type: "screenshot", name: null, author: null, url: null }, ids, null);
}

async function runLink(db: DB, mediaDir: string, row: ImportRow): Promise<Draft> {
  const { html, finalUrl } = await fetchPage(row.url!);
  const page = parsePage(html);

  const saveWebImage = async (url: string | null): Promise<string | null> => {
    if (!url) return null;
    try {
      const abs = new URL(url, finalUrl).toString();
      const got = await fetchImage(abs);
      if (!got) return null;
      return (await storeImage(db, mediaDir, got.buf, { mime: got.mime, origin: "web", sourceUrl: abs })).id;
    } catch {
      return null;
    }
  };

  const heroUrl = (page.recipe && imageUrlOf(page.recipe.image)) ?? page.imageUrl;
  const hero = await saveWebImage(heroUrl);

  if (page.recipe) {
    const raw = instructionsOf(page.recipe);
    const needTitles = raw.some((s) => !s.name);
    const [titles, stepImages] = await Promise.all([
      needTitles ? titleSteps(db, raw.map((s) => s.text)) : Promise.resolve(null),
      Promise.all(raw.map((s) => saveWebImage(s.imageUrl))),
    ]);
    return draftFromStructured(page.recipe, finalUrl, page.siteName, titles, { hero, steps: stepImages });
  }

  // No structured data: let Claude read the page text.
  if (page.text.length < 200) throw new Error("This page has no readable recipe. It may need a login or block readers.");
  const x = await extractFromPageText(db, finalUrl, page.text);
  if (!x.isRecipe) throw new Error("No recipe found on this page.");
  return draftFromExtraction(
    x,
    { type: "link", name: page.siteName ?? new URL(finalUrl).hostname.replace(/^www\./, ""), author: null, url: finalUrl },
    hero ? [hero] : [],
    hero,
  );
}
