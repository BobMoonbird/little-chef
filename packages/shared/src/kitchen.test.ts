import { describe, expect, it } from "vitest";
import type { Recipe } from "./recipe";
import { commonStaples, guessSection, ingredientKey, isBasic, lookup } from "./catalog";
import { applyOps, emptyKitchen, mergeAmounts, needsFor, runningLow, setupCandidates, type Op } from "./kitchen";

let n = 0;
const op = <T extends Omit<Op, "opId" | "at">>(o: T, at = ++n * 1000) => ({ ...o, opId: `op${n}`, at }) as unknown as Op;

const recipe = (title: string, servings: number, lines: Array<[number | null, string | null, string, boolean?]>): Recipe =>
  ({
    id: title,
    body: {
      title, servings, activeMin: null, totalMin: null, cuisine: null, tags: [], steps: [],
      ingredients: lines.map(([quantity, unit, name, optional]) => ({ group: null, quantity, quantityMax: null, unit, name, prep: null, optional: !!optional, original: name })),
    },
  }) as unknown as Recipe;

describe("ingredientKey", () => {
  it("folds names into one key", () => {
    expect(ingredientKey("Eggs")).toBe("egg");
    expect(ingredientKey("large free-range eggs")).toBe("egg");
    expect(ingredientKey("Heavy cream")).toBe("double cream");
    expect(ingredientKey("Parmigiano Reggiano, finely grated")).toBe("parmesan");
    expect(ingredientKey("freshly ground black pepper")).toBe("black pepper");
    expect(ingredientKey("Crème fraîche")).toBe("creme fraiche");
    expect(ingredientKey("crushed garlic cloves")).toBe("garlic");
    expect(ingredientKey("chopped tomatoes")).toBe("chopped tomato");
    expect(ingredientKey("Smoked paprika")).toBe("smoked paprika");
    expect(ingredientKey("baby spinach")).toBe("spinach");
    expect(ingredientKey("Guanciale")).toBe("guanciale");
    expect(ingredientKey("Hot sauce")).toBe("hot sauce");
  });
  it("knows sections, keepers and basics", () => {
    expect(guessSection("leek")).toBe("produce");
    expect(lookup("leek")?.place).toBeNull();
    expect(lookup("spaghetti")?.place).toBe("dry");
    expect(isBasic(ingredientKey("Kosher salt"))).toBe(true);
    expect(isBasic(ingredientKey("cold water"))).toBe(true);
    expect(guessSection("dragonfruit jam")).toBe("other");
  });
});

describe("kitchen ops", () => {
  it("ticking restocks the pantry and unticking puts it back", () => {
    let s = applyOps(emptyKitchen(), [
      op({ t: "pantry.set", key: "parmesan", level: "low" }),
      op({ t: "shop.add", id: "a", name: "Parmesan", from: "Running low" }),
      op({ t: "shop.add", id: "b", name: "Parmigiano reggiano", amount: "50 g", from: "Cacio e pepe" }),
    ]);
    expect(Object.keys(s.shop)).toEqual(["a"]);
    expect(s.shop.a).toMatchObject({ section: "dairy", from: ["Running low", "Cacio e pepe"], amount: "50 g" });
    s = applyOps(s, [op({ t: "shop.tick", id: "a", done: true })]);
    expect(s.pantry.parmesan!.level).toBe("plenty");
    s = applyOps(s, [op({ t: "shop.tick", id: "a", done: false })]);
    expect(s.pantry.parmesan!.level).toBe("low");
  });

  it("buying a new keeper adds it to the pantry, fresh food does not", () => {
    const s = applyOps(emptyKitchen(), [
      op({ t: "shop.add", id: "a", name: "Smoked paprika" }),
      op({ t: "shop.add", id: "b", name: "Leeks" }),
      op({ t: "shop.tick", id: "a", done: true }),
      op({ t: "shop.tick", id: "b", done: true }),
    ]);
    expect(s.pantry["smoked paprika"]).toMatchObject({ place: "spices", level: "plenty" });
    expect(s.pantry.leek).toBeUndefined();
  });

  it("a later change wins and an older offline change can't bring back a removed item", () => {
    const s = applyOps(emptyKitchen(), [
      op({ t: "pantry.set", key: "rice", level: "some" }, 1000),
      op({ t: "pantry.del", key: "rice" }, 3000),
      op({ t: "pantry.set", key: "rice", level: "low" }, 2000),
      op({ t: "shop.add", id: "x", name: "Milk" }, 1000),
      op({ t: "shop.tick", id: "x", done: true }, 5000),
      op({ t: "shop.tick", id: "x", done: false }, 4000),
    ]);
    expect(s.pantry.rice).toBeUndefined();
    expect(s.shop.x!.done).toBe(true);
  });

  it("remembers a section Boris picks", () => {
    let s = applyOps(emptyKitchen(), [op({ t: "shop.add", id: "a", name: "Kombu" })]);
    expect(s.shop.a!.section).toBe("other");
    s = applyOps(s, [op({ t: "shop.edit", id: "a", section: "spices" }), op({ t: "shop.del", id: "a" }), op({ t: "shop.add", id: "b", name: "kombu" })]);
    expect(s.shop.b!.section).toBe("spices");
  });
});

describe("needs", () => {
  it("merges the week's recipes and scales amounts", () => {
    const s = applyOps(emptyKitchen(), [op({ t: "pantry.set", key: "spaghetti", level: "plenty" }), op({ t: "pantry.set", key: "butter", level: "low" })]);
    const a = recipe("Cacio e pepe", 2, [[200, "g", "spaghetti"], [30, "g", "butter"], [null, null, "salt"], [1, "tbsp", "chives", true]]);
    const b = recipe("Leeks", 4, [[3, null, "leeks"], [45, "g", "Butter"]]);
    const needs = needsFor(s, [{ recipe: a, servings: 4 }, { recipe: b, servings: 4 }]);
    expect(needs.find((x) => x.key === "butter")).toMatchObject({ amount: "105 g", status: "low", recipes: ["Cacio e pepe", "Leeks"] });
    expect(needs.find((x) => x.key === "spaghetti")).toMatchObject({ status: "have", amount: "400 g" });
    expect(needs.find((x) => x.key === "salt")?.status).toBe("basic");
    expect(needs.find((x) => x.key === "leek")).toMatchObject({ status: "missing", amount: "3", section: "produce" });
    expect(needs.find((x) => x.key === "chive")).toBeUndefined();
  });

  it("flags running-low staples and builds the first-fill list from keepers", () => {
    const s = applyOps(emptyKitchen(), [op({ t: "pantry.set", key: "olive oil", level: "out" }), op({ t: "pantry.set", key: "pecorino", level: "low" })]);
    expect(runningLow(s).map((p) => p.key)).toEqual(["olive oil"]);
    const c = setupCandidates([recipe("A", 2, [[1, null, "leeks"], [1, null, "Pecorino Romano"], [1, null, "salt"]])], commonStaples());
    expect(c[0]).toMatchObject({ key: "pecorino romano", place: "fridge", fromRecipes: 1 });
    expect(c.some((x) => x.key === "leek" || x.key === "salt")).toBe(false);
    expect(c.some((x) => x.key === "olive oil")).toBe(true);
  });

  it("adds amounts", () => {
    expect(mergeAmounts("150 g", "100 g")).toBe("250 g");
    expect(mergeAmounts("150 g", "2 tbsp")).toBe("150 g + 2 tbsp");
    expect(mergeAmounts(null, "2")).toBe("2");
  });
});
