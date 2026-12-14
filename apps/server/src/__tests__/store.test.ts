import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { openDb } from "../db";
import { findDuplicateRecipe, storeImage } from "../images";
import { addNote, addVersion, createRecipe, getRecipe, listVersions, restoreVersion, searchRecipes } from "../recipes";
import { runBackup, restoreDrill } from "../backup-lib";
import type { Draft } from "@little-chef/shared";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lc-test-"));
const db = openDb(path.join(tmp, "t.db"));
const media = path.join(tmp, "media");

const draft = (imgs: string[]): Draft => ({
  body: {
    title: "Cacio e pepe", servings: 2, activeMin: 15, totalMin: 20, cuisine: "Italian", tags: ["pasta"],
    ingredients: [{ group: null, quantity: 200, quantityMax: null, unit: "g", name: "spaghetti", prep: null, optional: false, original: "200 g spaghetti" }],
    steps: [{ title: "Toast the pepper", text: "Toast pepper for 1 minute", durationSec: 60, timerLabel: "Toast", temperatureC: null, critical: null, imageIds: [] }],
  },
  source: { type: "screenshot", name: null, author: null, url: null },
  warnings: [],
  sourceImageIds: imgs,
  heroImageId: null,
});

describe("vault", () => {
  it("stores images, versions, notes, search, duplicates, backup and drill", async () => {
    const png = await sharp({ create: { width: 300, height: 600, channels: 3, background: "#ffcc00" } }).composite([{ input: Buffer.from('<svg width="300" height="600"><rect x="20" y="40" width="100" height="300" fill="#000"/></svg>'), top: 0, left: 0 }]).png().toBuffer();
    const img = await storeImage(db, media, png, { mime: "image/png", origin: "screenshot" });
    expect(fs.existsSync(path.join(media, img.thumb_path))).toBe(true);
    const again = await storeImage(db, media, png, { mime: "image/png", origin: "screenshot" });
    expect(again.id).toBe(img.id);

    const r = createRecipe(db, draft([img.id]));
    expect(r.version.number).toBe(1);
    expect(findDuplicateRecipe(db, [img.id])).toBe(r.id);

    const body2 = { ...r.body, servings: 3 };
    expect(addVersion(db, r.id, body2, "Serves 3")!.version.number).toBe(2);
    const v1 = listVersions(db, r.id).find((v) => v.number === 1)!;
    const restored = restoreVersion(db, r.id, v1.id)!;
    expect(restored.version).toMatchObject({ number: 3, createdFrom: "restore" });
    expect(restored.body.servings).toBe(2);

    addNote(db, r.id, "Take the pan off the heat before the cheese");
    expect(getRecipe(db, r.id)!.notes).toHaveLength(1);
    expect(searchRecipes(db, "spagh")).toEqual([r.id]);
    expect(searchRecipes(db, "cheese")).toEqual([r.id]);

    const bak = path.join(tmp, "bak");
    const res = await runBackup({ dbPath: path.join(tmp, "t.db"), mediaDir: media, backupDir: bak, keepDays: 2, today: "2026-12-01" });
    expect(res).toMatchObject({ recipes: 1, photosCopied: 2 });
    await runBackup({ dbPath: path.join(tmp, "t.db"), mediaDir: media, backupDir: bak, keepDays: 2, today: "2026-12-02" });
    const r3 = await runBackup({ dbPath: path.join(tmp, "t.db"), mediaDir: media, backupDir: bak, keepDays: 2, today: "2026-12-03" });
    expect(r3).toMatchObject({ photosCopied: 0, removed: ["2026-12-01"] });
    expect(await restoreDrill(bak)).toMatchObject({ snapshot: "2026-12-03", passed: true, recipes: 1 });
  });
});
