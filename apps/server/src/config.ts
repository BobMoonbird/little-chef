import path from "node:path";
import os from "node:os";

function env(name: string, fallback?: string): string {
  const v = process.env[name];
  if (v != null && v !== "") return v;
  if (fallback !== undefined) return fallback;
  throw new Error(`Missing required environment variable ${name}. See docs/SETUP.md.`);
}

const dataDir = path.resolve(env("DATA_DIR", path.join(os.homedir(), "LittleChef", "data")));

export const config = {
  port: Number(env("PORT", "8787")),
  /** Listen on localhost only: Cloudflare Tunnel is the only way in. */
  host: env("HOST", "127.0.0.1"),
  dataDir,
  dbPath: path.join(dataDir, "little-chef.db"),
  mediaDir: path.join(dataDir, "media"),
  /** Folder of the built web app (apps/web/dist). */
  webDir: path.resolve(env("WEB_DIR", path.join(import.meta.dirname, "..", "..", "web", "dist"))),

  auth: {
    /** "cloudflare" in production. "off" only for local development. */
    mode: env("AUTH_MODE", "cloudflare") as "cloudflare" | "off",
    /** e.g. https://yourteam.cloudflareaccess.com */
    teamDomain: process.env.CF_ACCESS_TEAM_DOMAIN ?? "",
    /** Application Audience (AUD) tag from the Access application. */
    audience: process.env.CF_ACCESS_AUD ?? "",
    /** The one Google account allowed in. */
    allowedEmail: (process.env.ALLOWED_EMAIL ?? "").toLowerCase(),
  },

  anthropic: {
    /** Read by the SDK from ANTHROPIC_API_KEY. */
    configured: Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN),
    extractModel: env("EXTRACT_MODEL", "claude-opus-5-5"),
    /** Needs the API account's standard 30-day retention. */
    chefModel: env("CHEF_MODEL", "claude-opus-5-6"),
    smallModel: env("SMALL_MODEL", "claude-haiku-5-5"),
  },

  push: {
    /** Contact for the push service, required by the Web Push protocol. */
    subject: env("VAPID_SUBJECT", "mailto:admin@little-cheff.com"),
  },

  backup: {
    /** iCloud Drive folder. Only finished snapshots go here, never the live DB. */
    dir: path.resolve(
      env("BACKUP_DIR", path.join(os.homedir(), "Library", "Mobile Documents", "com~apple~CloudDocs", "Little Chef Backups")),
    ),
    keepDays: Number(env("BACKUP_KEEP_DAYS", "7")),
  },
} as const;

export type Config = typeof config;
