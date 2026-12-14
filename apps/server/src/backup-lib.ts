import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import Database from "better-sqlite3";

/**
 * Backups go to an iCloud Drive folder as finished snapshots only:
 *
 *   Little Chef Backups/
 *     2026-12-15/little-chef.db   one consistent snapshot per night, last 7 kept
 *     media/                      photos, copied once (they never change)
 *     last-backup.txt
 *
 * The live database is never in iCloud: a sync service copying a database
 * mid-write can corrupt it.
 */

export function lastBackup(dir: string): string | null {
  try {
    return fs.readFileSync(path.join(dir, "last-backup.txt"), "utf8").trim() || null;
  } catch {
    return null;
  }
}

export async function runBackup(opts: { dbPath: string; mediaDir: string; backupDir: string; keepDays: number; today?: string }) {
  const day = opts.today ?? new Date().toISOString().slice(0, 10);
  const dayDir = path.join(opts.backupDir, day);
  await fsp.mkdir(dayDir, { recursive: true });

  // 1. Consistent snapshot via SQLite's online backup, written to a temp file first.
  const tmp = path.join(os.tmpdir(), `little-chef-${process.pid}.db`);
  const src = new Database(opts.dbPath, { readonly: true, fileMustExist: true });
  try {
    await src.backup(tmp);
  } finally {
    src.close();
  }
  const check = new Database(tmp, { readonly: true });
  const ok = (check.pragma("integrity_check", { simple: true }) as string) === "ok";
  const recipes = (check.prepare("SELECT COUNT(*) AS n FROM recipes").get() as { n: number }).n;
  check.close();
  if (!ok) throw new Error("Snapshot failed its integrity check; nothing was written to the backup folder.");
  await fsp.copyFile(tmp, path.join(dayDir, "little-chef.db"));
  await fsp.rm(tmp, { force: true });

  // 2. New photos only.
  const copied = await mirrorNew(opts.mediaDir, path.join(opts.backupDir, "media"));

  // 3. Keep the last N dated folders.
  const removed: string[] = [];
  const days = (await fsp.readdir(opts.backupDir)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (const d of days.slice(0, Math.max(0, days.length - opts.keepDays))) {
    await fsp.rm(path.join(opts.backupDir, d), { recursive: true, force: true });
    removed.push(d);
  }

  const at = new Date().toISOString();
  await fsp.writeFile(path.join(opts.backupDir, "last-backup.txt"), at);
  return { day, recipes, photosCopied: copied, removed, at };
}

async function mirrorNew(from: string, to: string): Promise<number> {
  let n = 0;
  if (!fs.existsSync(from)) return 0;
  for (const entry of await fsp.readdir(from, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const abs = path.join(entry.parentPath, entry.name);
    const rel = path.relative(from, abs);
    const dest = path.join(to, rel);
    if (fs.existsSync(dest)) continue;
    await fsp.mkdir(path.dirname(dest), { recursive: true });
    await fsp.copyFile(abs, dest);
    n++;
  }
  return n;
}

/**
 * Restore drill: open the newest snapshot in a scratch folder, check it, count
 * recipes and confirm every image it references is in the backup's media folder.
 * A backup that has never been restored is a hope, not a backup.
 */
export async function restoreDrill(backupDir: string) {
  const days = (await fsp.readdir(backupDir)).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  const latest = days.at(-1);
  if (!latest) throw new Error(`No snapshots found in ${backupDir}`);
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "little-chef-drill-"));
  try {
    const copy = path.join(scratch, "little-chef.db");
    await fsp.copyFile(path.join(backupDir, latest, "little-chef.db"), copy);
    const db = new Database(copy, { readonly: true });
    const ok = (db.pragma("integrity_check", { simple: true }) as string) === "ok";
    const recipes = (db.prepare("SELECT COUNT(*) AS n FROM recipes").get() as { n: number }).n;
    const images = db.prepare("SELECT path, thumb_path FROM images").all() as Array<{ path: string; thumb_path: string }>;
    db.close();
    const missing = images.filter((i) => !fs.existsSync(path.join(backupDir, "media", i.path))).map((i) => i.path);
    return { snapshot: latest, integrity: ok, recipes, images: images.length, missingImages: missing, passed: ok && missing.length === 0 };
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true });
  }
}
