# Cheff Guy: notes for Claude

- pnpm workspace: `packages/shared` (schema, units, parsers), `apps/server` (Hono, better-sqlite3, raw SQL migrations in `src/db.ts`), `apps/web` (React, Vite, vite-plugin-pwa with `src/sw.ts`).
- Run `pnpm test`, `pnpm typecheck` and `pnpm build` from the root before committing.
- Recipes are stored metric. `original` keeps the source line. Conversion is deterministic code in `packages/shared/src/units.ts`, never the model.
- Each recipe version holds the full `RecipeBody` as JSON. Never edit a shipped migration; add a new one.
- Claude calls live in `apps/server/src/claude.ts`: structured outputs via `betaZodOutputFormat`, `claude-opus-5-5` for extraction with server-side fallbacks, `claude-haiku-5-5` for step headers. Every call is logged to `ai_usage` with its list-price cost.
- Icons: add the name to `apps/web/src/icons.ts` before using it; the font is subset to that list.
- UI follows Material 3 in the Lavender mist palette (`apps/web/src/styles.css`). Keep screens self-evident with as little explanatory text as possible.
- Single user. Every request must pass the Cloudflare Access JWT check in `apps/server/src/auth.ts`.
- Pantry, shopping list and week plan: one `KitchenState` changed only through `Op`s, reduced by `applyOps` in `packages/shared/src/kitchen.ts` on both the phone and the server (`apps/server/src/kitchen.ts`). The phone keeps the last server state plus an outbox (`apps/web/src/kitchen.ts`); add new behaviour as an op, never as a separate endpoint. Ingredient matching, store sections and keepers are the deterministic catalogue in `packages/shared/src/catalog.ts`.
- Groceries is a second page (`shop.html`, `src/shop/`) with its own manifest (`public/shop.webmanifest`); the service worker serves it for `/shop`.
- Chef (`apps/server/src/chef/`): `chat.ts` runs each answer in the server process, separate from the phone's request; `tools.ts` holds the read and propose tools; `sources.ts` turns Chef's `[[recipe:id]]` marks into labels only for things a tool opened in that chat. Chef never writes: the propose tools add a pending card (`proposals.ts`), and Save runs the same code as doing it by hand. Chef edits a recipe by line number (`edits.ts`), and code reads amounts and times from the new text. API messages are stored and sent back unchanged; the system prompt and tool list are the same for every request, so put anything that varies in the user message.
- `pnpm --filter @little-chef/server chef-check` asks Chef fourteen fixed questions through the real API (it costs money). Run it after changing Chef's prompt, tools or model.
