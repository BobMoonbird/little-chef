import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Hono } from "hono";
import type { Context } from "hono";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import {
  type ChefMessage,
  ChefSendSchema,
  DraftSchema,
  LinkImportSchema,
  NoteInputSchema,
  SaveVersionSchema,
  SyncRequestSchema,
  TimerInputSchema,
  TimerPrefSchema,
} from "@little-chef/shared";
import type { Config } from "./config";
import type { DB } from "./db";
import { cloudflareAccess } from "./auth";
import { getImage, storeImage } from "./images";
import { createImport, discardImport, getImport, openImports, retryImport, saveImport } from "./imports";
import {
  addNote,
  addVersion,
  archiveRecipe,
  deleteNote,
  getRecipe,
  listRecipes,
  listVersions,
  markCooked,
  restoreVersion,
  searchRecipes,
  setRating,
  setTimerPref,
} from "./recipes";
import { loadKitchen, syncKitchen } from "./kitchen";
import { ask, deleteChat, followAnswer, getChat, listChats, retry } from "./chef/chat";
import { saveProposal, skipProposal } from "./chef/proposals";
import { deleteTimer, saveSubscription, upsertTimer, vapidPublicKey } from "./push";
import { lastClaudeOk } from "./claude";
import { lastBackup } from "./backup-lib";
import { log } from "./log";

const MAX_SCREENSHOTS = 6;
const MAX_UPLOAD = 25 * 1024 * 1024;

async function body<T extends z.ZodType>(c: Context, schema: T): Promise<z.infer<T> | Response> {
  let json: unknown;
  try {
    json = await c.req.json();
  } catch {
    return c.json({ error: "Expected JSON" }, 400);
  }
  const r = schema.safeParse(json);
  if (!r.success) return c.json({ error: "Invalid input", issues: r.error.issues }, 400);
  return r.data;
}

export function createApp(db: DB, config: Config) {
  const app = new Hono();

  app.onError((err, c) => {
    log.error("request failed", { path: c.req.path, err: String(err), stack: err.stack });
    return c.json({ error: "Something went wrong on the server." }, 500);
  });

  // Health for local monitoring scripts on the Mac mini. Requests that came
  // through Cloudflare carry cf-ray and must pass the sign-in check like any other.
  app.get("/health", async (c, next) => {
    if (c.req.header("cf-ray")) return next();
    return c.json(await health(db, config));
  });

  app.use("*", cloudflareAccess());

  // The service worker answers page loads from its cache, so a page reload never
  // reaches Cloudflare Access to renew an expired sign-in. The app sends you
  // here instead: the service worker lets it through, Access signs you in on the
  // way, and this sends you back where you were.
  app.get("/signin", (c) => {
    const to = c.req.query("to") ?? "/";
    return c.redirect(/^\/(?!\/)/.test(to) ? to : "/");
  });

  app.get("/health", async (c) => c.json(await health(db, config)));
  app.get("/api/health", async (c) => c.json(await health(db, config)));

  // ---- recipes -----------------------------------------------------------
  app.get("/api/recipes", (c) => c.json({ recipes: listRecipes(db) }));
  app.get("/api/recipes/search", (c) => c.json({ ids: searchRecipes(db, c.req.query("q") ?? "") }));
  app.get("/api/recipes/:id", (c) => {
    const r = getRecipe(db, c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });
  app.delete("/api/recipes/:id", (c) => (archiveRecipe(db, c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404)));

  app.get("/api/recipes/:id/versions", (c) => c.json({ versions: listVersions(db, c.req.param("id")) }));
  app.post("/api/recipes/:id/versions", async (c) => {
    const b = await body(c, SaveVersionSchema);
    if (b instanceof Response) return b;
    const r = addVersion(db, c.req.param("id"), b.body, b.changelog);
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });
  app.post("/api/recipes/:id/versions/:vid/restore", (c) => {
    const r = restoreVersion(db, c.req.param("id"), c.req.param("vid"));
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });

  app.post("/api/recipes/:id/notes", async (c) => {
    const b = await body(c, NoteInputSchema);
    if (b instanceof Response) return b;
    const r = addNote(db, c.req.param("id"), b.text, b.pinned ?? true);
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });
  app.delete("/api/recipes/:id/notes/:nid", (c) => {
    const r = deleteNote(db, c.req.param("id"), c.req.param("nid"));
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });

  app.put("/api/recipes/:id/timer-prefs", async (c) => {
    const b = await body(c, TimerPrefSchema);
    if (b instanceof Response) return b;
    const r = setTimerPref(db, c.req.param("id"), b.step, b.seconds);
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });
  app.post("/api/recipes/:id/cooked", (c) => {
    const r = markCooked(db, c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });
  app.put("/api/recipes/:id/rating", async (c) => {
    const b = await body(c, z.object({ rating: z.number().min(1).max(5).nullable() }));
    if (b instanceof Response) return b;
    const r = setRating(db, c.req.param("id"), b.rating);
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });

  // A recipe typed by hand goes in as v1 like any import.
  app.post("/api/recipes", async (c) => {
    const b = await body(c, z.object({ draft: DraftSchema }));
    if (b instanceof Response) return b;
    const { createRecipe } = await import("./recipes");
    return c.json(createRecipe(db, { ...b.draft, source: { ...b.draft.source, type: "manual" } }));
  });

  // ---- pantry, shopping list, week plan -----------------------------------
  // Phones send queued ops and get the whole kitchen back.
  app.get("/api/kitchen", (c) => c.json({ state: loadKitchen(db), applied: [] }));
  app.post("/api/kitchen/sync", async (c) => {
    const b = await body(c, SyncRequestSchema);
    if (b instanceof Response) return b;
    return c.json(syncKitchen(db, b.ops));
  });

  // ---- chef ---------------------------------------------------------------
  // Asking returns at once; the answer runs on the server whether or not the
  // phone keeps listening. The stream is a live view of it, and the chat itself
  // always has the latest text for a phone whose stream was cut.
  app.get("/api/chef/chats", (c) => c.json({ chats: listChats(db) }));
  app.get("/api/chef/chats/:id", (c) => {
    const chat = getChat(db, c.req.param("id"));
    return chat ? c.json(chat) : c.json({ error: "Not found" }, 404);
  });
  app.delete("/api/chef/chats/:id", (c) => (deleteChat(db, c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404)));
  app.post("/api/chef/ask", async (c) => {
    const b = await body(c, ChefSendSchema);
    if (b instanceof Response) return b;
    const r = ask(db, b);
    return r === "busy" ? c.json({ error: "Chef is still answering." }, 409) : c.json(r);
  });
  app.post("/api/chef/chats/:id/retry", (c) => {
    const r = retry(db, c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "Nothing to try again." }, 409);
  });
  app.post("/api/chef/proposals/:id/save", (c) => {
    const r = saveProposal(db, c.req.param("id"));
    return r ? c.json(r) : c.json({ error: "Not found" }, 404);
  });
  app.post("/api/chef/proposals/:id/skip", (c) => {
    const p = skipProposal(db, c.req.param("id"));
    return p ? c.json({ proposal: p, recipe: null }) : c.json({ error: "Not found" }, 404);
  });
  app.get("/api/chef/answers/:id/stream", (c) => {
    const res = streamSSE(c, async (s) => {
      const following: { stop: (() => void) | null } = { stop: null };
      const finished = new Promise<void>((resolve) => {
        s.onAbort(resolve);
        following.stop = followAnswer(c.req.param("id"), (m) => {
          void s.writeSSE({ data: JSON.stringify(m) });
          if (m.status !== "running") resolve();
        });
        if (!following.stop) resolve();
      });
      const ping = setInterval(() => void s.write(": ping\n\n"), 10_000);
      await finished;
      clearInterval(ping);
      following.stop?.();
      // Tells the phone to read the saved chat, also when the answer had already finished.
      await s.writeSSE({ event: "end", data: "" });
    });
    // Proxies must pass each event on as it comes instead of collecting or compressing them.
    // Set here because streamSSE sets its own Cache-Control.
    res.headers.set("Cache-Control", "no-cache, no-transform");
    res.headers.set("X-Accel-Buffering", "no");
    return res;
  });

  // ---- imports -----------------------------------------------------------
  app.get("/api/imports", (c) => c.json({ imports: openImports(db) }));
  app.get("/api/imports/:id", (c) => {
    const j = getImport(db, c.req.param("id"));
    return j ? c.json(j) : c.json({ error: "Not found" }, 404);
  });

  app.post("/api/imports/screenshots", async (c) => {
    const form = await c.req.parseBody({ all: true });
    const files = ([] as unknown[]).concat(form["files"] ?? []).filter((f): f is File => f instanceof File);
    if (!files.length) return c.json({ error: "Pick at least one screenshot." }, 400);
    if (files.length > MAX_SCREENSHOTS) return c.json({ error: `Up to ${MAX_SCREENSHOTS} screenshots per recipe.` }, 400);
    const ids: string[] = [];
    for (const f of files) {
      if (f.size > MAX_UPLOAD) return c.json({ error: "A screenshot is larger than 25 MB." }, 400);
      const img = await storeImage(db, config.mediaDir, Buffer.from(await f.arrayBuffer()), { mime: f.type, name: f.name, origin: "screenshot" });
      ids.push(img.id);
    }
    return c.json(createImport(db, "screenshots", { imageIds: ids }));
  });

  app.post("/api/imports/link", async (c) => {
    const b = await body(c, LinkImportSchema);
    if (b instanceof Response) return b;
    return c.json(createImport(db, "link", { url: b.url }));
  });

  app.post("/api/imports/:id/save", async (c) => {
    const b = await body(c, z.object({ draft: DraftSchema }));
    if (b instanceof Response) return b;
    const r = saveImport(db, c.req.param("id"), b.draft);
    return r ? c.json(r) : c.json({ error: "This import is not ready to save." }, 409);
  });
  app.post("/api/imports/:id/retry", (c) => {
    const j = retryImport(db, c.req.param("id"));
    return j ? c.json(j) : c.json({ error: "Not found" }, 404);
  });
  app.delete("/api/imports/:id", (c) => (discardImport(db, c.req.param("id")) ? c.json({ ok: true }) : c.json({ error: "Not found" }, 404)));

  // ---- timers and push ---------------------------------------------------
  app.get("/api/push/key", (c) => c.json({ key: vapidPublicKey(db) }));
  app.post("/api/push/subscribe", async (c) => {
    const b = await body(c, z.object({ endpoint: z.url(), keys: z.object({ p256dh: z.string(), auth: z.string() }) }));
    if (b instanceof Response) return b;
    saveSubscription(db, b);
    return c.json({ ok: true });
  });
  app.put("/api/timers/:id", async (c) => {
    const b = await body(c, TimerInputSchema);
    if (b instanceof Response) return b;
    upsertTimer(db, { ...b, id: c.req.param("id") });
    return c.json({ ok: true });
  });
  app.delete("/api/timers/:id", (c) => {
    deleteTimer(db, c.req.param("id"));
    return c.json({ ok: true });
  });

  // ---- media -------------------------------------------------------------
  app.get("/media/:id{[0-9a-f-]+}/:variant?", async (c) => {
    const img = getImage(db, c.req.param("id"));
    if (!img) return c.notFound();
    const thumb = c.req.param("variant") === "thumb";
    const file = path.join(config.mediaDir, thumb ? img.thumb_path : img.path);
    try {
      const data = await fsp.readFile(file);
      return c.body(data, 200, {
        "Content-Type": thumb ? "image/webp" : img.mime,
        "Cache-Control": "private, max-age=31536000, immutable",
      });
    } catch {
      return c.notFound();
    }
  });

  app.all("/api/*", (c) => c.json({ error: "Not found" }, 404));

  // ---- web app -----------------------------------------------------------
  app.get("*", async (c) => serveWeb(c, config.webDir));

  return app;
}

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".webmanifest": "application/manifest+json",
  ".json": "application/json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".txt": "text/plain; charset=utf-8",
};

async function serveWeb(c: Context, webDir: string) {
  const rel = decodeURIComponent(new URL(c.req.url).pathname);
  let file = path.normalize(path.join(webDir, rel));
  if (!file.startsWith(webDir)) return c.notFound();
  let isFile = false;
  try {
    isFile = (await fsp.stat(file)).isFile();
  } catch {
    /* not a file */
  }
  if (!isFile) {
    // Single-page app: unknown paths get the page that owns them.
    file = path.join(webDir, rel.startsWith("/shop") && fs.existsSync(path.join(webDir, "shop.html")) ? "shop.html" : "index.html");
    if (!fs.existsSync(file)) return c.text("The web app is not built yet. Run: pnpm build", 503);
  }
  const ext = path.extname(file);
  const immutable = rel.startsWith("/assets/");
  const noCache = ext === ".html" || rel.endsWith("sw.js") || ext === ".webmanifest";
  return c.body(await fsp.readFile(file), 200, {
    "Content-Type": TYPES[ext] ?? "application/octet-stream",
    "Cache-Control": immutable ? "public, max-age=31536000, immutable" : noCache ? "no-cache" : "public, max-age=3600",
  });
}

async function health(db: DB, config: Config) {
  let dbOk = false;
  try {
    db.prepare("SELECT 1").get();
    dbOk = true;
  } catch {
    /* reported below */
  }
  let freeGb: number | null = null;
  try {
    const s = await fsp.statfs(config.dataDir);
    freeGb = Math.round(((s.bavail * s.bsize) / 1e9) * 10) / 10;
  } catch {
    /* not available */
  }
  const backup = lastBackup(config.backup.dir);
  const backupAgeH = backup ? (Date.now() - new Date(backup).getTime()) / 3.6e6 : null;
  return {
    ok: dbOk && (freeGb == null || freeGb > 1),
    db: dbOk,
    diskFreeGb: freeGb,
    lastBackup: backup,
    backupStale: backupAgeH == null || backupAgeH > 48,
    lastClaudeOk: lastClaudeOk(db),
    claudeConfigured: config.anthropic.configured,
    recipes: (db.prepare("SELECT COUNT(*) AS n FROM recipes WHERE archived = 0").get() as { n: number }).n,
  };
}
