import { toMetric } from "./units";
import type { Ingredient } from "./recipe";

const UNICODE_FRACTIONS: Record<string, number> = {
  "½": 0.5, "⅓": 1 / 3, "⅔": 2 / 3, "¼": 0.25, "¾": 0.75, "⅕": 0.2, "⅖": 0.4, "⅗": 0.6, "⅘": 0.8,
  "⅙": 1 / 6, "⅚": 5 / 6, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
};

/** Parse "1", "1.5", "1,5", "1/2", "1 1/2", "1½", "½". Returns null if not a number. */
export function parseNumber(raw: string): number | null {
  const s = raw.trim().replace(",", ".");
  const uni = s.match(/^(\d+)?\s*([½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])$/);
  if (uni) return (uni[1] ? Number(uni[1]) : 0) + UNICODE_FRACTIONS[uni[2]!]!;
  const mixed = s.match(/^(\d+)\s+(\d+)\/(\d+)$/);
  if (mixed) return Number(mixed[1]) + Number(mixed[2]) / Number(mixed[3]);
  const frac = s.match(/^(\d+)\/(\d+)$/);
  if (frac) return Number(frac[1]) / Number(frac[2]);
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  return null;
}

const NUM = String.raw`(?:\d+\s+\d+\/\d+|\d+\/\d+|\d+(?:[.,]\d+)?\s*[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞]?|[½⅓⅔¼¾⅕⅖⅗⅘⅙⅚⅛⅜⅝⅞])`;
const UNITS = [
  "fl\\.? ?oz", "fluid ounces?", "tablespoons?", "tbsps?", "tbs", "tbl", "teaspoons?", "tsps?", "cups?", "c\\.",
  "milliliters?", "millilitres?", "ml", "cl", "dl", "liters?", "litres?", "l",
  "kilograms?", "kg", "grams?", "grammes?", "gr?", "mg", "ounces?", "oz", "pounds?", "lbs?",
  "pints?", "quarts?", "gallons?", "sticks?", "pinch(?:es)?", "dash(?:es)?", "handfuls?",
  "cloves?", "slices?", "sprigs?", "bunch(?:es)?", "cans?", "tins?", "pieces?", "pcs?", "stalks?", "heads?", "sheets?", "leaves", "leaf",
  "T", "t",
].join("|");

const LINE = new RegExp(
  String.raw`^(?<q>${NUM})(?:\s*(?:-|–|to)\s*(?<qm>${NUM}))?\s*(?:(?<u>${UNITS})\b\.?)?\s*(?:of\s+)?(?<rest>.*)$`,
  "i",
);

/**
 * Parse one ingredient line from a recipe page into the structured form.
 * Deterministic and conservative: anything it cannot read stays in `name`, and
 * `original` always holds the full line.
 */
export function parseIngredientLine(line: string, group: string | null = null): { ingredient: Ingredient; converted: boolean } {
  const original = line.replace(/\s+/g, " ").trim();
  let text = original.replace(/^[-•*▢□☐]\s*/, "");

  let optional = false;
  if (/\((optional)\)|,?\s*optional\b/i.test(text)) {
    optional = true;
    text = text.replace(/\s*\((optional)\)|,?\s*optional\b/gi, "").trim();
  }

  let quantity: number | null = null;
  let quantityMax: number | null = null;
  let unit: string | null = null;
  let rest = text;

  const m = text.match(LINE);
  if (m?.groups) {
    quantity = parseNumber(m.groups.q!);
    quantityMax = m.groups.qm ? parseNumber(m.groups.qm) : null;
    unit = m.groups.u ?? null;
    rest = m.groups.rest ?? "";
    // "1 (400 g) can tomatoes": keep the can, drop the parenthetical size into prep
  }

  let name = rest.trim();
  let prep: string | null = null;
  const comma = name.indexOf(",");
  if (comma > 0) {
    prep = name.slice(comma + 1).trim() || null;
    name = name.slice(0, comma).trim();
  }
  const paren = name.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
  if (paren && paren[1]) {
    name = paren[1].trim();
    prep = [paren[2], prep].filter(Boolean).join(", ") || null;
  }
  if (!name) name = original;

  const metric = toMetric(quantity, quantityMax, unit, name);
  return {
    ingredient: { group, quantity: metric.quantity, quantityMax: metric.quantityMax, unit: metric.unit, name, prep, optional, original },
    converted: metric.converted,
  };
}

/** Parse ISO 8601 durations (PT1H30M) as used by schema.org. Returns minutes. */
export function parseIsoDuration(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const m = iso.match(/^P(?:(\d+)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/i);
  if (!m) return null;
  const [, d, h, min, s] = m;
  const total = Number(d ?? 0) * 1440 + Number(h ?? 0) * 60 + Number(min ?? 0) + Number(s ?? 0) / 60;
  return total > 0 ? Math.round(total) : null;
}

export interface FoundDuration {
  seconds: number;
  /** Upper end if the text gave a range ("8-10 minutes"); the timer uses the lower end. */
  maxSeconds: number | null;
  text: string;
}

const DURATION = /(\d+(?:[.,]\d+)?|an?|one|two|three|four|five|ten|half an?)\s*(?:(?:-|–|to)\s*(\d+(?:[.,]\d+)?))?\s*(hours?|hrs?|h|minutes?|mins?|m|seconds?|secs?|s)\b/gi;
const WORDS: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, ten: 10, "half a": 0.5, "half an": 0.5 };

/** Find time spans in step text ("simmer for 8-10 minutes"). */
export function findDurations(text: string): FoundDuration[] {
  const out: FoundDuration[] = [];
  for (const m of text.matchAll(DURATION)) {
    const rawN = m[1]!.toLowerCase();
    const n = WORDS[rawN] ?? Number(rawN.replace(",", "."));
    if (!Number.isFinite(n) || n <= 0) continue;
    const unit = m[3]!.toLowerCase();
    // A lone "m" or "s" is too ambiguous unless directly attached to a number ("10m").
    if ((unit === "m" || unit === "s" || unit === "h") && /\s/.test(m[0].slice(m[1]!.length, m[0].length - unit.length))) continue;
    const mult = unit.startsWith("h") ? 3600 : unit.startsWith("m") ? 60 : 1;
    const max = m[2] ? Number(m[2].replace(",", ".")) * mult : null;
    out.push({ seconds: Math.round(n * mult), maxSeconds: max, text: m[0] });
  }
  return out;
}

/** Find an oven or pan temperature in step text and return it in °C. */
export function findTemperatureC(text: string): number | null {
  const m = text.match(/(\d{2,3})\s*°?\s*(C|F|degrees\s*(?:C|F|Celsius|Fahrenheit))\b/i);
  if (!m) return null;
  const v = Number(m[1]);
  const isF = /f/i.test(m[2]!);
  return isF ? Math.round(((v - 32) * 5) / 9 / 5) * 5 : v;
}

/** Fallback short header for a step: first clause, at most five words. */
export function fallbackStepTitle(text: string): string {
  const first = text.split(/[.,;:!]/)[0] ?? text;
  const words = first.trim().split(/\s+/).slice(0, 5).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Format seconds as 1:05:00 / 12:30 for countdowns. */
export function formatClock(sec: number): string {
  const s = Math.max(0, Math.ceil(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}` : `${m}:${String(r).padStart(2, "0")}`;
}

/** Format seconds briefly: "45 s", "12 min", "1 h 30 min". */
export function formatShort(sec: number): string {
  if (sec < 60) return `${sec} s`;
  const h = Math.floor(sec / 3600);
  const m = Math.round((sec % 3600) / 60);
  if (!h) return sec % 60 && sec < 600 ? `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")} min` : `${m} min`;
  return m ? `${h} h ${m} min` : `${h} h`;
}

/**
 * Parse an amount typed in the review or edit form ("200 g", "1-2", "½ tsp", "1 cup")
 * into the stored metric form. Empty text clears the amount.
 */
export function parseAmount(text: string, ingredientName = ""): { quantity: number | null; quantityMax: number | null; unit: string | null; ok: boolean } {
  const t = text.trim();
  if (!t) return { quantity: null, quantityMax: null, unit: null, ok: true };
  const m = t.match(LINE);
  if (!m?.groups || (m.groups.rest ?? "").trim()) {
    // A bare unit-less word such as "pinch" is fine as a unit with no number.
    if (/^[a-z]{1,12}$/i.test(t)) return { quantity: null, quantityMax: null, unit: t.toLowerCase(), ok: true };
    return { quantity: null, quantityMax: null, unit: null, ok: false };
  }
  const q = parseNumber(m.groups.q!);
  const qm = m.groups.qm ? parseNumber(m.groups.qm) : null;
  const metric = toMetric(q, qm, m.groups.u ?? null, ingredientName);
  return { quantity: metric.quantity, quantityMax: metric.quantityMax, unit: metric.unit, ok: true };
}
