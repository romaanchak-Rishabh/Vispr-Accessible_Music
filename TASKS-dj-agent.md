# DJ planner + catalog migration tasks

Branch: `feat/dj-planner-catalog` (from main). Do not commit/reset/clean. Preserve existing untracked `.vscode/`, `run_build.bat`, `run_tsc.bat`.

## A. Catalog into repo
- [ ] Inspect source license/provenance (NAUX repo: no LICENSE file, GitHub license=null). Record in `public/catalog/SOURCE.md`.
- [ ] Add normalized repo-owned `public/catalog/dj-catalog.v1.json` (factual fields only; no heat/unsure; keep ids/title/artist/youtube_id(s)/timing/language/subtype/era/energy/play_full/tags/style as needed). Original descriptions remain code-owned.
- [ ] Add `scripts/validate-catalog.mjs` (schema checks, stable IDs, duplicate song/set IDs, YouTube ID format, timing bounds, energy range, useful errors). Add npm script `catalog:validate`.
- [ ] Update `src/lib/curatedCatalog.ts` to load local `/catalog/dj-catalog.v1.json` (no external GitHub fetch). Keep types/normalization resilient.
- [ ] Add `public/catalog/README.md` with maintainer workflow (add/edit record, run validation, provenance rules).
- [ ] Keep `public/catalog/curated-playlists.json` (separate feature) intact.

## B. Constrained DJ planning agent (optional, server-side)
- [ ] Add `api/dj_plan.py` (POST /api/dj-plan): parse/validate intent constraints (mood/category/language/familiarity/energy/duration/seed/exclusions). No arbitrary DB/code execution.
- [ ] Input: user request + bounded candidate list (IDs + factual metadata only) from client; server never fetches library. Model selects/orders candidate IDs only and returns strict JSON schema `{track_ids, reasons, constraints}`.
- [ ] Validate IDs against allowed candidate set, de-dupe, enforce duration/size bounds, drop unknown IDs/reasons; fallback to deterministic local order on error/timeout/invalid output.
- [ ] Prompt-injection hardening: systemInstruction separate; untrusted request/candidate fields in delimited data block; neutralize markers/control chars; responseSchema + bounded tokens/read/timeout/rate limit/cache/logging (no secrets/PII).
- [ ] Keep Gemini key server-side; reuse `_security.py` controls.
- [ ] Client: `src/lib/djPlanner.ts` (calls endpoint), integrate into `src/store/dj.ts` / `src/components/DjMode.tsx` as optional "Plan with AI" action with constraints, reasons, review-before-play, and visible local-fallback state. Existing deterministic DJ remains default/authoritative.
- [ ] No audio upload. Send only minimal metadata.

## C. External search decision
- [ ] Do not add YouTube/Google scraping or undocumented endpoints.
- [ ] Document decision in `docs/DJ-AGENT.md`: prefer local library + repo-owned curated catalog; external discovery only via official supported API + credentials + opt-in + visible source + user selection + official embed; no identity/listening history sent. Record evidence needed to revisit.

## D. YouTube playback compliance
- [ ] Keep official YouTube embed visible (no hidden background playback). Remove/limit hidden-iframe prebuffer/standby audio behavior; ensure player/branding/controls not obscured.
- [ ] Make YouTube-vs-local playback separation clear in UI/docs; no background/lock-screen promise for YouTube.
- [ ] Handle unavailable/non-embeddable videos gracefully (skip/next, visible state).

## E. Eval
- [ ] Keep existing hash-proxy harness as fast CI regression check (labeled as proxy).
- [ ] Add larger representative hand-labeled query/set-planning fixture + holdout split; evaluate planner vs deterministic baseline (ranking quality, diversity, artist repetition, constraint adherence, invalid-output rate, latency/cost/fallback rate where measurable). Real embedding/model path measured separately; paid model calls out of CI.
- [ ] Report dataset size/limitations next to metrics.

## F. Tests/docs/verify
- [ ] Tests: catalog validation, planner schema/validation/prompt injection/bad IDs/unavailable provider/timeout/fallback, external-search decision boundaries.
- [ ] Run typecheck/build/unit/API tests; fix regressions.
- [ ] Update README, catalog docs, architecture notes, resume-facing description; label deterministic DJ as local rules/embeddings and LLM step only where used.
- [ ] Final report incl. rollback command.
