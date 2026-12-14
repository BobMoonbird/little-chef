import { config } from "./config";
import { runBackup } from "./backup-lib";

/** Nightly job (launchd, 03:00): snapshot the DB and new photos into iCloud Drive. */
try {
  const r = await runBackup({ dbPath: config.dbPath, mediaDir: config.mediaDir, backupDir: config.backup.dir, keepDays: config.backup.keepDays });
  console.log(JSON.stringify({ t: new Date().toISOString(), msg: "backup done", ...r }));
} catch (err) {
  console.error(JSON.stringify({ t: new Date().toISOString(), msg: "backup FAILED", err: String(err) }));
  process.exit(1);
}
