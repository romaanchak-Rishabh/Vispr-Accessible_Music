# Vispr — Offline-First Music PWA

A portfolio-grade, offline-first music app (React + TypeScript + Vite PWA) that turns a local music library into a fast, installable streaming-style experience. It includes deterministic local DJ/set generation, optional on-device semantic refinement (TF.js), Gemini-powered metadata enrichment behind a hardened server endpoint, and anonymous privacy-conscious analytics.

**Live demo:** https://vispr.vercel.app

| Listen Now | Library | Now Playing |
|---|---|---|
| ![Listen Now](docs/screenshots/01-listen-now.png) | ![Library](docs/screenshots/02-library-songs.png) | ![Now Playing](docs/screenshots/04-now-playing.png) |

## Try it (10 seconds)

1. Open the [live demo](https://vispr.vercel.app).
2. Click **Load Demo Library** — it generates 8 original short tracks locally in your browser (no download, no API keys, works offline).
3. Play a track, open **Queue**, or open **DJ** to build a local set from your library.
4. Optional: connect your own music folder/files, or install the app as a PWA (“Add to Home Screen”).

## What this project demonstrates

- **Frontend/product engineering:** React + Zustand app with library/player/queue/playlist flows, installable PWA, offline storage, and responsive mobile/desktop UI.
- **Offline-first data model:** IndexedDB-backed library/audio blobs, local queue/history/play counts, and resilient behavior when network/backend is unavailable.
- **AI features (real, scoped):** Gemini metadata extraction (server-side key only) with strict JSON normalization; on-device TF.js Universal Sentence Encoder embeddings for semantic ranking/refinement; deterministic local DJ engine as the reliable baseline.
- **Security/cost hardening:** prompt-injection boundaries, JSON schema-constrained model output, bounded reads/tokens, rate limiting, response caching, and safe logging (no keys/metadata bodies in logs).
- **Quality engineering:** Vitest unit tests, Playwright E2E smoke/analytics tests, Python pytest API tests, GitHub Actions CI, and a committed AI eval harness.

## Features

### Core player/library
- Offline-capable PWA (service worker precache, installable shell).
- Local library from folder/file imports; metadata read from embedded tags with filename fallback.
- Playback queue, shuffle/repeat, crossfade, Media Session lock-screen controls, keyboard-friendly desktop controls.
- Playlists, favorites, recents, album/artist views, share/receive flows, backup/import.

### Demo library (portfolio-friendly)
- One-click **Load Demo Library** on empty Library/DJ states.
- 8 original generated tracks (WAV synthesized in-browser) + SVG artwork, created locally at runtime.
- No copyrighted songs/artwork and no network dependency.

### DJ (local + optional AI planner)
- Builds a playable set from tracks already in your library and/or the repo-owned curated catalog.
- **Default/local engine:** deterministic scoring/sequencing uses mood/genre/language/era/energy, listening history, favorites, recency, exclusions/locks, and seed/context controls. No LLM.
- **Optional semantic refinement (on-device):** TF.js Universal Sentence Encoder can rerank/refine in-browser when available.
- **Optional "Plan with AI" (LLM step):** server-side Gemini planner (`/api/dj_plan`) selects/orders only eligible candidate IDs (local library + repo-owned curated catalog, plus opt-in external discovery results for recent/seasonal/new-song requests) and returns short evidence-based reasons. IDs/constraints are validated; deterministic fallback is used on timeout/error/invalid output. You review before playback.
- **External song discovery (optional, tool router):** `POST /api/dj_discover` chooses among three tools: YouTube search (official Data API if `YOUTUBE_API_KEY`, else existing RapidAPI provider), official Google Programmable Search restricted to YouTube links (`GOOGLE_API_KEY` + `GOOGLE_CSE_ID`), or Gemini Google Search grounding (`GEMINI_LLM_API_KEY`) whose suggested individual songs are resolved to real YouTube video IDs through the YouTube search provider. Seasonal/specific requests prefer YouTube; recent/trending/chart requests prefer Gemini grounding when configured (then Google CSE, then YouTube), with automatic fallback while a provider is rate-limited. Only individual songs are accepted: titles with explicit multi-song/compilation wording (top-N lists, jukeboxes, mashups, medleys, full albums, N songs/hours) or non-song greeting/status uploads are dropped server- and client-side; ambiguous cues (playlist, non-stop, best of, hits, songs, collection, mix) only reject when provider duration also confirms long-form (>=20 min), so long single songs like Hanuman Chalisa are kept. When a broad request like "christmas songs" returns mostly compilations, YouTube search adds supplemental "official audio"/"official video" query phrasings to still fill the candidate list with distinct single songs. Language-mix requests (e.g. "new year songs, mostly english but few hindi") are split into per-language queries with proportional quotas (e.g. 6 English + 2 Hindi for an 8-song limit) and localized topic phrasing ("naya saal" for Hindi) so the mix and theme are honored instead of blended into noisy compilation results; a selector query rewrite never overrides the requested topic for YouTube search. Strong seasonal requests (New Year incl. localized `naya saal`/`naye saal`/`auld lang syne` wording, and Christmas) also drop results whose titles do not actually mention the requested occasion, so loosely related "vibe" tracks are not returned. An optional Gemini selector with a strict tool enum can make the tool choice; otherwise deterministic rules do. The UI shows the chosen tool, reason, provider source, and results as candidates only (nothing auto-plays); no key or listening history is sent to providers.
- **Discovered songs become the playlist:** applying a plan converts each selected result into a curated-set track (`yt:<videoId>` song id + real `youtubeId`) using the existing reviewable set list and the existing YouTube embed playback path. Discovery candidates are ordered first so the 60-candidate planner cap never drops them. Newly discovered tracks have no handpicked in/out points yet, so they default to full-song playback. The repo-owned catalog (18 sets / 472 tracks / 369 unique songs) is curated data, not duration-pruned, so long individual songs remain available; discovery filtering avoids duration-only rejection.
- No hidden background/agentic playback. Existing deterministic DJ engine is not labeled as an AI agent.

### AI metadata import (Gemini)
- Optional Gemini-powered metadata suggestions during import/rescan (title/artist/album/year/genres/mood/language/tags/mashup/remix).
- Server endpoint: `POST /api/gemini` (Vercel Python function). API key stays server-side.
- UI keeps the existing review/apply flow and shows safe error messages.

### Analytics (optional, privacy-conscious)
- Anonymous install ID + optional device label; no account/email/audio/file uploads.
- PostHog events are queued locally and sent via same-origin `/ingest` proxy; offline-safe with retry/backoff.
- Daily Telegram digest is sent via server-side `/api/notify` (token never exposed to client).
- Can be fully disabled in **Settings -> Privacy**; disabling clears queued events.

## How the AI works

| Capability | Where it runs | Network/key | Notes |
|---|---|---|---|
| Metadata extraction | `api/gemini.py` (server) + `src/lib/geminiMetadata.ts` (client caller) | Gemini API key required (server env) | Strict prompt boundary + JSON schema + normalization + caching/rate limits |
| Semantic recommendations/refinement | `src/lib/embeddings.ts`, `src/lib/recommender.ts`, `src/lib/djEngine.ts` | No Gemini key; model runs on-device (TF.js) | Deterministic heuristic fallback remains available |
| DJ set selection (default) | `src/lib/djEngine.ts` | No network required | Local deterministic scoring + sequencing (not an AI agent) |
| DJ planning (optional) | `api/dj_plan.py`, `src/lib/djPlanner.ts` | Gemini key required for AI mode; fallback works without key | LLM selects/orders only provided candidate IDs; strict schema + validation + fallback |
| DJ song discovery (optional) | `api/dj_discover.py`, `api/youtube_search.py`, `src/lib/djDiscover.ts`, `src/lib/youtubeSearch.ts` | `GEMINI_LLM_API_KEY` for Gemini Google Search grounding; `GOOGLE_API_KEY` + `GOOGLE_CSE_ID` for Google Programmable Search; `YOUTUBE_API_KEY` (official) or `RAPIDAPI_KEY` (existing provider) for YouTube search / ID resolution | Tool router picks YouTube vs Google CSE vs Gemini grounding; strict tool enum if LLM selector is used, deterministic rules otherwise; hard compilation/greeting titles dropped, soft compilation cues need long duration; language-mix requests use per-language query quotas; results are candidates only |

Detailed docs:
- [DJ planner / agent boundary, privacy, external-search decision](docs/DJ-AGENT.md)
- [AI security hardening](docs/SECURITY-ai.md)
- [Eval harness](docs/EVAL.md)

## Architecture

```text
Browser (React + Zustand + Vite PWA)
  |- UI: Views / Player / Queue / DJ / Settings
  |- Local data: IndexedDB (tracks, audio blobs, playlists, queue/history)
  |- On-device ML: TF.js Universal Sentence Encoder (semantic refinement/recs)
  |- Curated catalog: repo-owned /catalog/dj-catalog.v1.json (no external runtime fetch)
  |- Analytics: local queue + /ingest proxy (PostHog) + /api/notify digest trigger
  |
  +--> Vercel Python API (same origin)
        |- /api/gemini   : Gemini metadata extraction (hardened)
        |- /api/dj_plan  : constrained DJ planner (optional LLM, validated/fallback)
        |- /api/dj_discover : song discovery tool router (YouTube search / Google CSE / Gemini grounding -> single-song YouTube IDs)
        |- /api/youtube_search : direct YouTube search endpoint (optional)
        |- /api/notify   : Telegram daily digest (server token only)
        |- /api/*yt-dlp* : import/download bridge endpoints (optional/self-hosted supported)
```

## Engineering highlights (verified)

- **Tests (local):** 11 Vitest files / 113 tests passing; 6 pytest files / 314 tests passing (`npm run test:unit`, `npm run test:api`).
- **E2E:** Playwright smoke + analytics specs (`tests/e2e`) covering demo-library load/play, DJ open (no “AI DJ” text), Now Playing/queue, settings/privacy, analytics opt-out persistence.
- **CI:** GitHub Actions workflow (`.github/workflows/ci.yml`) runs typecheck, unit tests, build, Playwright E2E, Python API tests, and eval.
- **AI eval (committed, small proxy):** `docs/eval-results.json` over 40 labeled queries / 8 demo tracks (deterministic offline proxy; not real-model quality evidence).

| Provider | Recall@10 | nDCG@10 | MRR |
|---|---:|---:|---:|
| keyword_overlap | 1.000 | 0.932 | 0.963 |
| heuristic_mood | 1.000 | 0.959 | 0.988 |
| hash_embedding (deterministic offline proxy) | 1.000 | 0.944 | 0.975 |

> The demo corpus is small (8 tracks), so Recall@10 saturates; nDCG@10/MRR are the meaningful ranking signals. See [docs/EVAL.md](docs/EVAL.md).

## Testing & CI

```powershell
npm run test:unit   # Vitest (jsdom + fake-indexeddb)
npm run test:api    # pytest api/tests
npm run test:e2e    # Playwright (requires: npx playwright install chromium)
npm run eval        # deterministic AI eval harness -> docs/eval-results.json
npm run build       # tsc + vite build
```

CI runs on pushes/PRs to `main` via `.github/workflows/ci.yml`.

## Privacy & security

- Analytics is anonymous and optional (Settings -> Privacy). No audio/file uploads for analytics.
- Gemini key is server-only (`GEMINI_LLM_API_KEY`); never expose as `VITE_*`.
- Gemini endpoint hardening: prompt/data separation, untrusted-data delimiters, JSON schema + whitelist normalization, bounded body/read/tokens, rate limit, TTL cache, safe logs.
- Details: [docs/SECURITY-ai.md](docs/SECURITY-ai.md)

## Local development

```powershell
npm install
npm run dev
```

Local API routes (`/api/dj_plan`, `/api/dj_discover`, `/api/youtube_search`, `/api/gemini`, etc.) are proxied by Vite to `python server/app.py` on `127.0.0.1:8080`; start it (`python server/app.py`) in a second terminal. When launched directly, `server/app.py` loads `.env` from the project root; restart it after changing `.env`.

Useful commands:

```powershell
npm run build
npm run preview
npm run test:unit
npm run test:api
npm run eval
```

### Environment variables

See [.env.example](.env.example). Common ones:

| Variable | Used by | Purpose |
|---|---|---|
| `VITE_POSTHOG_KEY` | frontend build | Enables anonymous analytics when set (leave empty for no-op) |
| `VITE_POSTHOG_HOST` | Vite dev proxy | Optional PostHog host (default US cloud) |
| `GEMINI_LLM_API_KEY` | server (`/api/gemini`, `/api/dj_plan`, optional `/api/dj_discover` selector + Gemini grounding) | Gemini metadata/planner/tool-selector/Google-Search-grounding key (server-only) |
| `GEMINI_MAX_OUTPUT_TOKENS` / `GEMINI_RATE_LIMIT` / `GEMINI_CACHE_*` | server (`/api/gemini`, `/api/dj_plan`) | Cost/abuse controls |
| `YOUTUBE_API_KEY` | server (`/api/youtube_search`) | Optional official YouTube Data API v3 key for opt-in recent/new-song search (server-only; enforces published-date recency) |
| `RAPIDAPI_KEY` | server (`/api/search_v2`, `/api/youtube_search` fallback) | Existing RapidAPI search provider key; also used as DJ YouTube search fallback when no official key is set |
| `GOOGLE_API_KEY` / `GOOGLE_CSE_ID` | server (`/api/dj_discover`) | Optional alternative official Google Programmable Search JSON API key + Custom Search Engine ID (web search restricted to YouTube links); used for recent/trending discovery when Gemini grounding is not chosen/configured |
| `TELEGRAM_BOT_TOKEN` / `TELEGRAM_CHAT_ID` | server (`/api/notify`) | Daily digest delivery (server-only) |
| `ALLOWED_ORIGINS` | server | CORS allowlist for API endpoints |

## Screenshots

| | | |
|---|---|---|
| ![Listen Now](docs/screenshots/01-listen-now.png) | ![Library](docs/screenshots/02-library-songs.png) | ![Song actions](docs/screenshots/03-song-actions.png) |
| ![Now Playing](docs/screenshots/04-now-playing.png) | ![Queue](docs/screenshots/05-queue.png) | ![AI metadata](docs/screenshots/10-ai-analysis.png) |
| ![Settings server](docs/screenshots/06-settings-server.png) | ![Backup](docs/screenshots/07-settings-backup.png) | ![Paste share](docs/screenshots/08-paste-share.png) |

## Legal / attribution

This project is for personal/educational use. Do not use it to infringe copyright or platform terms. You are responsible for how you use imports/downloads and for complying with local laws and third-party service terms.

## Owner-only: shared tunnel / Telegram ops (optional)

The repo includes scripts for a self-hosted/shared yt-dlp bridge and tunnel URL sync (`start-server.bat`, `watch-tunnel.ps1`, `tunnel.txt`, `telegram-notify.cjs`). These are maintainer-ops utilities for a shared backend setup and are not required for the Vercel demo or normal local frontend development.

## Status / roadmap

Active work is tracked in [TASKS.md](TASKS.md) and [TASKS-dj-agent.md](TASKS-dj-agent.md). The DJ planner is constrained and optional (validated LLM suggestion + deterministic fallback). Full-stack DB/auth features are deferred.
