# DJ planner / agent notes

## What uses what (honest boundary)

- **Deterministic DJ engine (default, local):** `src/lib/djEngine.ts` scores and sequences tracks using local rules over library metadata + listening history (play counts, recents, favorites, playlists), mood/genre/language/era/energy signals, seed/category, and exclusions/locks. No network, no LLM.
- **Optional semantic refinement (local/on-device):** `src/lib/embeddings.ts` / TF.js Universal Sentence Encoder can rerank/refine candidates in-browser when available. No Gemini key, no server.
- **Optional "Plan with AI" (LLM step):** `src/lib/djPlanner.ts` (client) + `api/dj_plan.py` (server) sends a **bounded, minimal candidate list** (IDs + title/artist/language/era/subtype/mood/energy/duration/source) and the user's request to Gemini. The model may **only select/order candidate IDs** and return short reasons + interpreted constraints. The server validates IDs against the allowed candidate set, drops unknown IDs, bounds output, and falls back to deterministic local planning on timeout/error/invalid output. Playback never starts automatically.
- **Not an open-ended agent:** the planner model cannot query databases, execute code, browse, or invent tracks. It receives only the candidates provided for that request.
- **Constrained discovery tool router (`POST /api/dj_discover`, server):** for external requests (recent/trending/seasonal/online songs), a separate narrow step chooses **one of two tools** and runs it server-side: `youtube_search` (official YouTube Data API v3 if `YOUTUBE_API_KEY`, else the existing RapidAPI provider if `RAPIDAPI_KEY`) or `google_search` (official Google Programmable Search JSON API if `GOOGLE_API_KEY` + `GOOGLE_CSE_ID`, restricted to YouTube links). Tool choice is made by an optional Gemini selector with a strict JSON schema (`tool` enum + query + reason), sent the untrusted user text inside delimiters; on missing key, timeout, quota/error, or invalid output it falls back to deterministic rules (seasonal/specific → YouTube; recent/trending/chart → Google when configured, else YouTube; if Google fails or returns nothing → YouTube). The response reports `tool_planned`, `tool_used`, `tool_reason`, `source`, and factual results. No model ever receives API keys or listening history.

## Privacy boundary

- No audio is uploaded.
- The planner request contains only the user's text request and minimal track metadata for eligible candidates (capped).
- No user identity, account, email, or listening history is sent to the planner endpoint beyond what is implied by the selected candidate list; the client chooses candidates locally.
- Gemini API key remains server-side (`GEMINI_LLM_API_KEY` / `GEMINI_API_KEY`).

## External search decision (YouTube/Google)

**Decision: optional server-side song discovery with a constrained tool router: YouTube search (official Data API when configured, else existing RapidAPI fallback) and official Google Programmable Search restricted to YouTube links. No scraping.**

- Default retrieval remains the user's local library and the repo-owned curated catalog (`public/catalog/dj-catalog.v1.json`).
- `api/youtube_search.py` (`POST /api/youtube_search`) remains available for direct YouTube search. Provider order:
  1. **Official YouTube Data API v3** (`googleapis.com/youtube/v3/search`) when `YOUTUBE_API_KEY` is configured; this is the path that applies the `publishedAfter` recency filter (`week`/`month`).
  2. **Existing RapidAPI search provider** (`api/v2/search.py` -> `youtube-search-and-download.p.rapidapi.com`) when `RAPIDAPI_KEY` is configured, either because no official key is set or the official call fails. This is the same server-side provider the main app's YouTube search (`/api/search_v2`) already uses, so the DJ planner works with the repo's existing `.env` without adding a new key. It does **not** apply a published-date filter (relevance search only).
  3. If neither key is configured, returns a clear 503 explaining `YOUTUBE_API_KEY` / `RAPIDAPI_KEY`.
- `api/dj_discover.py` (`POST /api/dj_discover`) is the client-facing entry point used by "Plan with AI". See the tool-router bullet above for tool choice. Google search uses the **official Google Programmable Search JSON API** (`googleapis.com/customsearch/v1`) with `siteSearch=youtube.com`, `dateRestrict=d7`/`d30` for `week`/`month`, and only keeps links whose host is YouTube and whose video ID is valid; results without a valid YouTube video ID are dropped. Unavailable/rate-limited/oversized responses are sanitized and the router falls back to YouTube search.
- `server/app.py` (local dev, `:8080`) routes `/api/youtube_search`, `/api/dj_discover`, and `/api/dj_plan` to the same `api/*.py` handlers Vercel uses, so localhost behaves like production. Launching `python server/app.py` directly also loads the project `.env` (existing env vars win); restart the local server after changing `.env`.
- Safety/UX boundaries: server-side keys only, rate-limited, no user identity/listening history sent (only the query/request text), returned results are labeled with the tool used + provider source and used only as plan candidates; the user must review and apply the plan before playback, which uses the official YouTube embed. No Google scraping was added; the optional RapidAPI fallback reuses the pre-existing provider already integrated in the main app (an unofficial third-party wrapper, so prefer `YOUTUBE_API_KEY` for compliance and date-filtered recency). The selector LLM cannot run commands or call arbitrary tools: it only returns one of two enum values, validated server-side, and the server rejects Google if not configured.
- **From discovery to playlist:** `src/components/DjMode.tsx` merges discovery results first (`src/lib/djDiscoverMap.ts`) so they survive the 60-candidate planner cap. After the planner selects IDs and the user presses **Apply plan**, selected `yt:<videoId>` candidates are converted with `buildPlannedCuratedSet` into the same `CuratedCatalogTrack` shape as handpicked sets (real `youtubeId`, `playFull: true`, zero entry/exit timings). The set then renders and plays through the existing curated-set list and official YouTube embed path — discovery only replaces the “get track list” step; review, ordering, removal, and playback stay the same. Because newly discovered videos have no curated in/out timings yet, they currently play full songs regardless of hook/full mode until timings are added.
- Why the router picks Google for recency: "famous songs released in the last week" depends on fresh web/chart coverage, which Google search with `dateRestrict` handles better; specific/seasonal requests like "christmas songs" go to YouTube search directly. Without `GOOGLE_API_KEY`/`GOOGLE_CSE_ID`, recent/trending requests fall back to YouTube search (RapidAPI fallback has no date filter) and the UI says so.
- If stronger discovery is needed later: keep official APIs only, opt-in, visible source labels, user review/selection before play, and no identity/listening-history sharing.

## YouTube playback limitations

- Catalog playback uses the **official YouTube IFrame embed** (visible player, controls/branding available).
- No hidden-iframe audio playback/prebuffering.
- No audio extraction/download in the YouTube embed path.
- YouTube availability/embeddability is controlled by YouTube/rightsholders; unavailable videos are skipped/ended gracefully.
- Vispr does not promise background/lock-screen playback for YouTube tracks.

## Evaluation limitations

- `scripts/eval-ai.mjs` + `docs/eval-results.json` is a **small deterministic offline proxy** over the 8-track demo catalog (hash/keyword/heuristic). It is a CI regression check, not proof of real model quality.
- Real embedding/model quality must be measured separately (browser TF.js path or real provider calls) and reported with dataset size and limitations.
- Paid model calls are not run in CI; provider tests use deterministic mocks/fixtures.
