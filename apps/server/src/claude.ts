import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { config } from "./config";
import { type DB, getSetting, now, setSetting } from "./db";
import { log } from "./log";

let client: Anthropic | null = null;
export function anthropic(): Anthropic {
  if (!config.anthropic.configured) throw new Error("No Claude API key is set on the server (ANTHROPIC_API_KEY). See docs/SETUP.md.");
  client ??= new Anthropic();
  return client;
}

/**
 * What Claude returns when reading a recipe. Quantities and units are kept as
 * written in the source; the server converts to metric afterwards, so the
 * conversion is deterministic and the reviewer sees what changed.
 */
export const ExtractedRecipeSchema = z.object({
  isRecipe: z.boolean().describe("False if the images or text contain no recipe."),
  title: z.string(),
  servings: z.number().nullable(),
  activeMin: z.number().int().nullable(),
  totalMin: z.number().int().nullable(),
  cuisine: z.string().nullable(),
  tags: z.array(z.string()).describe("A few lowercase tags such as pasta, vegetarian, braise, weeknight."),
  sourceName: z.string().nullable().describe("Site, account or book name visible in the source, if any."),
  sourceAuthor: z.string().nullable(),
  ingredients: z.array(
    z.object({
      group: z.string().nullable().describe('Sub-heading the line sits under, e.g. "For the sauce".'),
      original: z.string().describe("The ingredient line exactly as written."),
      quantity: z.number().nullable().describe("Lower or only quantity as a number (0.5 for 1/2). Null if none is given."),
      quantityMax: z.number().nullable().describe('Upper end of a range like "2-3", else null.'),
      unit: z.string().nullable().describe("Unit exactly as written (cup, tbsp, g, oz, clove...). Null for a plain count."),
      name: z.string().describe('The ingredient itself, e.g. "yellow onion".'),
      prep: z.string().nullable().describe('Preparation, e.g. "finely diced".'),
      optional: z.boolean(),
      unclear: z.boolean().describe("True if any part of this line was hard to read or seems cut off."),
    }),
  ),
  steps: z.array(
    z.object({
      title: z.string().describe("A short header for the step, 2 to 5 words, in the imperative (e.g. Toast the pepper)."),
      text: z.string().describe("The full instruction, transcribed faithfully. Do not shorten or improve it."),
      durationSec: z.number().int().nullable().describe("Main timed action in seconds if the text states one; for a range use the lower end. Null otherwise."),
      timerLabel: z.string().nullable().describe("One or two words naming that timer, e.g. Simmer, Rest, Bake."),
      temperature: z.number().nullable(),
      temperatureUnit: z.enum(["C", "F"]).nullable(),
      critical: z
        .string()
        .nullable()
        .describe("Only if the source itself stresses a point that makes or breaks the dish (e.g. do not let the garlic brown). Null otherwise."),
    }),
  ),
  warnings: z
    .array(z.object({ path: z.string().describe('Field path like "ingredients.3", "steps.2" or "servings".'), message: z.string() }))
    .describe("Anything missing, cut off, ambiguous or contradictory that the cook should check."),
});
export type ExtractedRecipe = z.infer<typeof ExtractedRecipeSchema>;

const EXTRACT_SYSTEM = `You transcribe recipes into a strict structured format for a home cook's personal recipe vault.

Rules:
- Transcribe, do not improve. Keep the source's wording for steps and ingredient lines.
- Never invent a quantity, time, temperature or servings count that the source does not state. Leave it null and add a warning instead.
- Several images may be consecutive screenshots of one recipe; merge them into one recipe in reading order and drop duplicated overlapping lines.
- Ignore ads, comments, captions and UI chrome that are not part of the recipe.
- Keep units as written (cups, oz, tbsp); the app converts them itself.
- Each step gets a short header of 2 to 5 words plus the full text. If the source numbers or names steps, follow its split.
- Mark an ingredient line unclear if it is hard to read or cut off at an image edge, and add a warning for it.
- If there is no recipe, set isRecipe to false and leave the rest empty.`;

type ImageInput = { data: Buffer; mime: "image/jpeg" | "image/png" | "image/webp" | "image/gif" };

/** List prices in dollars per million tokens. */
const PRICES: Array<{ model: string; input: number; output: number; cacheRead: number; cacheWrite: number }> = [
  { model: "claude-opus-5-6", input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  { model: "claude-opus-5-5", input: 4, output: 20, cacheRead: 0.2, cacheWrite: 5 },
  { model: "claude-haiku-5-5", input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
];
const WEB_SEARCH_USD = 0.01;

export function costUsd(model: string, u: Anthropic.Beta.BetaUsage): number | null {
  const p = PRICES.find((x) => model.startsWith(x.model));
  if (!p) return null;
  const tokens =
    u.input_tokens * p.input + u.output_tokens * p.output + (u.cache_read_input_tokens ?? 0) * p.cacheRead + (u.cache_creation_input_tokens ?? 0) * p.cacheWrite;
  return tokens / 1e6 + (u.server_tool_use?.web_search_requests ?? 0) * WEB_SEARCH_USD;
}

export async function recordUsage(db: DB, feature: string, model: string, usage: Anthropic.Beta.BetaUsage | undefined, ok: boolean, messageId: string | null = null) {
  const cost = usage ? costUsd(model, usage) : ok ? null : 0;
  db.prepare(
    `INSERT INTO ai_usage (at, feature, model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, web_searches, cost_usd, message_id, ok)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    now(), feature, model, usage?.input_tokens ?? 0, usage?.output_tokens ?? 0, usage?.cache_read_input_tokens ?? 0,
    usage?.cache_creation_input_tokens ?? 0, usage?.server_tool_use?.web_search_requests ?? 0, cost, messageId, ok ? 1 : 0,
  );
  if (ok) setSetting(db, "last_claude_ok", now());
  log.info("claude call", { feature, model, ok, input: usage?.input_tokens, output: usage?.output_tokens, cacheRead: usage?.cache_read_input_tokens, usd: cost });
}

export function lastClaudeOk(db: DB): string | null {
  return getSetting(db, "last_claude_ok");
}

async function extract(db: DB, feature: string, content: Anthropic.Beta.BetaContentBlockParam[]): Promise<ExtractedRecipe> {
  const model = config.anthropic.extractModel;
  try {
    const res = await anthropic().beta.messages.parse({
      model,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "medium", format: betaZodOutputFormat(ExtractedRecipeSchema) },
      system: EXTRACT_SYSTEM,
      messages: [{ role: "user", content }],
    });
    if (res.stop_reason === "refusal") throw new Error("Claude declined to read this recipe.");
    if (res.stop_reason === "max_tokens") throw new Error("The recipe was too long to read in one go.");
    const out = res.parsed_output;
    if (!out) throw new Error("Claude's answer did not match the recipe format.");
    await recordUsage(db, feature, res.model, res.usage, true);
    return out;
  } catch (err) {
    await recordUsage(db, feature, model, undefined, false);
    throw err;
  }
}

/** Read 1-6 screenshots of one recipe. */
export function extractFromImages(db: DB, images: ImageInput[]): Promise<ExtractedRecipe> {
  return extract(db, "import.screenshots", [
    ...images.map(
      (img): Anthropic.Beta.BetaImageBlockParam => ({
        type: "image",
        source: { type: "base64", media_type: img.mime, data: img.data.toString("base64") },
      }),
    ),
    { type: "text", text: `These ${images.length} screenshot(s) show one recipe, in order. Transcribe it.` },
  ]);
}

/** Read a recipe page that publishes no structured recipe data. */
export function extractFromPageText(db: DB, url: string, text: string): Promise<ExtractedRecipe> {
  return extract(db, "import.page", [
    { type: "text", text: `Recipe page ${url}, as plain text:\n\n<page>\n${text}\n</page>\n\nTranscribe the recipe on this page.` },
  ]);
}

const StepTitlesSchema = z.object({ titles: z.array(z.string()) });

/**
 * Short headers for steps from a site's structured data, which usually has only
 * the step text. Cheap model, best effort: callers fall back to the first words.
 */
export async function titleSteps(db: DB, steps: string[]): Promise<string[] | null> {
  if (!config.anthropic.configured || steps.length === 0) return null;
  const model = config.anthropic.smallModel;
  try {
    const res = await anthropic().beta.messages.parse({
      model,
      max_tokens: 2000,
      output_config: { effort: "low", format: betaZodOutputFormat(StepTitlesSchema) },
      messages: [
        {
          role: "user",
          content: `Write a short header (2 to 5 words, imperative, no trailing period) for each recipe step below, in the same order. Return exactly ${steps.length} titles.\n\n${steps
            .map((s, i) => `${i + 1}. ${s}`)
            .join("\n")}`,
        },
      ],
    });
    await recordUsage(db, "import.step_titles", res.model, res.usage, true);
    const titles = res.parsed_output?.titles;
    return titles && titles.length === steps.length ? titles : null;
  } catch (err) {
    log.warn("step titles failed", { err: String(err) });
    await recordUsage(db, "import.step_titles", model, undefined, false);
    return null;
  }
}
