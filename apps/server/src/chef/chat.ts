import Anthropic from "@anthropic-ai/sdk";
import type { ChefChat, ChefChatSummary, ChefLabel, ChefMessage, ChefMessageStatus, ChefSend } from "@little-chef/shared";
import { anthropic, recordUsage } from "../claude";
import { config } from "../config";
import { type DB, newId, now } from "../db";
import { log } from "../log";
import { getRecipe } from "../recipes";
import { CHEF_SYSTEM } from "./prompt";
import { addProposal, decisionsSince, dropProposals, proposalsFor } from "./proposals";
import { type Opened, nothingOpened, resolveSources, visibleSoFar } from "./sources";
import { chefTools } from "./tools";

/**
 * Chef chats. An answer runs in the server process on its own, not inside the
 * phone's request: lock the phone mid-answer and the finished answer is waiting.
 */

type ApiMessage = Anthropic.Beta.BetaMessageParam;

interface ChatRow {
  id: string;
  title: string;
  recipe_id: string | null;
  opened_json: string;
  created_at: string;
  updated_at: string;
}
interface MessageRow {
  seq: number;
  id: string;
  chat_id: string;
  role: "user" | "assistant";
  text: string;
  labels_json: string;
  status: ChefMessageStatus;
  error: string | null;
  api_json: string;
  created_at: string;
}

const MAX_TURNS = 12;
const MAX_ANSWER_MS = 5 * 60_000;
const PUBLISH_MS = 120;

// ---- answers in progress ------------------------------------------------------

interface Live {
  message: ChefMessage;
  listeners: Set<(m: ChefMessage) => void>;
}
const live = new Map<string, Live>();

/** Follow one answer. Calls back at once with where it stands; null if it isn't running. */
export function followAnswer(messageId: string, listener: (m: ChefMessage) => void): (() => void) | null {
  const l = live.get(messageId);
  if (!l) return null;
  l.listeners.add(listener);
  listener(l.message);
  return () => l.listeners.delete(listener);
}

/** Answers cut off by a restart can't be resumed: say so instead of spinning forever. */
export function failInterruptedAnswers(db: DB): void {
  db.prepare("UPDATE chef_messages SET status = 'failed', error = 'The server restarted during this answer.' WHERE status = 'running'").run();
  db.prepare("DELETE FROM chef_proposals WHERE message_id IN (SELECT id FROM chef_messages WHERE status = 'failed')").run();
}

// ---- reading ------------------------------------------------------------------

function toMessage(db: DB, r: MessageRow): ChefMessage {
  return (
    live.get(r.id)?.message ?? {
      id: r.id, role: r.role, text: r.text, labels: JSON.parse(r.labels_json) as ChefLabel[],
      proposals: r.role === "assistant" && r.status === "done" ? proposalsFor(db, r.id) : [], status: r.status, activity: null, error: r.error, createdAt: r.created_at,
    }
  );
}

export function listChats(db: DB, limit = 100): ChefChatSummary[] {
  const rows = db
    .prepare(
      `SELECT c.*, EXISTS (SELECT 1 FROM chef_messages m WHERE m.chat_id = c.id AND m.status = 'running') AS running
       FROM chef_chats c ORDER BY c.updated_at DESC LIMIT ?`,
    )
    .all(limit) as Array<ChatRow & { running: number }>;
  return rows.map((c) => ({ id: c.id, title: c.title, recipeId: c.recipe_id, running: Boolean(c.running), updatedAt: c.updated_at }));
}

const messageRows = (db: DB, chatId: string) => db.prepare("SELECT * FROM chef_messages WHERE chat_id = ? ORDER BY seq").all(chatId) as MessageRow[];
const chatRow = (db: DB, id: string) => db.prepare("SELECT * FROM chef_chats WHERE id = ?").get(id) as ChatRow | undefined;

export function getChat(db: DB, id: string): ChefChat | null {
  const c = chatRow(db, id);
  if (!c) return null;
  const messages = messageRows(db, id).map((m) => toMessage(db, m));
  return { id: c.id, title: c.title, recipeId: c.recipe_id, running: messages.some((m) => m.status === "running"), updatedAt: c.updated_at, messages };
}

export function deleteChat(db: DB, id: string): boolean {
  return db.prepare("DELETE FROM chef_chats WHERE id = ?").run(id).changes > 0;
}

// ---- asking -------------------------------------------------------------------

const titleFrom = (text: string) => {
  const line = text.replace(/\s+/g, " ").trim();
  return line.length <= 70 ? line : `${line.slice(0, 67).replace(/\s+\S*$/, "")}…`;
};

/** Store a question and start the answer. Returns "busy" while the last answer is still being written. */
export function ask(db: DB, q: ChefSend): ChefChat | "busy" {
  if (db.prepare("SELECT 1 FROM chef_messages WHERE id = ? AND chat_id = ?").get(q.messageId, q.chatId)) return getChat(db, q.chatId)!; // sent twice
  const answerId = db.transaction(() => {
    const t = now();
    const chat = chatRow(db, q.chatId);
    if (!chat) {
      const recipeId = q.recipeId && getRecipe(db, q.recipeId) ? q.recipeId : null;
      db.prepare("INSERT INTO chef_chats (id, title, recipe_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?)").run(q.chatId, titleFrom(q.text), recipeId, t, t);
    } else if (messageRows(db, q.chatId).some((m) => m.status === "running")) return null;
    const api: ApiMessage[] = [{ role: "user", content: [{ type: "text", text: appContext(db, chatRow(db, q.chatId)!, !chat) }, { type: "text", text: q.text }] }];
    insertMessage(db, { id: q.messageId, chatId: q.chatId, role: "user", text: q.text, status: "done", api });
    return addAnswer(db, q.chatId);
  })();
  if (!answerId) return "busy";
  void answer(db, q.chatId, answerId);
  return getChat(db, q.chatId)!;
}

/** Answer the last question again after a failure. */
export function retry(db: DB, chatId: string): ChefChat | null {
  const last = messageRows(db, chatId).at(-1);
  if (!last || last.role !== "assistant" || last.status !== "failed") return null;
  const answerId = db.transaction(() => {
    db.prepare("DELETE FROM chef_messages WHERE id = ?").run(last.id);
    return addAnswer(db, chatId);
  })();
  void answer(db, chatId, answerId);
  return getChat(db, chatId);
}

function insertMessage(db: DB, m: { id: string; chatId: string; role: "user" | "assistant"; text: string; status: ChefMessageStatus; api: ApiMessage[] }) {
  db.prepare("INSERT INTO chef_messages (id, chat_id, role, text, status, api_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)").run(
    m.id, m.chatId, m.role, m.text, m.status, JSON.stringify(m.api), now(),
  );
}

function addAnswer(db: DB, chatId: string): string {
  const id = newId();
  insertMessage(db, { id, chatId, role: "assistant", text: "", status: "running", api: [] });
  db.prepare("UPDATE chef_chats SET updated_at = ? WHERE id = ?").run(now(), chatId);
  live.set(id, {
    message: { id, role: "assistant", text: "", labels: [], proposals: [], status: "running", activity: "Thinking", error: null, createdAt: now() },
    listeners: new Set(),
  });
  return id;
}

/** What the app knows and Claude doesn't: the date, the page the cook is on, and what changed since. */
function appContext(db: DB, chat: ChatRow, first: boolean): string {
  const out = [`Date: ${new Date().toLocaleDateString("en-CA")}`];
  const page = first && chat.recipe_id ? getRecipe(db, chat.recipe_id) : null;
  if (page) out.push(`Asked from the recipe page of "${page.body.title}" (id ${page.id})`);
  const rows = messageRows(db, chat.id);
  const heard = rows.findLast((m, i) => m.role === "user" && rows[i + 1]?.status === "done");
  if (heard) out.push(...decisionsSince(db, chat.id, heard.created_at));
  for (const [id, seen] of Object.entries((JSON.parse(chat.opened_json) as Partial<Opened>).recipes ?? {})) {
    const r = getRecipe(db, id);
    if (!r) out.push(`"${seen.title}" (id ${id}) has been archived since you opened it`);
    else if (r.updatedAt !== seen.updatedAt) out.push(`"${r.body.title}" (id ${id}) changed since you opened it: it is now version ${r.version.number}`);
  }
  return `<app_context>\n${out.join("\n")}\n</app_context>`;
}

/**
 * The conversation so far, exactly as it was sent and received. Exchanges whose
 * answer failed are left out, so one bad exchange can't break the rest of the chat.
 */
function history(rows: MessageRow[], answerId: string): ApiMessage[] {
  const out: ApiMessage[] = [];
  rows.forEach((m, i) => {
    if (m.role !== "user") return;
    const a = rows[i + 1];
    if (a?.id === answerId) out.push(...(JSON.parse(m.api_json) as ApiMessage[]));
    else if (a?.status === "done") out.push(...(JSON.parse(m.api_json) as ApiMessage[]), ...(JSON.parse(a.api_json) as ApiMessage[]));
  });
  return out;
}

/**
 * When a fallback model took over partway through a reply, the first model's
 * unfinished thinking and tool calls must not be sent back; everything else stays as is.
 */
export function forReplay(m: ApiMessage): ApiMessage {
  if (m.role !== "assistant" || typeof m.content === "string") return m;
  const handover = m.content.findLastIndex((b) => b.type === "fallback");
  if (handover < 0) return m;
  return { ...m, content: m.content.filter((b, i) => i >= handover || b.type === "text" || b.type === "fallback") };
}

class ChefError extends Error {}

async function answer(db: DB, chatId: string, answerId: string): Promise<void> {
  const l = live.get(answerId)!;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const publish = () => {
    clearTimeout(timer);
    timer = undefined;
    for (const f of l.listeners) f(l.message);
  };
  const update = (p: Partial<ChefMessage>) => {
    l.message = { ...l.message, ...p };
    timer ??= setTimeout(publish, PUBLISH_MS);
  };

  let status: ChefMessageStatus = "done";
  let api: ApiMessage[] = [];
  const opened: Opened = { ...nothingOpened(), ...(JSON.parse(chatRow(db, chatId)!.opened_json) as Partial<Opened>) };
  try {
    const res = await runClaude(db, answerId, history(messageRows(db, chatId), answerId), opened, update);
    const { text, labels, dropped } = resolveSources(res.raw, opened);
    if (dropped.length) log.warn("chef named sources it did not open", { answerId, dropped });
    const proposals = proposalsFor(db, answerId);
    if (!text && !proposals.length) throw new ChefError("Chef had no answer. Try asking again.");
    api = res.api;
    l.message = { ...l.message, text, labels, proposals, status, activity: null };
  } catch (err) {
    status = "failed";
    log.error("chef answer failed", { answerId, err: String(err) });
    l.message = { ...l.message, text: "", labels: [], proposals: [], status, activity: null, error: explain(err) };
  }

  const m = l.message;
  try {
    db.transaction(() => {
      // Both updates do nothing if the chat was deleted meanwhile.
      db.prepare("UPDATE chef_messages SET text = ?, labels_json = ?, status = ?, error = ?, api_json = ? WHERE id = ?").run(m.text, JSON.stringify(m.labels), status, m.error, JSON.stringify(api), answerId);
      if (status === "failed") dropProposals(db, answerId);
      // A failed exchange leaves the history, so what it read must not count as opened later.
      if (status === "done") db.prepare("UPDATE chef_chats SET opened_json = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(opened), now(), chatId);
    })();
  } catch (err) {
    log.error("chef answer not saved", { answerId, err: String(err) });
  }
  live.delete(answerId);
  publish();
}

async function runClaude(db: DB, answerId: string, messages: ApiMessage[], opened: Opened, update: (p: Partial<ChefMessage>) => void): Promise<{ raw: string; api: ApiMessage[] }> {
  const runner = anthropic().beta.messages.toolRunner(
    {
      model: config.anthropic.chefModel,
      max_tokens: 16000,
      max_iterations: MAX_TURNS,
      stream: true,
      thread: false, // so a declined request can still reach the fallback model
      betas: ["server-side-fallback-2026-07-01", "thinking-binding-controls-2026-08-01"],
      fallbacks: "default",
      // A chat started before an update to Chef's instructions or tools carries on without its old thinking.
      thinking: { type: "adaptive", block_binding: { prefix_mismatch_behavior: "drop_block" } },
      output_config: { effort: "medium" },
      system: [{ type: "text", text: CHEF_SYSTEM, cache_control: { type: "ephemeral" } }],
      cache_control: { type: "ephemeral" },
      tools: chefTools(db, opened, (activity) => update({ activity }), (detail, body) => addProposal(db, answerId, detail, body)),
      messages,
    },
    { signal: AbortSignal.timeout(MAX_ANSWER_MS) },
  );

  let raw = "";
  let last: Anthropic.Beta.BetaMessage | null = null;
  const replies: ApiMessage[] = [];
  try {
    for await (const stream of runner) {
      const before = raw ? `${raw}\n\n` : "";
      let turn = "";
      stream.on("text", (delta) => {
        turn += delta;
        raw = before + turn;
        update({ text: visibleSoFar(raw), activity: null });
      });
      last = await stream.finalMessage();
      await recordUsage(db, "chef", last.model, last.usage, last.stop_reason !== "refusal", answerId);
      // Also runs the tools; the runner reuses this result instead of running them again.
      const results = last.stop_reason === "tool_use" ? await runner.generateToolResponse() : null;
      replies.push({ role: "assistant", content: last.content });
      if (results) replies.push(results);
      if (results) update({ activity: "Thinking" });
    }
  } catch (err) {
    if (!last || last.stop_reason === "tool_use") await recordUsage(db, "chef", config.anthropic.chefModel, undefined, false, answerId);
    throw err;
  }
  switch (last?.stop_reason) {
    case "end_turn":
    case "stop_sequence":
      return { raw, api: replies.map(forReplay) };
    case "refusal":
      throw new ChefError("Chef can't help with that one.");
    case "max_tokens":
      throw new ChefError("The answer got too long. Try a narrower question.");
    case "model_context_window_exceeded":
      throw new ChefError("This chat has become too long. Start a new one.");
    default:
      throw new ChefError("Chef went round in circles on this one. Try asking it differently.");
  }
}

/** One sentence the cook can act on. */
function explain(err: unknown): string {
  if (err instanceof ChefError) return err.message;
  if (!config.anthropic.configured) return "No Claude API key is set on the server.";
  if (err instanceof Anthropic.APIUserAbortError) return "This took too long. Try again.";
  if (err instanceof Anthropic.APIConnectionError) return "The kitchen server can't reach Claude right now.";
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return "Claude refused the server's API key.";
  if (err instanceof Anthropic.RateLimitError || err instanceof Anthropic.InternalServerError) return "Claude is busy. Try again in a minute.";
  if (err instanceof Anthropic.APIError && /credit balance|usage limit/i.test(err.message)) return "The Claude account is out of credit or at its monthly limit.";
  return "Something went wrong. Try again.";
}
