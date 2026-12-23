import type { ChefChat, ChefChatSummary, ChefProposal, ChefSend, Draft, ImportJob, Op, Recipe, RecipeBody, SyncResponse, TimerInput, VersionSummary } from "@little-chef/shared";

export class ApiError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

type AuthListener = (expired: boolean) => void;
const authListeners = new Set<AuthListener>();
export const onAuthChange = (l: AuthListener) => {
  authListeners.add(l);
  return () => authListeners.delete(l);
};

async function req<T>(method: string, url: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: "include",
      headers: body !== undefined && !(body instanceof FormData) ? { "Content-Type": "application/json" } : undefined,
      body: body instanceof FormData ? body : body !== undefined ? JSON.stringify(body) : undefined,
      redirect: "manual",
    });
  } catch {
    throw new ApiError(navigator.onLine ? "Can't reach the kitchen server." : "You're offline.", 0);
  }
  // Cloudflare Access answers an expired session with a redirect to its sign-in page.
  if (res.type === "opaqueredirect" || res.status === 401) {
    authListeners.forEach((l) => l(true));
    throw new ApiError("Sign-in expired", 401);
  }
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(data.error ?? `Error ${res.status}`, res.status);
  return data as T;
}

export const api = {
  recipes: () => req<{ recipes: Recipe[] }>("GET", "/api/recipes"),
  recipe: (id: string) => req<Recipe>("GET", `/api/recipes/${id}`),
  search: (q: string) => req<{ ids: string[] }>("GET", `/api/recipes/search?q=${encodeURIComponent(q)}`),
  createManual: (draft: Draft) => req<Recipe>("POST", "/api/recipes", { draft }),
  archive: (id: string) => req<{ ok: true }>("DELETE", `/api/recipes/${id}`),
  versions: (id: string) => req<{ versions: Array<VersionSummary & { body: RecipeBody }> }>("GET", `/api/recipes/${id}/versions`),
  saveVersion: (id: string, body: RecipeBody, changelog: string) => req<Recipe>("POST", `/api/recipes/${id}/versions`, { body, changelog }),
  restore: (id: string, vid: string) => req<Recipe>("POST", `/api/recipes/${id}/versions/${vid}/restore`),
  addNote: (id: string, text: string) => req<Recipe>("POST", `/api/recipes/${id}/notes`, { text }),
  deleteNote: (id: string, nid: string) => req<Recipe>("DELETE", `/api/recipes/${id}/notes/${nid}`),
  timerPref: (id: string, step: number, seconds: number | null) => req<Recipe>("PUT", `/api/recipes/${id}/timer-prefs`, { step, seconds }),
  cooked: (id: string) => req<Recipe>("POST", `/api/recipes/${id}/cooked`),
  rate: (id: string, rating: number | null) => req<Recipe>("PUT", `/api/recipes/${id}/rating`, { rating }),

  imports: () => req<{ imports: ImportJob[] }>("GET", "/api/imports"),
  import: (id: string) => req<ImportJob>("GET", `/api/imports/${id}`),
  importScreenshots: (files: File[]) => {
    const fd = new FormData();
    files.forEach((f) => fd.append("files", f, f.name));
    return req<ImportJob>("POST", "/api/imports/screenshots", fd);
  },
  importLink: (url: string) => req<ImportJob>("POST", "/api/imports/link", { url }),
  saveImport: (id: string, draft: Draft) => req<Recipe>("POST", `/api/imports/${id}/save`, { draft }),
  retryImport: (id: string) => req<ImportJob>("POST", `/api/imports/${id}/retry`),
  discardImport: (id: string) => req<{ ok: true }>("DELETE", `/api/imports/${id}`),

  kitchen: () => req<SyncResponse>("GET", "/api/kitchen"),
  kitchenSync: (ops: Op[]) => req<SyncResponse>("POST", "/api/kitchen/sync", { ops }),

  chefChats: () => req<{ chats: ChefChatSummary[] }>("GET", "/api/chef/chats"),
  chefChat: (id: string) => req<ChefChat>("GET", `/api/chef/chats/${id}`),
  chefAsk: (q: ChefSend) => req<ChefChat>("POST", "/api/chef/ask", q),
  chefRetry: (id: string) => req<ChefChat>("POST", `/api/chef/chats/${id}/retry`),
  chefDecide: (id: string, what: "save" | "skip") => req<{ proposal: ChefProposal; recipe: Recipe | null }>("POST", `/api/chef/proposals/${id}/${what}`),
  chefDelete: (id: string) => req<{ ok: true }>("DELETE", `/api/chef/chats/${id}`),

  pushKey: () => req<{ key: string }>("GET", "/api/push/key"),
  subscribe: (sub: PushSubscriptionJSON) => req<{ ok: true }>("POST", "/api/push/subscribe", sub),
  putTimer: (t: TimerInput) => req<{ ok: true }>("PUT", `/api/timers/${t.id}`, t),
  deleteTimer: (id: string) => req<{ ok: true }>("DELETE", `/api/timers/${id}`),
  health: () => req<{ ok: boolean; backupStale: boolean; lastBackup: string | null; claudeConfigured: boolean }>("GET", "/api/health"),
};

/** Sign in again through Cloudflare Access, then come back to this screen. */
export const signIn = () => location.assign(`/signin?to=${encodeURIComponent(location.pathname)}`);

export const media = (id: string, thumb = false) => `/media/${id}${thumb ? "/thumb" : ""}`;
