import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { Op } from "@little-chef/shared";
import { openDb } from "../db";
import { loadKitchen, syncKitchen } from "../kitchen";

describe("kitchen sync", () => {
  it("applies queued ops once, keeps state across loads and prunes old bought items", () => {
    const db = openDb(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "lc-k-")), "k.db"));
    const t0 = Date.parse("2026-12-14T10:00:00Z");
    const ops: Op[] = [
      { opId: "1", at: t0, t: "pantry.set", key: "butter", level: "low" },
      { opId: "2", at: t0 + 1, t: "shop.add", id: "s1", name: "Butter", from: "Running low" },
      { opId: "3", at: t0 + 2, t: "week.add", recipeId: "r1", servings: 4 },
    ];
    syncKitchen(db, ops, t0 + 10);
    // The phone lost the answer and sends the same queue again, plus a tick.
    const r = syncKitchen(db, [...ops, { opId: "4", at: t0 + 20, t: "shop.tick", id: "s1", done: true }], t0 + 30);
    expect(Object.keys(r.state.shop)).toEqual(["s1"]);
    expect(r.state.pantry.butter!.level).toBe("plenty");
    expect(loadKitchen(db).week.r1!.servings).toBe(4);
    // Two days later the bought item is gone from the list; the pantry keeps it.
    const later = syncKitchen(db, [], t0 + 2 * 864e5);
    expect(later.state.shop).toEqual({});
    expect(later.state.pantry.butter!.level).toBe("plenty");
  });
});
