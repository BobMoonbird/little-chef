import fs from "node:fs";
import { serve } from "@hono/node-server";
import { config } from "./config";
import { openDb } from "./db";
import { createApp } from "./app";
import { startImportWorker } from "./imports";
import { failInterruptedAnswers } from "./chef/chat";
import { startTimerLoop } from "./push";
import { log } from "./log";

fs.mkdirSync(config.mediaDir, { recursive: true });
const db = openDb(config.dbPath);
const app = createApp(db, config);
startImportWorker(db, config.mediaDir);
startTimerLoop(db);
failInterruptedAnswers(db);

const server = serve({ fetch: app.fetch, port: config.port, hostname: config.host }, (info) => {
  log.info("Little Chef server listening", { host: config.host, port: info.port, dataDir: config.dataDir, auth: config.auth.mode });
});

for (const sig of ["SIGINT", "SIGTERM"] as const) {
  process.on(sig, () => {
    log.info("shutting down", { sig });
    server.close();
    db.close();
    process.exit(0);
  });
}
