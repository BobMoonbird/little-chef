/**
 * Unit handling. Recipes are stored metric; imports in cups, ounces or pounds
 * are converted on the way in (the original line is kept), and any recipe can be
 * shown in US units on demand.
 */

export type UnitSystem = "metric" | "us";

const ML: Record<string, number> = {
  ml: 1, milliliter: 1, millilitre: 1,
  cl: 10, dl: 100,
  l: 1000, liter: 1000, litre: 1000,
  cup: 240, c: 240,
  "fl oz": 29.5735, floz: 29.5735, "fluid ounce": 29.5735,
  pint: 473, pt: 473, quart: 946, qt: 946, gallon: 3785, gal: 3785,
};

const G: Record<string, number> = {
  g: 1, gram: 1, gramme: 1, gr: 1,
  kg: 1000, kilogram: 1000,
  mg: 0.001,
  oz: 28.3495, ounce: 28.3495,
  lb: 453.592, pound: 453.592, lbs: 453.592,
  stick: 113, // a US stick of butter
};

/** Units kept as they are: spoons, pinches, pieces. */
const KEEP: Record<string, string> = {
  tsp: "tsp", teaspoon: "tsp", t: "tsp",
  tbsp: "tbsp", tablespoon: "tbsp", tbs: "tbsp", tbl: "tbsp", T: "tbsp",
  pinch: "pinch", dash: "dash", handful: "handful",
  clove: "clove", slice: "slice", sprig: "sprig", bunch: "bunch", can: "can", tin: "tin",
  piece: "pc", pc: "pc", pcs: "pc", stalk: "stalk", leaf: "leaf", head: "head", sheet: "sheet",
};

/** Grams per US cup for common dry or dense ingredients. Liquids fall back to ml. */
const GRAMS_PER_CUP: Array<[RegExp, number]> = [
  [/\b(all[- ]purpose |plain |bread |cake |pastry |00 )?flour\b/, 125],
  [/\bbrown sugar\b/, 220],
  [/\b(icing|powdered|confectioners'?) sugar\b/, 120],
  [/\b(caster |granulated |white )?sugar\b/, 200],
  [/\bbutter\b/, 227],
  [/\b(rolled )?oats\b/, 90],
  [/\brice\b/, 185],
  [/\b(grated |shredded )?(parmesan|pecorino|cheddar|mozzarella|gruyere|gruyère|cheese)\b/, 100],
  [/\bcocoa\b/, 85],
  [/\b(bread ?crumbs|panko)\b/, 60],
  [/\b(chopped |sliced |slivered )?(almonds|walnuts|pecans|hazelnuts|nuts)\b/, 120],
  [/\bhoney|maple syrup|molasses\b/, 340],
  [/\bsalt\b/, 290],
  [/\b(chocolate chips|chocolate)\b/, 170],
  [/\bcornstarch|cornflour\b/, 128],
  [/\b(lentils|chickpeas|beans|quinoa|couscous)\b/, 190],
];

function normUnit(raw: string): string {
  let u = raw.trim().replace(/\.$/, "");
  if (u === "T" || u === "t") return u; // case matters for these two
  u = u.toLowerCase();
  if (u.endsWith("es") && (u.slice(0, -2) in KEEP || u.slice(0, -2) in G || u.slice(0, -2) in ML)) return u.slice(0, -2);
  if (u.endsWith("s") && !(u in G) && !(u in ML) && !(u in KEEP)) u = u.slice(0, -1);
  return u;
}

export interface Converted {
  quantity: number | null;
  quantityMax: number | null;
  unit: string | null;
  /** True when a non-metric unit was converted, so the reviewer should check it. */
  converted: boolean;
}

/** Round to something a cook would weigh or measure. */
export function roundMetric(value: number, unit: string): number {
  if (unit === "g" || unit === "ml") {
    if (value < 10) return Math.round(value * 2) / 2;
    if (value < 100) return Math.round(value);
    if (value < 500) return Math.round(value / 5) * 5;
    return Math.round(value / 10) * 10;
  }
  return Math.round(value * 100) / 100;
}

/** Convert a quantity in any unit to the stored metric form. */
export function toMetric(quantity: number | null, quantityMax: number | null, unit: string | null, ingredientName = ""): Converted {
  if (!unit) return { quantity, quantityMax, unit: null, converted: false };
  const u = normUnit(unit);
  if (u in KEEP) return { quantity, quantityMax, unit: KEEP[u]!, converted: false };

  const conv = (factor: number, target: "g" | "ml") => {
    const scale = (v: number | null) => (v == null ? null : v * factor);
    let q = scale(quantity);
    let qm = scale(quantityMax);
    let out: string = target;
    if (q != null && q >= 1000 && (qm == null || qm >= 1000)) {
      q /= 1000; qm = qm == null ? null : qm / 1000; out = target === "g" ? "kg" : "l";
    }
    return {
      quantity: q == null ? null : roundMetric(q, out),
      quantityMax: qm == null ? null : roundMetric(qm, out),
      unit: out,
      converted: !(u === "g" || u === "ml" || u === "kg" || u === "l"),
    };
  };

  if (u in G) return conv(G[u]!, "g");
  if (u in ML) {
    if (u === "cup" || u === "c") {
      const name = ingredientName.toLowerCase();
      const dense = GRAMS_PER_CUP.find(([re]) => re.test(name));
      if (dense) return conv(dense[1], "g");
    }
    return conv(ML[u]!, "ml");
  }
  return { quantity, quantityMax, unit: unit.trim(), converted: false };
}

/** Show a stored metric quantity in US units, for "Convert" on the recipe page. */
export function toUS(quantity: number | null, unit: string | null): { quantity: number | null; unit: string | null } {
  if (quantity == null || !unit) return { quantity, unit };
  switch (unit) {
    case "g": return quantity >= 454 ? { quantity: round2(quantity / 453.592), unit: "lb" } : { quantity: round2(quantity / 28.3495), unit: "oz" };
    case "kg": return { quantity: round2((quantity * 1000) / 453.592), unit: "lb" };
    case "ml": return quantity >= 60 ? { quantity: roundQuarter(quantity / 240), unit: "cup" } : { quantity: round2(quantity / 29.5735), unit: "fl oz" };
    case "l": return { quantity: roundQuarter((quantity * 1000) / 240), unit: "cup" };
    default: return { quantity, unit };
  }
}

export function cToF(c: number): number {
  return Math.round((c * 9) / 5 + 32);
}

export function fToC(f: number): number {
  // Oven temperatures round to the nearest 5 degrees.
  return Math.round(((f - 32) * 5) / 9 / 5) * 5;
}

const round2 = (v: number) => Math.round(v * 100) / 100;
const roundQuarter = (v: number) => Math.round(v * 4) / 4;

const FRACTIONS: Array<[number, string]> = [
  [1 / 8, "⅛"], [1 / 4, "¼"], [1 / 3, "⅓"], [3 / 8, "⅜"], [1 / 2, "½"], [5 / 8, "⅝"], [2 / 3, "⅔"], [3 / 4, "¾"], [7 / 8, "⅞"],
];

/** Format a quantity for display: fractions for spoons and cups, decimals otherwise. */
export function formatQuantity(q: number | null, unit: string | null): string {
  if (q == null) return "";
  const fractional = !unit || ["tsp", "tbsp", "cup", "pc", "clove", "can", "tin", "bunch", "sprig", "slice", "stalk", "head", "leaf", "sheet", "handful", "pinch", "lb", "oz"].includes(unit);
  if (fractional) {
    const whole = Math.floor(q);
    const frac = q - whole;
    if (frac < 0.06) return String(whole || (q > 0 ? "" : 0)) || String(round2(q));
    const best = FRACTIONS.reduce((a, b) => (Math.abs(b[0] - frac) < Math.abs(a[0] - frac) ? b : a));
    if (Math.abs(best[0] - frac) < 0.05) return `${whole ? whole : ""}${best[1]}`;
    return String(round2(q));
  }
  if (unit === "g" || unit === "ml") return String(roundMetric(q, unit));
  return String(round2(q));
}

export function formatAmount(q: number | null, qMax: number | null, unit: string | null): string {
  const a = formatQuantity(q, unit);
  const b = qMax != null ? `–${formatQuantity(qMax, unit)}` : "";
  return [a + b, unit && unit !== "pc" ? unit : ""].filter(Boolean).join(" ");
}
