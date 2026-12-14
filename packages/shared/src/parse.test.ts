import { describe, expect, it } from "vitest";
import { parseIngredientLine, parseIsoDuration, findDurations, findTemperatureC, parseNumber } from "./parse";
import { toMetric, formatAmount, toUS } from "./units";

describe("parseNumber", () => {
  it("reads fractions", () => {
    expect(parseNumber("1/2")).toBe(0.5);
    expect(parseNumber("1 1/2")).toBe(1.5);
    expect(parseNumber("1½")).toBe(1.5);
    expect(parseNumber("2,5")).toBe(2.5);
  });
});

describe("parseIngredientLine", () => {
  it("converts cups of flour to grams", () => {
    const { ingredient, converted } = parseIngredientLine("2 cups all-purpose flour, sifted");
    expect(ingredient).toMatchObject({ quantity: 250, unit: "g", name: "all-purpose flour", prep: "sifted" });
    expect(converted).toBe(true);
  });
  it("keeps spoons", () => {
    const { ingredient, converted } = parseIngredientLine("3 tbsp olive oil");
    expect(ingredient).toMatchObject({ quantity: 3, unit: "tbsp", name: "olive oil" });
    expect(converted).toBe(false);
  });
  it("reads ranges and counts", () => {
    const { ingredient } = parseIngredientLine("2-3 garlic cloves, minced");
    expect(ingredient).toMatchObject({ quantity: 2, quantityMax: 3, unit: null, name: "garlic cloves", prep: "minced" });
  });
  it("converts pounds", () => {
    const { ingredient } = parseIngredientLine("1 lb ground beef");
    expect(ingredient).toMatchObject({ quantity: 455, unit: "g", name: "ground beef" });
  });
  it("leaves unreadable lines in name", () => {
    const { ingredient } = parseIngredientLine("Salt and pepper to taste");
    expect(ingredient).toMatchObject({ quantity: null, unit: null, name: "Salt and pepper to taste" });
  });
  it("flags optional", () => {
    expect(parseIngredientLine("1 tsp chili flakes (optional)").ingredient.optional).toBe(true);
  });
  it("converts liquid cups to ml", () => {
    expect(parseIngredientLine("1 cup whole milk").ingredient).toMatchObject({ quantity: 240, unit: "ml" });
  });
});

describe("durations", () => {
  it("parses ISO", () => expect(parseIsoDuration("PT1H30M")).toBe(90));
  it("finds step durations", () => {
    expect(findDurations("Simmer for 8-10 minutes, then rest 30 seconds")).toEqual([
      { seconds: 480, maxSeconds: 600, text: "8-10 minutes" },
      { seconds: 30, maxSeconds: null, text: "30 seconds" },
    ]);
    expect(findDurations("Bake 1 hour")[0]?.seconds).toBe(3600);
  });
  it("finds temperatures", () => {
    expect(findTemperatureC("Heat the oven to 350°F")).toBe(175);
    expect(findTemperatureC("Bake at 200 C")).toBe(200);
  });
});

describe("units", () => {
  it("formats amounts", () => {
    expect(formatAmount(0.5, null, "tsp")).toBe("½ tsp");
    expect(formatAmount(2, 3, null)).toBe("2–3");
    expect(formatAmount(250, null, "g")).toBe("250 g");
  });
  it("converts to US", () => expect(toUS(240, "ml")).toEqual({ quantity: 1, unit: "cup" }));
  it("rolls to kg", () => expect(toMetric(3, null, "lb")).toMatchObject({ quantity: 1.36, unit: "kg" }));
});

import { parseAmount } from "./parse";
describe("parseAmount", () => {
  it("reads typed amounts", () => {
    expect(parseAmount("200 g")).toMatchObject({ quantity: 200, unit: "g", ok: true });
    expect(parseAmount("1-2")).toMatchObject({ quantity: 1, quantityMax: 2, unit: null });
    expect(parseAmount("½ tsp")).toMatchObject({ quantity: 0.5, unit: "tsp" });
    expect(parseAmount("1 cup", "flour")).toMatchObject({ quantity: 125, unit: "g" });
    expect(parseAmount("pinch")).toMatchObject({ quantity: null, unit: "pinch", ok: true });
    expect(parseAmount("lots of it")).toMatchObject({ ok: false });
  });
});
