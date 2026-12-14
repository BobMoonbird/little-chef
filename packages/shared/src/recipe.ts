import { z } from "zod";

/**
 * The one recipe format. Every recipe, whether imported from screenshots, read
 * from a link, typed by hand or (later) proposed by Chef, passes through this
 * schema before it is saved.
 *
 * Quantities are stored metric. `original` keeps the line exactly as the source
 * wrote it, so a conversion can always be checked.
 */

export const IngredientSchema = z.object({
  /** Sub-heading the line sits under, e.g. "For the sauce". */
  group: z.string().nullable(),
  quantity: z.number().nullable(),
  /** Upper end of a range ("2-3 cloves"); null when not a range. */
  quantityMax: z.number().nullable(),
  /** Metric unit (g, kg, ml, l, tsp, tbsp, pinch, clove...) or null for a count. */
  unit: z.string().nullable(),
  name: z.string().min(1),
  /** Preparation, e.g. "finely diced". */
  prep: z.string().nullable(),
  optional: z.boolean(),
  /** The line as the source wrote it. */
  original: z.string(),
});
export type Ingredient = z.infer<typeof IngredientSchema>;

export const StepSchema = z.object({
  /** Short header shown above the step, 2-5 words. */
  title: z.string(),
  /** Full instruction text. */
  text: z.string().min(1),
  /** Main timed action in the step, in seconds, if the source gives one. */
  durationSec: z.number().int().positive().nullable(),
  /** Name for that timer, e.g. "Simmer". */
  timerLabel: z.string().nullable(),
  temperatureC: z.number().nullable(),
  /** A critical point ("don't let the garlic brown"), shown with an accent. */
  critical: z.string().nullable(),
  /** Image ids attached to this step, labelled "From source". */
  imageIds: z.array(z.string()),
});
export type Step = z.infer<typeof StepSchema>;

export const SourceSchema = z.object({
  type: z.enum(["screenshot", "link", "manual"]),
  name: z.string().nullable(),
  author: z.string().nullable(),
  url: z.string().nullable(),
});
export type Source = z.infer<typeof SourceSchema>;

/** The editable body of a recipe: what a version holds. */
export const RecipeBodySchema = z.object({
  title: z.string().min(1),
  servings: z.number().positive().nullable(),
  activeMin: z.number().int().nonnegative().nullable(),
  totalMin: z.number().int().nonnegative().nullable(),
  cuisine: z.string().nullable(),
  tags: z.array(z.string()),
  ingredients: z.array(IngredientSchema),
  steps: z.array(StepSchema),
});
export type RecipeBody = z.infer<typeof RecipeBodySchema>;

/** A field the reviewer should look at, e.g. a converted or unclear quantity. */
export const WarningSchema = z.object({
  /** "ingredients.3", "steps.2", "servings", ... */
  path: z.string(),
  message: z.string(),
});
export type Warning = z.infer<typeof WarningSchema>;

export const DraftSchema = z.object({
  body: RecipeBodySchema,
  source: SourceSchema,
  warnings: z.array(WarningSchema),
  /** Image ids of the original screenshots or the site's hero image. */
  sourceImageIds: z.array(z.string()),
  heroImageId: z.string().nullable(),
});
export type Draft = z.infer<typeof DraftSchema>;

export const NoteSchema = z.object({
  id: z.string(),
  text: z.string(),
  pinned: z.boolean(),
  createdAt: z.string(),
});
export type Note = z.infer<typeof NoteSchema>;

export const VersionSummarySchema = z.object({
  id: z.string(),
  number: z.number().int(),
  changelog: z.string(),
  createdFrom: z.enum(["import", "manual", "restore", "tweak"]),
  createdAt: z.string(),
});
export type VersionSummary = z.infer<typeof VersionSummarySchema>;

/** A recipe as the client sees it: current version body plus metadata. */
export const RecipeSchema = z.object({
  id: z.string(),
  body: RecipeBodySchema,
  source: SourceSchema,
  sourceImageIds: z.array(z.string()),
  heroImageId: z.string().nullable(),
  version: VersionSummarySchema,
  notes: z.array(NoteSchema),
  /** Per-step timer lengths you chose to remember, keyed by step index. */
  timerPrefs: z.record(z.string(), z.number()),
  rating: z.number().nullable(),
  lastCookedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type Recipe = z.infer<typeof RecipeSchema>;

export const ImportStatusSchema = z.enum(["queued", "running", "ready", "failed", "saved", "discarded"]);
export type ImportStatus = z.infer<typeof ImportStatusSchema>;

export const ImportJobSchema = z.object({
  id: z.string(),
  kind: z.enum(["screenshots", "link"]),
  status: ImportStatusSchema,
  url: z.string().nullable(),
  imageIds: z.array(z.string()),
  draft: DraftSchema.nullable(),
  error: z.string().nullable(),
  duplicateOf: z.string().nullable(),
  recipeId: z.string().nullable(),
  createdAt: z.string(),
});
export type ImportJob = z.infer<typeof ImportJobSchema>;

export const SaveImportSchema = z.object({ draft: DraftSchema });
export const SaveVersionSchema = z.object({ body: RecipeBodySchema, changelog: z.string().min(1) });
export const LinkImportSchema = z.object({ url: z.url() });
export const NoteInputSchema = z.object({ text: z.string().min(1), pinned: z.boolean().optional() });
export const TimerPrefSchema = z.object({ step: z.number().int().nonnegative(), seconds: z.number().int().positive().nullable() });
export const TimerInputSchema = z.object({
  id: z.string(),
  label: z.string(),
  endsAt: z.number().int(),
  recipeId: z.string().nullable(),
});
export type TimerInput = z.infer<typeof TimerInputSchema>;

export function emptyBody(): RecipeBody {
  return { title: "", servings: null, activeMin: null, totalMin: null, cuisine: null, tags: [], ingredients: [], steps: [] };
}
