import { useCallback, useEffect, useState } from "react";
import type { ChefChat, ChefMessage } from "@little-chef/shared";
import { api } from "./api";
import { syncKitchen } from "./kitchen";

/**
 * One chat as the phone sees it. The answer is written on the server, so the
 * phone only watches: a live stream while it can, and reading the saved chat
 * whenever the stream is quiet, cut, or the app was in the background.
 */
const QUIET_MS = 4000;
const cache = new Map<string, ChefChat>();

export function useChat(id: string) {
  const [chat, setChat] = useState<ChefChat | null | undefined>(() => cache.get(id));
  const [error, setError] = useState<string | null>(null);

  const show = useCallback((c: ChefChat) => {
    cache.set(c.id, c);
    setChat(c);
    setError(null);
  }, []);
  const load = useCallback(async () => {
    try {
      show(await api.chefChat(id));
    } catch (e) {
      const err = e as Error & { status?: number };
      if (err.status === 404) setChat(null);
      else setError(err.message);
    }
  }, [id, show]);

  useEffect(() => void load(), [load]);

  const running = chat?.messages.find((m) => m.status === "running")?.id;
  useEffect(() => {
    if (!running) return;
    let heard = Date.now();
    let stream: EventSource | null = null;
    const listen = () => {
      stream?.close();
      stream = new EventSource(`/api/chef/answers/${running}/stream`);
      stream.onmessage = (e) => {
        heard = Date.now();
        const m = JSON.parse(e.data as string) as ChefMessage;
        setChat((c) => c && { ...c, messages: c.messages.map((x) => (x.id === m.id ? m : x)) });
      };
      stream.addEventListener("end", () => (stream?.close(), void load()));
      stream.onerror = () => stream?.close(); // the check below takes over
    };
    listen();
    const check = setInterval(() => {
      if (document.visibilityState !== "visible" || Date.now() - heard < QUIET_MS) return;
      void load();
      if (stream?.readyState === EventSource.CLOSED) listen();
    }, QUIET_MS);
    const back = () => {
      if (document.visibilityState !== "visible") return;
      void load();
      listen();
    };
    document.addEventListener("visibilitychange", back);
    return () => {
      stream?.close();
      clearInterval(check);
      document.removeEventListener("visibilitychange", back);
    };
  }, [running, load]);

  return { chat, error, show, load };
}

/** Send a question. Pantry changes still waiting on this phone go first, so Chef sees them. */
export async function askChef(q: { chatId: string; messageId: string; recipeId: string | null; text: string }): Promise<ChefChat> {
  await Promise.race([syncKitchen(), new Promise((ok) => setTimeout(ok, 1500))]);
  const chat = await api.chefAsk(q);
  cache.set(chat.id, chat);
  return chat;
}
