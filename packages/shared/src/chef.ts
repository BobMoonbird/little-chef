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

export type ChefMessageStatus = "running" | "done" | "failed";

export interface ChefMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  labels: ChefLabel[];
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
