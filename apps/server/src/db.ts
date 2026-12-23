import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export type DB = Database.Database;

/**
 * Schema migrations, applied in order and recorded in `schema_migrations`.
 * Never edit a migration that has shipped; add a new one.
 *
 * Recipe content (ingredients and steps) lives as JSON inside each version, so a
 * version is a complete snapshot that can be restored as is. A canonical
 * ingredient table arrives with the pantry in phase 2.
 */
const MIGRATIONS: Array<{ id: number; name: string; sql: string }> = [
  {
    id: 1,
    name: "recipes, versions, images, imports",
    sql: `
CREATE TABLE images (
  id TEXT PRIMARY KEY,
  path TEXT NOT NULL,          -- relative to the media folder
  thumb_path TEXT NOT NULL,
  mime TEXT NOT NULL,
  width INTEGER, height INTEGER,
  phash TEXT,                  -- 64-bit difference hash, hex
  sha256 TEXT NOT NULL,
  origin TEXT NOT NULL,        -- screenshot | web | upload
  source_url TEXT,
  created_at TEXT NOT NULL
);
CREATE INDEX images_phash ON images(phash);
CREATE INDEX images_sha ON images(sha256);

CREATE TABLE recipes (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  source_json TEXT NOT NULL,         -- Source, kept read-only
  source_image_ids TEXT NOT NULL,    -- JSON array of image ids
  hero_image_id TEXT REFERENCES images(id),
  current_version_id TEXT,
  timer_prefs TEXT NOT NULL DEFAULT '{}',
  rating REAL,
  last_cooked_at TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE recipe_versions (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  number INTEGER NOT NULL,
  changelog TEXT NOT NULL,
  created_from TEXT NOT NULL,        -- import | manual | restore | tweak
  body_json TEXT NOT NULL,           -- RecipeBody
  created_at TEXT NOT NULL,
  UNIQUE(recipe_id, number)
);

CREATE TABLE notes (
  id TEXT PRIMARY KEY,
  recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
  text TEXT NOT NULL,
  pinned INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);
CREATE INDEX notes_recipe ON notes(recipe_id);

-- Background jobs for imports: worked by the server process itself.
CREATE TABLE imports (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                -- screenshots | link
  status TEXT NOT NULL,              -- queued | running | ready | failed | saved | discarded
  url TEXT,
  image_ids TEXT NOT NULL DEFAULT '[]',
  draft_json TEXT,
  error TEXT,
  duplicate_of TEXT,
  recipe_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX imports_status ON imports(status);

CREATE VIRTUAL TABLE recipes_fts USING fts5(recipe_id UNINDEXED, title, ingredients, steps, notes, tokenize = 'unicode61 remove_diacritics 2');

CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  keys_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE timers (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  ends_at INTEGER NOT NULL,          -- epoch ms
  recipe_id TEXT,
  notified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE TABLE settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Token usage per Claude call, so cost per feature is visible.
CREATE TABLE ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at TEXT NOT NULL,
  feature TEXT NOT NULL,
  model TEXT NOT NULL,
  input_tokens INTEGER NOT NULL,
  output_tokens INTEGER NOT NULL,
  cache_read_tokens INTEGER NOT NULL DEFAULT 0,
  ok INTEGER NOT NULL
);
`,
  },
  {
    id: 2,
    name: "pantry, shopping list, week plan",
    sql: `
-- Each row holds one item as JSON in the shape of packages/shared/src/kitchen.ts.
-- The same reducer runs on the phone and here, so rows are written whole.
CREATE TABLE pantry_items (key TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE shop_items (id TEXT PRIMARY KEY, json TEXT NOT NULL);
CREATE TABLE week_plan (recipe_id TEXT PRIMARY KEY, json TEXT NOT NULL);
-- settings and tombstones
CREATE TABLE kitchen_meta (key TEXT PRIMARY KEY, json TEXT NOT NULL);
-- Ops already applied, so a retried sync is not applied twice.
CREATE TABLE applied_ops (op_id TEXT PRIMARY KEY, at INTEGER NOT NULL);
`,
  },
  {
    id: 3,
    name: "chef chats",
    sql: `
CREATE TABLE chef_chats (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,  -- asked from this recipe
  opened_json TEXT NOT NULL DEFAULT '{}',                    -- what Chef has read, see chef/sources.ts
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);
CREATE INDEX chef_chats_updated ON chef_chats(updated_at);

CREATE TABLE chef_messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  id TEXT NOT NULL UNIQUE,
  chat_id TEXT NOT NULL REFERENCES chef_chats(id) ON DELETE CASCADE,
  role TEXT NOT NULL,                -- user | assistant
  text TEXT NOT NULL,                -- as shown
  labels_json TEXT NOT NULL DEFAULT '[]',
  status TEXT NOT NULL,              -- running | done | failed
  error TEXT,
  -- The API messages behind this one, kept exactly as sent and received: later
  -- questions must send them back unchanged.
  api_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL
);
CREATE INDEX chef_messages_chat ON chef_messages(chat_id, seq);

ALTER TABLE ai_usage ADD COLUMN cache_write_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN web_searches INTEGER NOT NULL DEFAULT 0;
ALTER TABLE ai_usage ADD COLUMN cost_usd REAL;      -- list price; null for a model without a known price
ALTER TABLE ai_usage ADD COLUMN message_id TEXT;    -- the Chef answer this call was for
`,
  },
  {
    id: 4,
    name: "chef cards",
    sql: `
CREATE TABLE chef_proposals (
  id TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES chef_messages(id) ON DELETE CASCADE,
  detail_json TEXT NOT NULL,         -- ChefProposalDetail
  body_json TEXT,                    -- the new RecipeBody of a recipe change
  status TEXT NOT NULL,              -- pending | saved | skipped | stale
  saved_version INTEGER,
  created_at TEXT NOT NULL,
  decided_at TEXT
);
CREATE INDEX chef_proposals_message ON chef_proposals(message_id);
`,
  },
];

export function openDb(file: string): DB {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  db.pragma("journal_mode = WAL");
  db.pragma("synchronous = NORMAL");
  db.pragma("foreign_keys = ON");
  db.pragma("busy_timeout = 5000");
  migrate(db);
  return db;
}

export function migrate(db: DB): number[] {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`);
  const done = new Set(db.prepare("SELECT id FROM schema_migrations").all().map((r) => (r as { id: number }).id));
  const applied: number[] = [];
  for (const m of MIGRATIONS) {
    if (done.has(m.id)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      db.prepare("INSERT INTO schema_migrations (id, name, applied_at) VALUES (?, ?, ?)").run(m.id, m.name, now());
    })();
    applied.push(m.id);
  }
  return applied;
}

export const now = () => new Date().toISOString();
export const newId = () => randomUUID();

export function getSetting(db: DB, key: string): string | null {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

export function setSetting(db: DB, key: string, value: string): void {
  db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
}
