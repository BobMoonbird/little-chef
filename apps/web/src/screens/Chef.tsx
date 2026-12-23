import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { ChefChatSummary, ChefLabel, ChefMessage, ChefProposal } from "@little-chef/shared";
import { api } from "../api";
import { askChef, useChat } from "../chef";
import type { IconName } from "../icons";
import { back, navigate } from "../router";
import { syncKitchen } from "../kitchen";
import { putRecipe, useRecipe } from "../store";
import { Empty, Icon, Spinner, TopBar, closeSheet, openSheet, toast } from "../ui";

const IDEAS = ["What can I cook with what I have?", "What should I cook this week?", "How do I keep a cheese sauce smooth?"];
const RECIPE_IDEAS = ["Can I make it the day before?", "What usually goes wrong?", "What can I swap?"];

/** The Chef tab: ask something new, or pick up an earlier chat. */
export function ChefHome({ recipeId = null }: { recipeId?: string | null }) {
  const [chats, setChats] = useState<ChefChatSummary[] | null>(null);
  const load = () => api.chefChats().then((r) => setChats(r.chats), () => setChats((c) => c ?? []));
  useEffect(() => {
    void load();
    const on = () => document.visibilityState === "visible" && void load();
    document.addEventListener("visibilitychange", on);
    return () => document.removeEventListener("visibilitychange", on);
  }, []);
  const mine = chats?.filter((c) => !recipeId || c.recipeId === recipeId) ?? [];
  const chatId = useRef(crypto.randomUUID());
  const { send, sending, draft, setDraft } = useSend(chatId.current, recipeId, (id) =>
    // Back leads to the recipe you asked from, or to this list.
    navigate(`/chef/c/${id}`, { replace: recipeId != null }),
  );
  return (
    <div className="chat">
      {recipeId ? <ChatBar recipeId={recipeId} /> : <TopBar noBack title={<h1>Chef</h1>} />}
      <div className="log">
        <div className="asks">
          {(recipeId ? RECIPE_IDEAS : IDEAS).map((s) => (
            <button key={s} className="chip" disabled={sending} onClick={() => void send(s)}>
              {s}
            </button>
          ))}
        </div>
        {mine.length > 0 && <div className="kgrp">Earlier</div>}
        {mine.map((c) => (
          <button key={c.id} className="pi" onClick={() => navigate(`/chef/c/${c.id}`)}>
            <b>{c.title}</b>
            {c.running ? <Spinner small /> : <span className="sm mut">{day(c.updatedAt)}</span>}
          </button>
        ))}
      </div>
      <Compose value={draft} onChange={setDraft} onSend={() => void send(draft)} busy={sending} />
    </div>
  );
}

export function ChefChatScreen({ id }: { id: string }) {
  const { chat, error, show, load } = useChat(id);
  const running = chat?.messages.some((m) => m.status === "running") ?? false;
  const { send, sending, draft, setDraft } = useSend(id, null, () => {}, show);
  const last = chat?.messages.at(-1);

  // Follow the answer as it grows, unless you scrolled up to read.
  const follow = useRef(true);
  useEffect(() => {
    const main = document.getElementById("main")!;
    const on = () => (follow.current = main.scrollHeight - main.scrollTop - main.clientHeight < 80);
    main.addEventListener("scroll", on, { passive: true });
    return () => main.removeEventListener("scroll", on);
  }, []);
  const count = chat?.messages.length ?? 0;
  useLayoutEffect(() => void (follow.current = true), [count]);
  useEffect(() => {
    const main = document.getElementById("main")!;
    // After the app's own "new screen, start at the top".
    if (follow.current) requestAnimationFrame(() => main.scrollTo(0, main.scrollHeight));
  }, [count, last?.text, last?.status, last?.activity]);

  if (chat === null) return (<><TopBar title="Chef" /><Empty icon="chat_bubble">This chat was deleted.</Empty></>);
  const retry = async () => {
    try {
      show(await api.chefRetry(id));
    } catch (e) {
      toast((e as Error).message);
      void load();
    }
  };
  return (
    <div className="chat">
      <ChatBar recipeId={chat?.recipeId ?? null} chatId={id} />
      <div className="log" role="log">
        {!chat && (error ? <Empty icon="cloud_off">{error}</Empty> : <Spinner />)}
        {chat?.messages.map((m) => <Bubble key={m.id} m={m} onRetry={m === last ? () => void retry() : undefined} onAsk={sending || running ? undefined : (t) => void send(t)} onDecided={load} />)}
      </div>
      <Compose value={draft} onChange={setDraft} onSend={() => void send(draft)} busy={sending || running || !chat} />
    </div>
  );
}

/** Sends a question; the text stays in the box until the server has it. */
function useSend(chatId: string, recipeId: string | null, onSent: (id: string) => void, show?: ReturnType<typeof useChat>["show"]) {
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  // The same id while the same text is retried, so a lost reply can't ask twice.
  const pending = useRef<{ text: string; messageId: string } | null>(null);
  const send = async (raw: string) => {
    const text = raw.trim();
    if (!text || sending) return;
    if (pending.current?.text !== text) pending.current = { text, messageId: crypto.randomUUID() };
    setSending(true);
    try {
      const chat = await askChef({ chatId, messageId: pending.current.messageId, recipeId, text });
      pending.current = null;
      setDraft("");
      show?.(chat);
      onSent(chat.id);
    } catch (e) {
      setDraft(text);
      toast((e as Error).message);
    } finally {
      setSending(false);
    }
  };
  return { send, sending, draft, setDraft };
}

function ChatBar({ recipeId, chatId }: { recipeId: string | null; chatId?: string }) {
  const r = useRecipe(recipeId ?? "");
  return (
    <TopBar
      onBack={() => back("/chef")}
      title={
        <div className="grow row">
          <h2 style={{ flex: "none" }}>Chef</h2>
          {r && (
            <button className="chip on about" onClick={() => navigate(`/r/${r.id}`)}>
              <Icon name="menu_book" />
              <span>{r.body.title}</span>
            </button>
          )}
        </div>
      }
      right={
        chatId && (
          <>
            <button className="ib" aria-label="New chat" onClick={() => navigate(r ? `/chef/r/${r.id}` : "/chef")}>
              <Icon name="add" />
            </button>
            <button className="ib" aria-label="More" onClick={() => openSheet(<ChatSheet id={chatId} />)}>
              <Icon name="more_vert" />
            </button>
          </>
        )
      }
    />
  );
}

function ChatSheet({ id }: { id: string }) {
  return (
    <button
      className="opt"
      onClick={async () => {
        closeSheet();
        try {
          await api.chefDelete(id);
          back("/chef");
          toast("Chat deleted");
        } catch (e) {
          toast((e as Error).message);
        }
      }}
    >
      <span className="ic">
        <Icon name="delete" />
      </span>
      <b>Delete chat</b>
    </button>
  );
}

function Compose({ value, onChange, onSend, busy }: { value: string; onChange: (s: string) => void; onSend: () => void; busy: boolean }) {
  return (
    <form
      className="compose"
      onSubmit={(e) => {
        e.preventDefault();
        if (!busy) onSend();
      }}
    >
      <textarea
        rows={1}
        value={value}
        placeholder="Ask Chef"
        aria-label="Ask Chef"
        enterKeyHint="send"
        maxLength={4000}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!busy) onSend();
        }}
      />
      <button className="send" aria-label="Send" disabled={busy || !value.trim()}>
        <Icon name="arrow_upward" />
      </button>
    </form>
  );
}

function Bubble({ m, onRetry, onAsk, onDecided }: { m: ChefMessage; onRetry?: () => void; onAsk?: (text: string) => void; onDecided: () => Promise<void> }) {
  if (m.role === "user") return <div className="msg me">{m.text}</div>;
  return (
    <div className="msg ai">
      {m.text && <Rich text={m.text} />}
      {m.status === "running" && (m.activity || !m.text) && (
        <div className="doing" role="status">
          <Spinner small />
          {m.activity ?? "Thinking"}
        </div>
      )}
      {m.status === "failed" && (
        <>
          <p>{m.error}</p>
          {onRetry && (
            <button className="btn t" style={{ marginTop: 8 }} onClick={onRetry}>
              <Icon name="refresh" />
              Try again
            </button>
          )}
        </>
      )}
      {m.labels.length > 0 && (
        <div className="srcs" aria-label="Sources">
          {m.labels.map((l, i) => (
            <Label key={i} l={l} />
          ))}
        </div>
      )}
      {m.proposals.map((p) => (
        <Card key={p.id} p={p} onAsk={onAsk} onDecided={onDecided} />
      ))}
    </div>
  );
}

function cardHead(p: ChefProposal): { icon: IconName; title: string; to: string; saved: string } {
  switch (p.kind) {
    case "recipe":
      return { icon: "edit", title: p.title, to: `/r/${p.recipeId}`, saved: `Saved as v${p.savedVersion}` };
    case "note":
      return { icon: "push_pin", title: `Note on ${p.title}`, to: `/r/${p.recipeId}`, saved: "Pinned" };
    case "shopping":
      return { icon: "shopping_cart", title: "Shopping list", to: "/pantry/list", saved: "On the list" };
    case "week":
      return { icon: "calendar_add_on", title: "This week", to: "/pantry/list", saved: "Planned" };
  }
}

/** A change Chef suggests. Nothing happens until Save. */
function Card({ p, onAsk, onDecided }: { p: ChefProposal; onAsk?: (text: string) => void; onDecided: () => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const decide = async (what: "save" | "skip") => {
    setBusy(true);
    try {
      const { proposal, recipe } = await api.chefDecide(p.id, what);
      if (recipe) await putRecipe(recipe);
      if (proposal.status === "saved" && (p.kind === "shopping" || p.kind === "week")) void syncKitchen();
      await onDecided();
    } catch (e) {
      toast((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const { icon, title, to, saved } = cardHead(p);
  return (
    <div className={`prop ${p.status === "skipped" ? "off" : ""}`}>
      <div className="row head">
        <Icon name={icon} />
        <b>{title}</b>
      </div>
      {p.kind === "recipe" &&
        p.changes.map((c, i) => (
          <div key={i} className="chg">
            {c.before && <del>{c.before}</del>}
            {c.after && <ins>{c.after}</ins>}
          </div>
        ))}
      {p.kind === "note" && <div>{p.text}</div>}
      {p.kind === "shopping" && (
        <ul>
          {p.items.map((i, n) => (
            <li key={n}>
              {i.name}
              {i.amount && <span className="mut"> {i.amount}</span>}
            </li>
          ))}
        </ul>
      )}
      {p.kind === "week" && (
        <ul>
          {p.recipes.map((r) => (
            <li key={r.recipeId}>
              {r.title}
              <span className="mut"> {r.servings} serv.</span>
            </li>
          ))}
        </ul>
      )}
      {p.status === "pending" && (
        <div className="row acts">
          <button className="btn x" disabled={busy} onClick={() => void decide("skip")}>
            Skip
          </button>
          <button className="btn f" disabled={busy} onClick={() => void decide("save")}>
            Save
          </button>
        </div>
      )}
      {p.status === "saved" && (
        <button className="row done" onClick={() => navigate(to)}>
          <Icon name="check_circle" fill />
          {saved}
        </button>
      )}
      {p.status === "skipped" && <div className="sm mut">Skipped</div>}
      {p.status === "stale" && (
        <>
          <div className="sm">The recipe changed after Chef read it.</div>
          <div className="row acts">
            <button className="btn t" disabled={!onAsk} onClick={() => onAsk?.("The recipe has changed. Look at it again and update your suggestion.")}>
              <Icon name="refresh" />
              Look again
            </button>
          </div>
        </>
      )}
    </div>
  );
}

function Label({ l }: { l: ChefLabel }) {
  switch (l.kind) {
    case "recipe":
      return (
        <button onClick={() => navigate(`/r/${l.recipeId}`)}>
          <Icon name="menu_book" />
          <span>{l.title} · v{l.version}</span>
        </button>
      );
    case "note":
      return (
        <button onClick={() => navigate(`/r/${l.recipeId}`)}>
          <Icon name="push_pin" />
          <span>Your note · {l.title}</span>
        </button>
      );
    case "kitchen":
      return (
        <button onClick={() => navigate("/pantry")}>
          <Icon name="kitchen" />
          <span>Your pantry</span>
        </button>
      );
    case "untested":
      return (
        <span className="un">
          <Icon name="science" />
          <span>Untested{l.technique ? ` · ${l.technique}` : ""}</span>
        </span>
      );
  }
}

/** Paragraphs, lists and bold: all Chef is asked to write. Anything else shows as plain text. */
function Rich({ text }: { text: string }) {
  const out: ReactNode[] = [];
  let list: { ordered: boolean; start: number; items: string[] } | null = null;
  const flush = () => {
    if (!list) return;
    const items = list.items.map((t, i) => <li key={i}>{bold(t)}</li>);
    out.push(list.ordered ? <ol key={out.length} start={list.start}>{items}</ol> : <ul key={out.length}>{items}</ul>);
    list = null;
  };
  for (const line of text.split("\n")) {
    const m = line.match(/^\s*(?:[-*•]|(\d+)[.)])\s+(.*)$/);
    if (m) {
      const ordered = m[1] != null;
      if (list && list.ordered !== ordered) flush();
      list ??= { ordered, start: Number(m[1] ?? 1), items: [] };
      list.items.push(m[2]!);
    } else if (line.trim()) {
      flush();
      out.push(<p key={out.length}>{bold(line.replace(/^#+\s*/, ""))}</p>);
    }
  }
  flush();
  return <>{out}</>;
}

const bold = (s: string): ReactNode[] => s.split(/\*\*(.+?)\*\*/g).map((t, i) => (i % 2 ? <b key={i}>{t}</b> : t));

function day(iso: string): string {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { day: "numeric", month: "short" });
}
