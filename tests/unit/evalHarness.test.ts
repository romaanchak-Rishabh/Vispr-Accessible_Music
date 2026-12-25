import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

type Result = { provider: string; recall10: number; ndcg10: number; mrr: number; queries: number };

describe('AI eval harness snapshot', () => {
  const resultsPath = path.resolve(process.cwd(), 'docs/eval-results.json');
  const raw = JSON.parse(fs.readFileSync(resultsPath, 'utf8')) as {
    dataset: { queryCount: number; trackCount: number };
    comparison: Result[];
  };
  const byName = Object.fromEntries(raw.comparison.map((r) => [r.provider, r]));

  it('has the expected deterministic dataset', () => {
    expect(raw.dataset.trackCount).toBe(8);
    expect(raw.dataset.queryCount).toBe(40);
    expect(raw.comparison.map((r) => r.provider)).toEqual([
      'keyword_overlap',
      'heuristic_mood',
      'hash_embedding',
    ]);
  });

  it('meets minimum quality thresholds', () => {
    expect(byName.keyword_overlap.recall10).toBeGreaterThanOrEqual(0.95);
    expect(byName.keyword_overlap.ndcg10).toBeGreaterThanOrEqual(0.85);
    expect(byName.keyword_overlap.mrr).toBeGreaterThanOrEqual(0.9);

    expect(byName.heuristic_mood.recall10).toBeGreaterThanOrEqual(0.95);
    expect(byName.heuristic_mood.ndcg10).toBeGreaterThanOrEqual(0.9);
    expect(byName.heuristic_mood.mrr).toBeGreaterThanOrEqual(0.95);

    expect(byName.hash_embedding.recall10).toBeGreaterThanOrEqual(0.95);
    expect(byName.hash_embedding.ndcg10).toBeGreaterThanOrEqual(0.88);
    expect(byName.hash_embedding.mrr).toBeGreaterThanOrEqual(0.92);
  });

  it('local heuristic does not regress below keyword baseline', () => {
    expect(byName.heuristic_mood.ndcg10).toBeGreaterThanOrEqual(byName.keyword_overlap.ndcg10);
    expect(byName.heuristic_mood.mrr).toBeGreaterThanOrEqual(byName.keyword_overlap.mrr);
  });
});
