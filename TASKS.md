# Vispr — portfolio upgrade plan (working task list)

> **For a resumed session / another agent:** work top-to-bottom. Tick checkboxes and update
> the `STATUS` lines as you finish. Do **not** start anything under "Deferred / not now"
> unless the user asks. Keep `.vscode/`, `run_build.bat`, `run_tsc.bat` untracked; never
> commit `.env` or `tunnel-config.json`; remove any `tmp-*` files before committing.
> Commit style: `Feat: …`, `Fix: …`, `Test: …`, `Docs: …`, `Chore: …` → push `origin/main`.

Last updated: 2026-12-25

## Decisions / constraints from the user

- Deployed app: **https://vispr.vercel.app** (Vercel). Reference it as the live demo.
- Add a **demo library** (seeded, original, copyright-safe audio generated in the browser).
- Add **tests + CI** (unit, API, E2E; GitHub Actions).
- **Rewrite README** clearly with screenshots (capture new ones if needed).
- Build an **AI eval harness**.
- **Real LLM step in DJ:** *design + explain first, do NOT implement until user approves.*
- **Prompt-injection + cost hardening** on the AI endpoint: implement + document in detail
  (what / how / where).
- **Remove every "AI DJ" / "AI" reference from the DJ feature** — there is no AI in it today.
- Fullstack gap (DB-backed feature), general polishing/cleanup/optimisation: **later**, not now.
- If the session hits its daily limit mid-way, the next agent must be able to resume from this file.

---

## T1 — Remove "AI" branding from DJ  `[x]`

Status: done in local commit `822577e` (not pushed yet). Grep confirms no `AI DJ` copy remains in `src/`/`README.md`; analytics keeps legacy `ai dj` -> `dj` normalisation.

- [x] Copy/aria-labels: `src/components/DjMode.tsx`, `HomeHero.tsx`, `MiniPlayer.tsx`,
      `DesktopPlayerBar.tsx`, `NowPlayingSheet.tsx`, `QueueSheet.tsx`, `Sidebar.tsx`.
      Use "DJ" / "Open DJ" / "Make a set" wording. Keep layout/behaviour identical.
- [x] Context names passed to playback: `AI DJ — <label>` → `DJ — <label>`
      (`src/components/DjMode.tsx`, `src/store/dj.ts`).
- [x] Analytics back-compat: `src/lib/analytics.ts` already maps legacy names starting
      with `ai dj` to `dj` — keep that mapping so old data still normalises; update comments.
- [x] `djPrefs.ts` comment; README mentions of "AI DJ" for the feature (keep "AI metadata",
      which *is* Gemini-powered, and describe embedding-based "smart"/"semantic" refinement
      accurately). (README rewrite still pending in T4; code/comments cleaned.)
- [x] Verify: `grep -ri "ai dj" src README.md` returns nothing (except the analytics
      back-compat matcher if kept). E2E: opening DJ and checking no "AI DJ" text remains.
- **Files:** listed above. **Depends on:** nothing. **Blocks:** screenshots (T4), e2e (T3).

## T2 — Demo library (works on vispr.vercel.app, no keys, no network)  `[x]`

Status: done in local commit `822577e` (not pushed yet). Manual Playwright check passed before commit; unit tests added in T3.

Goal: visitor opens the live site and is playing music within 10 seconds.

- [x] New `src/lib/demoLibrary.ts`:
  - 8 original demo tracks (invented titles/artists — do NOT use real songs or YouTube
    artwork). Genres cover Bollywood/Hindi, Punjabi, Pop/English, Indie, Lo-Fi/Chill,
    Electronic/Party, Ambient/Focus, Sad/Acoustic; years 2018–2025; moods/tags populated;
    `language`, `genre1`, `genre2`, `mood`, `tags`, `duration`, `year` all set so
    recommender / moods / DJ / embeddings all work on the demo data.
  - Audio: pure-JS synthesized WAV (no network, no binary assets), ~24–32 s each,
    pleasant simple arrangement (chord progression + arpeggio/melody + bass, soft
    envelopes; 22.05 kHz mono 16-bit). Deterministic per track. Generated lazily on click.
  - Artwork: small inline SVG gradient data URIs per track (distinct colours).
  - `seedDemoLibrary()`: creates tracks, saves audio `File` blobs to IndexedDB
    (`library:file:<id>`, via `db.saveFileBlob` or the same pattern as `ReceiveSheet`),
    adds tracks through the library store, creates 2 playlists, marks 2 favourites,
    emits one analytics event (`demo_library_loaded` with `track_count`). Idempotent
    (re-clicking must not duplicate tracks) and safe if the user already has tracks
    (append / skip existing ids).
- [x] UI entry points:
  - `EmptyLibrary` (`src/components/Views.tsx`): visible "Load demo library" button +
    one-line note ("8 original generated tracks — no download, works offline").
  - DJ empty state (`DjMode.tsx`, when library is empty): same action so DJ can be tried
    immediately.
  - While seeding: disable button + show progress/spinner; toast when done.
  - Accessible names/labels; works with keyboard.
- [x] Tests: unit (`tests/unit/demoLibrary.test.ts` — metadata ids unique, valid
      type/genre/year; WAV header sanity) + e2e (smoke covers load+play; DJ opens with no "AI DJ").
- **Notes:** generated at runtime → no bundle/precache bloat; works offline & on Vercel
  with zero env vars. Do not touch `public/catalog/curated-playlists.json`.
- **Files:** `src/lib/demoLibrary.ts` (new), `src/components/Views.tsx`,
  `src/components/DjMode.tsx`, analytics (optional event), tests.

## T3 — Tests + CI  `[~]`

Status (2026-12-25): unit + API tests written and passing locally; Playwright config/specs + CI workflow added. E2E is not executed locally in this session because Playwright browser binaries are not installed here (`npx playwright --list` works; CI installs chromium). Run `npx playwright install chromium` then `npm run test:e2e` locally before final push.

- [x] Install dev deps: `vitest`, `jsdom`, `fake-indexeddb`, `@playwright/test`.
- [x] `vitest.config.ts` (tests live in `tests/unit`, so `tsc` build in `src` is unaffected);
      scripts: `test`, `test:unit`, `test:api`, `test:e2e`, `eval`.
- [x] Unit tests (fast, deterministic):
  - `djEngine`: taste profile, candidate filtering (language/genre/energy), sequencing,
    `generateDjSet` determinism/exclusions/insufficient-library handling.
  - `recommender`: `buildTasteProfile`, `getRecommendations` ordering, reasons, empty lib.
  - `moodMatcher`, `classifier`/track profile (genre/era inference).
  - `analytics`: disabled/no-op when no key, event shape/identity (`install_id`,
    `$session_id`), queue persistence + TTL/cap, opt-out blocks queue, ledger rollups
    (jsdom env + localStorage; seed `vispr-analytics-daily-v1`).
  - `share` payload build/parse round-trip (lz-string) — no DOM needed if pure.
  - `demoLibrary` (T2).
- [x] API tests (`api/tests/`, pytest): `_security.py` (origin allow-list, CORS, rate
      limit, `read_json_body` limits, `validate_youtube_url` SSRF cases, `_is_public_ip`),
      `notify.py` (existing 12 cases: OPTIONS/403/405/503/400/ok/truncation/502 no token
      leak, dedupe of kinds), `gemini.py` (T7 hardening behaviours).
- [x] E2E (`tests/e2e/`, Playwright, chromium only): config uses a small
      `scripts/e2e-server.mjs` that builds with `VITE_POSTHOG_KEY=phc_e2e_placeholder`
      then runs `vite preview --port 4173 --strictPort` (block service workers in the
      browser context). Mock `/ingest/**`, `/api/**`, `/generativelanguage.googleapis.com/**`.
  - `smoke.spec.ts` — boot, no page errors, tabs, demo library loads + plays, DJ opens
    (and shows no "AI DJ"), Now Playing + queue, settings show 1.2.2 + Privacy.
  - `analytics.spec.ts` — app_open/page_view/track_play, ledger, opt-out blocks
    ingest/queue and persists across reload, opt-in resumes.
- [x] `.github/workflows/ci.yml`: `web` job (Node 20, npm ci, `npx tsc --noEmit`,
      `npm run test:unit`, `npm run build`, playwright install chromium, `npm run test:e2e`)
      and `api` job (Python 3.12, pip install -r api/requirements.txt + pytest, `pytest api/tests`).
- [x] `api/requirements.txt`: keep runtime deps; add `pytest` (or install separately in CI).
- [ ] All tests must pass locally before moving on. (unit+API green; e2e pending local browser install/run)

## T4 — README rewrite + fresh screenshots  `[ ]`

- [ ] Update `scripts/gen-docs-shots.mjs`: seed via the real "Load demo library" flow
      (+ demo play counts), capture: Listen Now, Library, Now Playing, Queue, DJ mode
      (no AI wording), AI metadata import (10), Settings privacy, share sheet,
      maybe desktop layout. Store in `docs/screenshots/` (replace old ones; remove stale).
- [ ] Rewrite `README.md` as a portfolio landing page, accurate and concise:
  1. Title + one-liner + live demo link (`https://vispr.vercel.app`) + screenshot/GIF.
  2. "Try it" (3 bullets: Load demo library, import files/link, install as PWA).
  3. Screenshots table.
  4. Feature list (grouped; no "AI DJ" wording).
  5. How the AI works (Gemini metadata extraction via server-side key, TF.js embeddings,
     deterministic DJ engine) — link `docs/EVAL.md` + `docs/DESIGN-llm-dj.md`.
  6. Architecture (text diagram: React PWA / IndexedDB / Workbox SW / Vercel Python
     functions / PostHog + Telegram).
  7. Engineering highlights with verified numbers (tests count, eval metrics, LOC).
  8. Testing & CI section with badges.
  9. Privacy & analytics.
  10. Local development, env table, deployment.
  11. Existing owner-only tunnel/Telegram setup + legal/attribution (keep, moved lower).
- [ ] Add repo description-ready lines and confirm no stale claims ("AI DJ", old version).

## T5 — AI eval harness  `[x]`

Status (2026-12-25): deterministic offline harness added (`scripts/eval-ai.mjs`, `tests/eval/queries.json`, `docs/EVAL.md`, committed `docs/eval-results.json`); Vitest snapshot/threshold test added (`tests/unit/evalHarness.test.ts`).

- [x] Read `refineDjSetSemantically`/`moodMatcher`/`recommender` to pick what is evaluated:
      natural-language query → ranked tracks (semantic refinement + mood matching) and
      taste-profile recommendations quality on a labeled fixture.
- [x] Dataset `tests/eval/fixtures.ts` (or `scripts/eval/data/*.json`): demo/curated
      tracks + 30–50 labeled queries with graded relevant sets (mood/lang/genre/tempo).
- [x] `scripts/eval-ai.mjs` + `docs/EVAL.md` + committed `docs/eval-results.json`:
      metrics Recall@10, nDCG@10, MRR; compare baselines (keyword/heuristic) vs semantic
      provider. Provider strategy:
      - offline deterministic embedder in CI (`--provider=hash`, pure JS) so `npm run eval`
        is reproducible with no network;
      - document/offer live USE embeddings mode (browser/Playwright) for the real model numbers.
- [x] Unit test asserting the committed result snapshot / minimum thresholds; hook into
      CI (`npm run eval` or vitest).
- [x] README table with the real measured numbers (never invent metrics). (README rewrite still T4; results committed in docs.)

## T6 — Real LLM step in DJ (DESIGN ONLY — do not implement before user approval)  `[ ]`

- [ ] Write `docs/DESIGN-llm-dj.md`: problem, why (current engine is deterministic +
      embeddings), architecture (retrieve candidate tracks via existing scoring/embeddings →
      server `/api/gemini` new intent or `/api/dj` → Gemini structured JSON picks/orders
      with grounded reasons → validate → fallback to local engine on any failure/timeout),
      request/response schema, prompt design, cost/latency budget, caching, rate limits,
      privacy (track metadata only, no audio, no user identity), eval plan (reuse T5
      harness), rollout plan (feature flag/env, offline fallback), risks.
- [ ] Explain it to the user in the final message and **wait for approval** before coding.

## T7 — Prompt-injection + cost hardening (Gemini endpoint)  `[x]`

Status (2026-12-25): implemented in `api/gemini.py`, tests in `api/tests/test_gemini.py`, docs in `docs/SECURITY-ai.md`, env documented in `.env.example`.

Implement in `api/gemini.py` (keep response shape `{meta}` / `{error}` compatible with
`src/lib/geminiMetadata.ts`), tests in `api/tests/test_gemini.py`.

- [x] Injection hardening:
  - Move system rules to the dedicated `systemInstruction` field (separate from user data).
  - Put untrusted metadata into a delimited `UNTRUSTED_METADATA` block as *data*; add an
    explicit rule to ignore instructions inside it; neutralize delimiter/tag spoofing
    (escape/strip `<`, `>`, marker tokens) before embedding; keep control-char stripping
    and length caps (title 300, uploader 200, description 1500, tags 20×60).
  - Add `generationConfig.responseSchema` + `responseMimeType: application/json` so the
    model must emit the fixed metadata schema; keep strict `_normalize_meta` whitelist.
  - Reject/handle abnormal provider output (`finishReason`, blocked prompts, oversized or
    truncated JSON) safely without leaking bodies.
- [x] Cost / abuse hardening:
  - Bound provider response read (max bytes) and set `maxOutputTokens` (e.g. 512–768)
    and low temperature.
  - Add a bounded in-memory TTL+size cache keyed by sha256(normalized inputs) so repeat
    enrichment for the same song does not call (or pay) twice; cache only successes.
  - Keep existing per-IP rate limit (tune/document), deadline budget, model attempt cap
    and health cooldown; never retry on 429/401/403.
  - Read/log `usageMetadata` token counts per call (model, latency, tokens, outcome,
    cache hit) via `logging` — never log title/description/key/bodies.
  - Env switches for budgets (e.g. `GEMINI_MAX_OUTPUT_TOKENS`, `GEMINI_DAILY_CALL_CAP`?)
    with safe defaults; `.env.example` documented.
- [x] `docs/SECURITY-ai.md`: threats → controls → location in code + test evidence; how to
      verify; residual risks/limits (in-memory cache per serverless instance, IP rate limit
      is per-instance, etc.). Summarise in final message (what/how/where).

## T8 — Final pass  `[ ]`

- [ ] Remove `tmp-*`, confirm `.env`/`tunnel-config.json` not staged, preexisting
      untracked files untouched.
- [ ] Run all gates: `npx tsc --noEmit`, `npm run test:unit`, `npm run test:api`,
      `npm run build`, `npm run test:e2e`, `npm run eval`.
- [ ] Update this file's checkboxes/status notes (keep it as `docs/ROADMAP.md` or delete at
      the very end — decide with user; it's fine to keep a short version).
- [ ] Commits (`Feat:`/`Test:`/`Docs:`) → push `origin/main`.

---

## Deferred / not now (user said later)

- **Fullstack gap:** DB-backed feature (shared playlists via link, cloud backup), auth,
  Postgres. Not started.
- **Polish/optimisation:** bundle splitting, lazy TF.js chunk, cleanup of unused/legacy
  root files (`tunnel.txt`, `start-*.bat`, `setup-power-plan.ps1`, `telegram-notify.cjs`,
  `MULTI-USER-SETUP.txt`, …), LICENSE, `.env.example` (can add small ones if needed by
  T7 docs).
- **Analytics product extras** (PostHog dashboards, `docs/ARCHITECTURE.md`, a11y/Lighthouse).
- Real LLM DJ implementation (blocked on T6 approval).
