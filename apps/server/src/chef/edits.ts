import { type ChefChange, type Ingredient, type RecipeBody, RecipeBodySchema, type Step, fallbackStepTitle, findDurations, findTemperatureC, formatAmount, parseIngredientLine } from "@little-chef/shared";
import { z } from "zod";

/** One edit to a recipe, by the line numbers open_recipe shows. */
export const EditSchema = z.object({
  part: z.enum(["ingredient", "step"]),
  action: z.enum(["change", "add", "remove"]),
  line: z.number().int().min(0).describe("Line number as shown by open_recipe, always counted in the recipe as it is now. For add, the new line goes after this one; 0 puts it first."),
  text: z.string().optional().describe('The whole new line, for change and add. An ingredient reads like "100 g pancetta, diced"; a step is the full instruction.'),
  title: z.string().optional().describe("Steps only: a header of 2 to 5 words, in the imperative. Required for a new step; for a changed step, only if the header no longer fits."),
});
export type Edit = z.infer<typeof EditSchema>;

/** A mistake Claude can fix: the message goes back to it. */
export class EditError extends Error {}

export function ingredientText(i: Ingredient): string {
  const amount = formatAmount(i.quantity, i.quantityMax, i.unit);
  return `${[amount, i.name].filter(Boolean).join(" ")}${i.prep ? `, ${i.prep}` : ""}${i.optional ? " (optional)" : ""}`;
}
const stepText = (s: Step) => (s.title ? `${s.title}: ${s.text}` : s.text);

/** Quantities, units and times are read from the text by the same code as an import. */
function makeStep(text: string, title: string | undefined, old: Step | undefined): Step {
  const durationSec = findDurations(text)[0]?.seconds ?? null;
  return {
    // A changed step keeps its header unless Chef writes a new one; only a new step falls back to the first words.
    title: title?.trim() || (old ? old.title : fallbackStepTitle(text)),
    text,
    durationSec,
    timerLabel: durationSec ? (old?.timerLabel ?? null) : null,
    temperatureC: findTemperatureC(text),
    critical: old?.critical ?? null,
    imageIds: old?.imageIds ?? [],
  };
}

/** Apply Chef's edits to a recipe. Returns the new body and the lines before and after. */
export function applyEdits(body: RecipeBody, edits: Edit[], servings?: number): { body: RecipeBody; changes: ChefChange[] } {
  const changes: ChefChange[] = [];
  if (servings != null && servings !== body.servings) changes.push({ before: body.servings == null ? null : `Serves ${body.servings}`, after: `Serves ${servings}` });

  function part<T>(kind: Edit["part"], lines: T[], show: (l: T) => string, make: (e: Edit & { text: string }, old: T | undefined, near: T | undefined) => T): T[] {
    const mine = edits.filter((e) => e.part === kind);
    const touched = new Set<number>();
    for (const e of mine) {
      if (e.line > lines.length || (e.action !== "add" && e.line < 1)) throw new EditError(`There is no ${kind} ${e.line}; the recipe has ${lines.length}.`);
      if (e.action !== "remove" && !e.text?.trim()) throw new EditError(`The edit to ${kind} ${e.line} needs text.`);
      if (e.action === "add") continue;
      if (touched.has(e.line)) throw new EditError(`Two edits touch ${kind} ${e.line}. Combine them into one.`);
      touched.add(e.line);
    }
    const out: T[] = [];
    const withText = (e: Edit) => ({ ...e, text: e.text!.replace(/\s+/g, " ").trim() });
    for (let n = 0; n <= lines.length; n++) {
      const old = lines[n - 1];
      if (old !== undefined) {
        const e = mine.find((x) => x.line === n && x.action !== "add");
        if (!e) out.push(old);
        else if (e.action === "remove") changes.push({ before: show(old), after: null });
        else {
          const next = make(withText(e), old, old);
          out.push(next);
          if (show(next) !== show(old)) changes.push({ before: show(old), after: show(next) });
        }
      }
      for (const e of mine.filter((x) => x.line === n && x.action === "add")) {
        const next = make(withText(e), undefined, old ?? lines[0]);
        out.push(next);
        changes.push({ before: null, after: show(next) });
      }
    }
    return out;
  }

  const ingredients = part("ingredient", body.ingredients, ingredientText, (e, _old, near) => parseIngredientLine(e.text, near?.group ?? null).ingredient);
  const steps = part("step", body.steps, stepText, (e, old) => makeStep(e.text, e.title, old));
  if (!changes.length) throw new EditError("These edits change nothing.");
  if (!ingredients.length || !steps.length) throw new EditError("A recipe needs at least one ingredient and one step.");
  return { body: RecipeBodySchema.parse({ ...body, servings: servings ?? body.servings, ingredients, steps }), changes };
}
