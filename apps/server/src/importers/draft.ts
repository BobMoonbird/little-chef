import type { Draft, Ingredient, Source, Step, Warning } from "@little-chef/shared";
import { findDurations, findTemperatureC, formatAmount, toMetric, fToC } from "@little-chef/shared";
import type { ExtractedRecipe } from "../claude";

/** Turn Claude's transcription into a draft: metric units, warnings for anything to check. */
export function draftFromExtraction(x: ExtractedRecipe, source: Source, sourceImageIds: string[], heroImageId: string | null): Draft {
  const warnings: Warning[] = [...x.warnings];

  const ingredients: Ingredient[] = x.ingredients.map((ing, i) => {
    const m = toMetric(ing.quantity, ing.quantityMax, ing.unit, ing.name);
    if (m.converted) {
      warnings.push({ path: `ingredients.${i}`, message: `Was "${[formatAmount(ing.quantity, ing.quantityMax, null), ing.unit].filter(Boolean).join(" ")}". Check` });
    }
    if (ing.unclear && !warnings.some((w) => w.path === `ingredients.${i}`)) {
      warnings.push({ path: `ingredients.${i}`, message: "Hard to read. Check" });
    }
    return {
      group: ing.group,
      quantity: m.quantity,
      quantityMax: m.quantityMax,
      unit: m.unit,
      name: ing.name,
      prep: ing.prep,
      optional: ing.optional,
      original: ing.original,
    };
  });

  const steps: Step[] = x.steps.map((s) => {
    const temperatureC = s.temperature == null ? findTemperatureC(s.text) : s.temperatureUnit === "F" ? fToC(s.temperature) : s.temperature;
    const durationSec = s.durationSec ?? findDurations(s.text)[0]?.seconds ?? null;
    return {
      title: s.title,
      text: s.text,
      durationSec: durationSec && durationSec > 0 ? durationSec : null,
      timerLabel: s.timerLabel,
      temperatureC,
      critical: s.critical,
      imageIds: [],
    };
  });

  if (x.servings == null) warnings.push({ path: "servings", message: "Servings not given" });

  return {
    body: {
      title: x.title,
      servings: x.servings,
      activeMin: x.activeMin,
      totalMin: x.totalMin,
      cuisine: x.cuisine,
      tags: x.tags.map((t) => t.toLowerCase()),
      ingredients,
      steps,
    },
    source: { ...source, name: source.name ?? x.sourceName, author: source.author ?? x.sourceAuthor },
    warnings: dedupe(warnings),
    sourceImageIds,
    heroImageId,
  };
}

function dedupe(ws: Warning[]): Warning[] {
  const seen = new Set<string>();
  return ws.filter((w) => {
    const k = `${w.path}|${w.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}
