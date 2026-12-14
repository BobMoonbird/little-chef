# Cheff Guy

A personal cooking app for one cook: a recipe vault with a consistent format, cook mode with several timers, and (in later phases) a pantry, a Groceries list, a Chef assistant grounded in your own recipes and a skills coach.

It is a PWA installed on the iPhone, served from a Mac mini at home through Cloudflare Tunnel, with Cloudflare Access (Google sign-in) in front.

## What works now (phases 0 to 2)

- **Add a recipe** from 1 to 6 screenshots (Claude reads them as one recipe), from a link (the page's schema.org recipe data, with Claude as fallback), or by typing it in.
- **Review before saving**: every field editable, converted amounts and unclear lines highlighted, the source screenshots or link shown above. Nothing enters the vault unreviewed. Duplicates are flagged.
- **Recipe page**: one scrolling page with ingredients, steps (short header plus full text, key points, source images, timers, temperatures) and pinned notes; jump chips; servings scaler; metric or US units; rating.
- **Cook mode**: large type, screen kept awake, tap to finish steps, several named timers at once (adjust, +1 min, pause, remember a time for next time), timers that ring on the lock screen through Web Push, a free timer button.
- **Versions**: every edit is a new version with a one-line changelog; restore any version. The original source never changes.
- **Offline**: the whole vault is mirrored on the phone, so recipes, cook mode and timers work without signal.
- **Pantry** (phase 2): keepers only (dry goods, spices and sauces, freezer, long-life fridge items) at four levels: plenty, some, low, out. A first-fill screen lists the keepers from your recipes plus common staples. Staples that run low are offered for the list. Salt, water and the like are "always have".
- **Shopping list and This week**: plan recipes with the Plan button; "Shop for these" merges what they need across recipes, scales amounts, and adds what the pantry lacks. Items are grouped by store section in an order you set; a section you pick for an item is remembered. Recipe pages show what's missing; Recipes has "This week" and "Cookable now" filters. After a cook, "Used anything up?" updates levels and fills the list.
- **Groceries** at `/shop`: the list as its own Home Screen app with its own icon. Opens straight to the list, works offline, keeps ticks on the phone until it syncs. Ticking restocks the pantry (and adds a new keeper to it).
- **Operations**: launchd services, nightly SQLite snapshot plus photos into iCloud Drive (7 days), monthly restore drill, `/health`.

Chef and Journal tabs are placeholders until their phases.

## Layout

| Path | What |
| --- | --- |
| `packages/shared` | The recipe schema (Zod), unit conversion, ingredient and time parsers. Used by both sides. |
| `apps/server` | Node + Hono API, SQLite (WAL, FTS5), import worker, Claude calls, Web Push timers, backups. |
| `apps/web` | React + Vite PWA in the Lavender mist design. |
| `ops`, `scripts` | launchd jobs, deploy and install scripts. |
| `docs/SETUP.md` | Step-by-step setup on the Mac mini, Cloudflare and the iPhone. |

## Develop

```sh
pnpm install
cp .env.example .env    # set AUTH_MODE=off, DATA_DIR=./data and an API key for local work
pnpm --filter @little-chef/server dev     # API on :8787
pnpm --filter @little-chef/web dev        # app on :5173, proxies /api and /media
pnpm test && pnpm typecheck && pnpm build
```

`AUTH_MODE=off` is refused unless the server listens on localhost.
