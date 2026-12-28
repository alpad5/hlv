# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Session log

A running local log is kept in `HLV-LOG.md` (gitignored — never committed). At the end of each session, append a new entry summarising what was achieved, any open issues, and anything worth knowing before the next session. At the start of each session, read `HLV-LOG.md` and present a short recap to the user before doing anything else.

## What this is

**hlv** — anonymous, ephemeral, location-based messaging. No accounts, no history. Open it, post a message, see what people nearby are saying. Threads die if ignored.

## Deploying to production

**Frontend** (Cloudflare Pages → `hablan.org`):
```bash
cd frontend
VITE_API_BASE=https://backend-production-fa211.up.railway.app npm run build
npx wrangler pages deploy build --project-name hlv --commit-dirty=true
```
Run this after merging to `main` whenever you want changes live.

**Backend** (Railway) — deploys automatically on push to `main`. No manual step needed.

## Running locally

Single command to start everything:

```bash
./dev.sh
```

Starts Redis, Rust backend (port 3000), Vite frontend (port 5173), and Cloudflare tunnel. `Ctrl+C` stops all services cleanly.

If processes are left hanging after closing the terminal:
```bash
pkill -f "cargo run"; pkill -f "vite"; pkill cloudflared; redis-cli shutdown
```

Manual start (if needed individually):
```bash
redis-server --daemonize yes
cd backend && ~/.cargo/bin/cargo run
cd frontend && npm run dev
cloudflared tunnel --config ~/.cloudflared/config.yml run hlv
```

**Local:** `http://localhost:5173`
**External:** `https://hlv.bavardage.org` (via Cloudflare tunnel, requires `cloudflared` running)

## Backend (Rust + axum)

```
backend/src/
  main.rs          # server boot, router, AppState
  models.rs        # Thread, Comment, request/response types
  store.rs         # all Redis operations
  geo.rs           # coordinate fuzzing (grid snap + Gaussian jitter) and haversine distance
  ws.rs            # WebSocket handler, client registry, broadcast logic
  routes/
    threads.rs     # POST /threads, GET /feed
    comments.rs    # POST /threads/:id/comments, GET /threads/:id/comments
```

**API:**
- `POST /threads` — body: `{content, lat, lng}`
- `GET /feed?lat=&lng=&radius_km=` — threads within radius
- `POST /threads/:id/comments` — body: `{content}`
- `GET /threads/:id/comments`
- `WS /ws` — connect then send `{lat, lng, radius_km}` to register; server pushes `new_thread` and `new_comment` events

**Redis schema** (no SQL, Redis only):
- `thread:{id}` → hash with TTL
- `thread:{id}:comments` → list with TTL
- `feed:geo` → GEO set (stale entries filtered by checking if thread key exists)

**Expiry rules:**
- Inactivity TTL: 30 min, reset on each comment
- Hard cap: 60 min from `created_at`
- TTL on comment = `min(30min, expires_at - now)`, computed atomically in a Lua script in `store.rs`

**Location privacy — two layers applied at post time:**
1. Grid snap to ~100m
2. Gaussian jitter, default sigma = 300m (user-controllable sigma is a planned feature)

Stored coordinates are already fuzzed — raw location is never persisted.

**WebSocket flow:**
- Client connects → sends `{lat, lng, radius_km}` → registered in in-memory `ClientMap`
- On new thread/comment: haversine check against all clients → push to those within radius
- On disconnect: removed from map

## Frontend (SvelteKit)

```
frontend/src/
  lib/api.js              # fetch + WebSocket wrappers (relative URLs, proxied via Vite)
  routes/+page.svelte     # entire UI (single page)
  routes/+layout.js       # SSR disabled (browser-only, needs geolocation)
```

Single-page app, SSR off. All state lives in `+page.svelte`. Layout: sidebar (controls + compose) + main feed. Clicking a thread opens it in-place with comment list and reply box. Mobile: sidebar stacks above feed.

Vite proxies `/api/*` → `localhost:3000` and `/ws` → `ws://localhost:3000`, so the frontend uses only relative URLs and a single port.

**Radius slider:** 1–20km in 1km steps, stored client-side, sent to WS on change.
**Noise slider:** wired up in UI but disabled — backend sigma is hardcoded at 300m until this feature is built out.

## Cloudflare tunnel

Config lives at `~/.cloudflared/config.yml` (not in the repo). Tunnel name: `hlv`, ID: `8d5d283b-16d6-4fa1-9348-be4956d56074`. Routes `hlv.bavardage.org` → `http://127.0.0.1:5173`.

The DNS record is a CNAME pointing to `<tunnel-id>.cfargotunnel.com` — home IP changes don't affect it.

## Debugging and diagnosis

Before trying a fix, map the problem space first. Touch a couple of plausible culprits — check evidence for each — before committing to a solution. One wrong guess wastes less time than six sequential wrong guesses.

A useful starting sequence for any production issue:
1. Confirm what's actually broken (HTTP status, response body, headers) — don't assume
2. Identify the layers that could be responsible (code, CDN cache, DNS, infrastructure, deployment state)
3. Spot where the layers diverge (e.g. preview URL works but custom domain doesn't → deployment is fine, routing/cache layer is the culprit)
4. Then fix

## Branching

Trunk-based: short-lived feature branches merged to `main` via PR. `main` is always the stable state.

**Every code change must start on a new branch — never commit directly to `main`.** Before touching any file, create a branch. Branch names follow the pattern `type/short-title`, where type is one of `feature`, `fix`, `refactor`, or `chore`. The title should be concise and reflect what is being changed (e.g. `feature/icons`, `fix/mobile-overflow`, `refactor/feed-layout`). When in doubt about the right name, use the gist of the user's request to derive it.

## Code comments

All code, especially backend code, should be commented at two levels:

1. **Plain-English summaries on key sections** — written so that a non-technical person can follow what the code is doing and why. These sit above meaningful blocks (a function, a query, a data transformation) and describe the intent in simple terms, not implementation details. Example: *"Look up this thread in the database and reset its expiry timer, since someone just replied to it."*

2. **Standard inline comments** — the usual good-practice notes explaining non-obvious logic, edge cases, magic numbers, or anything a programmer would need to maintain the code safely.

When adding new code or modifying existing code, both levels should be present where appropriate.

## Planned features

- Zone picker for people who block location: choose an area by hand and browse it read-only, so they can look around without sharing where they are.
- Quoting replies: tap a reply to quote it, within the same thread only (quoting into a new thread would extend the text's life). Store the quoted reply's ID, not its text, so quotes can't be faked. One level, no nesting. Touches backend, frontend and `API.md`. Worth building once threads regularly get several replies.
- Typography: reconsider font choice — current is DM Mono (monospace, fits the anonymous/terminal feel). Outfit was a strong proportional candidate worth revisiting if the app's personality shifts toward something warmer or more accessible.

- Radius slider lower limit: consider dropping minimum from 1km → 0.5km for dense areas (0.5km steps). Tradeoff: the 300m Gaussian jitter means ~30% of posts from your immediate vicinity fall outside a 0.5km radius — users might see an empty feed in a crowded spot. Needs thought or a reduced sigma at small radii.
- User-controlled location noise (expose sigma via UI slider → send to backend)
- Live expiry countdown that ticks in real time
- `thread_expired` WebSocket event to remove dead threads from feed automatically
- Error states in UI (failed post, network issues)
- Production deployment
- CI deploy: GitHub Actions workflow on push to `main` to build the frontend and run `wrangler pages deploy`, replacing the manual command. Needs a Cloudflare API token (scoped to Pages:Edit) added as a repo secret (`CLOUDFLARE_API_TOKEN`); account ID can be a second secret or inline.
