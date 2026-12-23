import type { ChefLabel, Recipe } from "@little-chef/shared";

/**
 * Chef marks where a claim comes from with [[recipe:<id>]], [[note:<id>]],
 * [[kitchen]] or [[untested:<technique>]]. The server takes the marks out of the
 * text and turns them into labels, but only for things Chef opened in this chat.
 */

/** What Chef has read in a chat, recorded by the tools and never by Claude. */
export interface Opened {
  recipes: Record<string, { title: string; version: number; updatedAt: string; noteIds: string[] }>;
  kitchen: boolean;
}
export const nothingOpened = (): Opened => ({ recipes: {}, kitchen: false });

export function recordRecipe(o: Opened, r: Recipe): void {
  const noteIds = new Set([...(o.recipes[r.id]?.noteIds ?? []), ...r.notes.map((n) => n.id)]);
  o.recipes[r.id] = { title: r.body.title, version: r.version.number, updatedAt: r.updatedAt, noteIds: [...noteIds] };
}

const MARK = /[ \t]*\[\[([^\]]*)\]\]/g;
/** A mark that is still being written, or spaces that may turn out to precede one. */
const UNFINISHED = /[ \t]*(?:\[(?:\[[^\]]*\]?)?)?$/;

/** The text to show while an answer is still streaming. Only ever grows. */
export const visibleSoFar = (raw: string) => raw.replace(MARK, "").replace(UNFINISHED, "");

/** Split a finished answer into its text and the labels that check out. */
export function resolveSources(raw: string, opened: Opened): { text: string; labels: ChefLabel[]; dropped: string[] } {
  const labels: ChefLabel[] = [];
  const dropped: string[] = [];
  const seen = new Set<string>();
  const add = (l: ChefLabel) => {
    const key = JSON.stringify(l).toLowerCase();
    if (!seen.has(key)) labels.push(l);
    seen.add(key);
  };
  for (const [, mark] of raw.matchAll(MARK)) {
    const [kind, ...rest] = mark!.split(":");
    const value = rest.join(":").trim();
    if (kind === "recipe" && opened.recipes[value]) {
      const r = opened.recipes[value];
      add({ kind: "recipe", recipeId: value, title: r.title, version: r.version });
    } else if (kind === "note") {
      const hit = Object.entries(opened.recipes).find(([, r]) => r.noteIds.includes(value));
      if (hit) add({ kind: "note", recipeId: hit[0], title: hit[1].title });
      else dropped.push(mark!);
    } else if (kind === "kitchen" && opened.kitchen) add({ kind: "kitchen" });
    else if (kind === "untested") add({ kind: "untested", technique: value || null });
    else dropped.push(mark!);
  }
  // A claimed source that wasn't opened leaves nothing behind the answer: say so.
  if (dropped.length && !labels.length) add({ kind: "untested", technique: null });
  return { text: raw.replace(MARK, "").trim(), labels, dropped };
}
