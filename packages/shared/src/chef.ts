import { z } from "zod";

/** Chef chat: what the server stores and the phone shows. */

/**
 * Where an answer comes from. The server only shows a recipe, note or kitchen
 * label for something Chef really opened; everything else is "untested".
 */
export const ChefLabelSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("recipe"), recipeId: z.string(), title: z.string(), version: z.number().int() }),
  z.object({ kind: z.literal("note"), recipeId: z.string(), title: z.string() }),
  z.object({ kind: z.literal("kitchen") }),
  /** Chef's own reasoning, with the technique it relies on. */
  z.object({ kind: z.literal("untested"), technique: z.string().nullable() }),
]);
export type ChefLabel = z.infer<typeof ChefLabelSchema>;

/** One line of a recipe before and after; null when it is new or removed. */
export interface ChefChange {
  before: string | null;
  after: string | null;
}

/** What a card would do when saved. */
export type ChefProposalDetail =
  | { kind: "recipe"; recipeId: string; title: string; /** Becomes the version's changelog. */ summary: string; baseVersion: number; changes: ChefChange[] }
  | { kind: "note"; recipeId: string; title: string; text: string }
  | { kind: "shopping"; items: Array<{ name: string; amount: string | null; /** Recipe it is for. */ for: string | null }> }
  | { kind: "week"; recipes: Array<{ recipeId: string; title: string; servings: number }> };

/** Stale: the recipe changed after Chef read it, so the card can't be saved. */
export type ChefProposal = ChefProposalDetail & { id: string; status: "pending" | "saved" | "skipped" | "stale"; savedVersion: number | null };

export type ChefMessageStatus = "running" | "done" | "failed";

export interface ChefMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  labels: ChefLabel[];
  proposals: ChefProposal[];
  status: ChefMessageStatus;
  /** What Chef is doing right now, e.g. "Reading Beef ragù". Only while running. */
  activity: string | null;
  error: string | null;
  createdAt: string;
}

export interface ChefChatSummary {
  id: string;
  title: string;
  recipeId: string | null;
  running: boolean;
  updatedAt: string;
}

export interface ChefChat extends ChefChatSummary {
  messages: ChefMessage[];
}

/** The phone makes both ids, so a request sent twice on a bad connection is stored once. */
export const ChefSendSchema = z.object({
  chatId: z.uuid(),
  messageId: z.uuid(),
  recipeId: z.string().nullable(),
  text: z.string().trim().min(1).max(4000),
});
export type ChefSend = z.infer<typeof ChefSendSchema>;
