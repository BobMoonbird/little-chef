import { config } from "./config";
import { restoreDrill } from "./backup-lib";

/** Monthly job: prove the newest backup restores. Exits non-zero if it does not. */
try {
  const r = await restoreDrill(config.backup.dir);
  console.log(JSON.stringify({ t: new Date().toISOString(), msg: r.passed ? "restore drill passed" : "restore drill FAILED", ...r }));
  if (!r.passed) process.exit(1);
} catch (err) {
  console.error(JSON.stringify({ t: new Date().toISOString(), msg: "restore drill FAILED", err: String(err) }));
  process.exit(1);
}
