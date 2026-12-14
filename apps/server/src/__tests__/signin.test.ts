import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Config } from "../config";

describe("/signin", () => {
  it("sends you back to a path on this site only", async () => {
    process.env.AUTH_MODE = "off";
    process.env.HOST = "127.0.0.1";
    const { openDb } = await import("../db");
    const { createApp } = await import("../app");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lc-s-"));
    const app = createApp(openDb(path.join(dir, "s.db")), { auth: { mode: "off" }, dataDir: dir, webDir: dir, mediaDir: dir, backup: { dir }, anthropic: { configured: false } } as unknown as Config);
    expect((await app.request("/signin?to=/shop")).headers.get("location")).toBe("/shop");
    expect((await app.request("/signin?to=//evil.example")).headers.get("location")).toBe("/");
    expect((await app.request("/signin?to=https://evil.example")).headers.get("location")).toBe("/");
  });
});
