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

### DJ (local engine)
- Builds a playable set from tracks already in your library.
- Deterministic scoring/sequencing uses mood/genre/language/era/energy, listening history, favorites, recency, exclusions/locks, and seed/context controls.
- Optional background semantic refinement uses on-device TF.js embeddings when available; heuristic set remains usable.
- No “AI DJ” branding (the core DJ flow is local; semantic refinement is local/on-device).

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
| DJ set selection | `src/lib/djEngine.ts` | No network required | Local scoring + sequencing over library metadata/listening signals |

Detailed docs:
- [AI security hardening](docs/SECURITY-ai.md)
- [Eval harness](docs/EVAL.md)
- [LLM DJ design (not implemented; pending approval)](TASKS.md) — intentionally deferred

## Architecture

```text
Browser (React + Zustand + Vite PWA)
  |- UI: Views / Player / Queue / DJ / Settings
  |- Local data: IndexedDB (tracks, audio blobs, playlists, queue/history)
  |- On-device ML: TF.js Universal Sentence Encoder (semantic refinement/recs)
  |- Analytics: local queue + /ingest proxy (PostHog) + /api/notify digest trigger
  |
  +--> Vercel Python API (same origin)
        |- /api/gemini   : Gemini metadata extraction (hardened)
        |- /api/notify   : Telegram daily digest (server token only)
        |- /api/*yt-dlp* : import/download bridge endpoints (optional/self-hosted supported)
```

## Engineering highlights (verified)

- **Tests (local):** 7 Vitest files / 87 tests passing; 3 pytest files / 187 tests passing (`npm run test:unit`, `npm run test:api`).
- **E2E:** Playwright smoke + analytics specs (`tests/e2e`) covering demo-library load/play, DJ open (no “AI DJ” text), Now Playing/queue, settings/privacy, analytics opt-out persistence.
- **CI:** GitHub Actions workflow (`.github/workflows/ci.yml`) runs typecheck, unit tests, build, Playwright E2E, Python API tests, and eval.
- **AI eval (committed):** `docs/eval-results.json` over 40 labeled queries / 8 demo tracks.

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
| `GEMINI_LLM_API_KEY` | server (`/api/gemini`) | Gemini metadata extraction key (server-only) |
| `GEMINI_MAX_OUTPUT_TOKENS` / `GEMINI_RATE_LIMIT` / `GEMINI_CACHE_*` | server (`/api/gemini`) | Cost/abuse controls |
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

Active work is tracked in [TASKS.md](TASKS.md). The next approved AI step is an LLM-assisted DJ rerank (design only until approved); full-stack DB/auth features are deferred.
