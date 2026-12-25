# AI eval harness

This folder evaluates Vispr's **local recommendation/retrieval quality** over the shipped demo library.
It is intentionally deterministic and offline so CI can run it without API keys or network.

## What is evaluated

Task: **natural-language/query -> ranked tracks** (the same retrieval problem used by mood/discovery/DJ candidate selection).

- Corpus: the 8 shipped demo tracks (`src/lib/demoLibrary.ts` metadata mirrored in `scripts/eval-ai.mjs`).
- Dataset: `tests/eval/queries.json` (40 hand-labeled queries with graded relevance).
- Metrics:
  - **Recall@10**: fraction of relevant tracks retrieved in top 10.
  - **nDCG@10**: ranking quality with graded relevance (higher = relevant tracks ranked earlier).
  - **MRR**: reciprocal rank of the first relevant track.

## Providers compared

| Provider | What it is | Purpose |
|---|---|---|
| `keyword_overlap` | Token overlap baseline | Simple non-AI baseline |
| `heuristic_mood` | Deterministic mood/genre/language/year/energy rules (same signal families as local DJ/mood matching) | Current local heuristic baseline |
| `hash_embedding` | Deterministic char-ngram hash-vector cosine + small lexical prior (pure JS, offline) | Reproducible offline "semantic" proxy for CI |

> Note: The production app also has TF.js Universal Sentence Encoder refinement (`refineDjSetSemantically`) for real embeddings in-browser. That path is not run in Node CI because it requires browser/TF.js runtime; this harness keeps CI reproducible while still catching ranking regressions.

## Run

```powershell
npm run eval
# or
node scripts/eval-ai.mjs
node scripts/eval-ai.mjs --provider=hash
```

Output:
- prints a Markdown table
- writes committed results to `docs/eval-results.json`

## Latest committed results (40 queries / 8 tracks)

<!-- eval-results:start -->
| Provider | Recall@10 | nDCG@10 | MRR |
|---|---:|---:|---:|
| keyword_overlap | 1.000 | 0.932 | 0.963 |
| heuristic_mood | 1.000 | 0.959 | 0.988 |
| hash_embedding | 1.000 | 0.944 | 0.975 |
<!-- eval-results:end -->

Because the demo corpus is small (8 tracks), Recall@10 saturates; nDCG@10/MRR are the meaningful differentiators.

## Regression gate

`tests/unit/evalHarness.test.ts` reads `docs/eval-results.json` and asserts minimum thresholds so ranking quality does not silently regress.
