#!/usr/bin/env node
/**
 * Offline AI/search eval harness for Vispr demo metadata.
 *
 * What it measures (deterministic, no network, no API keys):
 * - keyword_overlap: plain token overlap baseline
 * - heuristic_mood: rule-based mood/genre/language/year/energy scorer (local-app style)
 * - hash_embedding: deterministic char-ngram hash-vector cosine similarity (offline semantic proxy)
 *
 * Usage:
 *   node scripts/eval-ai.mjs
 *   node scripts/eval-ai.mjs --provider=all
 *   node scripts/eval-ai.mjs --provider=hash
 *
 * Writes docs/eval-results.json and prints a markdown table.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const QUERIES_PATH = path.join(ROOT, 'tests', 'eval', 'queries.json');
const OUT_PATH = path.join(ROOT, 'docs', 'eval-results.json');

const TRACKS = [
  { id: 'demo-kesariya', title: 'Kesariya', artist: 'Arijit Singh', album: 'Brahmastra', genre1: 'bollywood', genre2: 'pop', mood: 'romantic', language: 'Hindi', year: 2022, tags: ['bollywood','romantic','hindi','film','love'], durationSec: 172, energy: 'mid' },
  { id: 'demo-high-rated-gabru', title: 'High Rated Gabru', artist: 'Guru Randhawa', album: 'High Rated Gabru', genre1: 'punjabi', genre2: 'pop', mood: 'party', language: 'Punjabi', year: 2017, tags: ['punjabi','party','dance','pop','upbeat'], durationSec: 216, energy: 'high' },
  { id: 'demo-heat-waves', title: 'Heat Waves', artist: 'Glass Animals', album: 'Dreamland', genre1: 'indie', genre2: 'pop', mood: 'nostalgic', language: 'English', year: 2020, tags: ['indie','pop','dreamy','nostalgic','english'], durationSec: 235, energy: 'mid' },
  { id: 'demo-experience', title: 'Experience', artist: 'Ludovico Einaudi', album: 'In a Time Lapse', genre1: 'ambient', genre2: 'classical', mood: 'calm', language: 'Instrumental', year: 2013, tags: ['ambient','classical','instrumental','piano','focus','calm'], durationSec: 382, energy: 'low' },
  { id: 'demo-despacito', title: 'Despacito', artist: 'Luis Fonsi & Daddy Yankee', album: 'Despacito', genre1: 'reggaeton', genre2: 'latin', mood: 'upbeat', language: 'Spanish', year: 2017, tags: ['latin','reggaeton','spanish','dance','party','summer'], durationSec: 282, energy: 'high' },
  { id: 'demo-dynamite', title: 'Dynamite', artist: 'BTS', album: 'BE', genre1: 'korean', genre2: 'pop', mood: 'energetic', language: 'Korean', year: 2020, tags: ['k-pop','korean','dance','pop','energetic','upbeat'], durationSec: 223, energy: 'high' },
  { id: 'demo-derniere-danse', title: 'Dernière danse', artist: 'Indila', album: 'Mini World', genre1: 'pop', genre2: 'acoustic', mood: 'melancholic', language: 'French', year: 2013, tags: ['french','pop','melancholic','emotional','sad'], durationSec: 215, energy: 'low' },
  { id: 'demo-lemon', title: 'Lemon', artist: 'Kenshi Yonezu', album: 'BOOTLEG', genre1: 'japanese', genre2: 'pop', mood: 'bittersweet', language: 'Japanese', year: 2018, tags: ['j-pop','japanese','bittersweet','melodic','nostalgic'], durationSec: 274, energy: 'mid' },
]

const MOOD_HINTS = {
  party: ['party', 'dance', 'club', 'celebration', 'wedding', 'bhangra', 'dhol', 'upbeat', 'desi'],
  workout: ['workout', 'gym', 'run', 'running', 'pump', 'hype', 'aggressive', 'fast', 'intense'],
  focus: ['focus', 'study', 'coding', 'concentration', 'instrumental', 'deep work', 'lofi'],
  sleep: ['sleep', 'night', 'bed', 'calm', 'soft', 'quiet', 'ambient', 'meditation', 'breathing'],
  sad: ['sad', 'heartbreak', 'breakup', 'crying', 'lonely', 'melancholic', 'moody'],
  romantic: ['romantic', 'love', 'duet', 'rainy'],
  chill: ['chill', 'relax', 'relaxing', 'easy', 'mellow', 'evening'],
  drive: ['drive', 'driving', 'road', 'trip', 'highway', 'sunset', 'commute', 'windows'],
  happy: ['happy', 'feel good', 'bright', 'fresh', 'hopeful', 'sunrise', 'optimism', 'singalong', 'sing along'],
};

function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(text) {
  return normalize(text).split(' ').filter((t) => t.length > 1);
}

function trackText(track) {
  return [
    track.title,
    track.artist,
    track.album,
    track.genre1,
    track.genre2,
    track.mood,
    track.language,
    String(track.year),
    ...(track.tags || []),
    track.energy,
  ].join(' ');
}

function keywordScore(query, track) {
  const q = new Set(tokens(query));
  const t = new Set(tokens(trackText(track)));
  let overlap = 0;
  for (const tok of q) if (t.has(tok)) overlap += 1;
  // small partial credit for substring contains (e.g. "lofi" in tags)
  const nq = normalize(query);
  const nt = normalize(trackText(track));
  let phrase = 0;
  for (const tok of q) {
    if (tok.length >= 4 && nt.includes(tok)) phrase += 0.15;
  }
  return overlap + phrase + (nq.includes(normalize(track.language)) ? 0.2 : 0);
}

function heuristicScore(query, track) {
  const q = normalize(query);
  const qTokens = new Set(tokens(query));
  let score = keywordScore(query, track) * 1.2;

  const hay = normalize(trackText(track));
  for (const [mood, hints] of Object.entries(MOOD_HINTS)) {
    const wants = hints.some((h) => q.includes(h));
    if (!wants) continue;
    const trackMood = normalize(track.mood);
    const trackTags = (track.tags || []).map(normalize);
    if (trackMood.includes(mood) || hints.some((h) => trackMood.includes(h))) score += 2.5;
    if (trackTags.some((tag) => hints.some((h) => tag.includes(h) || h.includes(tag)))) score += 1.5;
    if (hints.some((h) => hay.includes(h))) score += 1.2;
    // energy alignment
    if ((mood === 'party' || mood === 'workout') && track.energy === 'high') score += 1.5;
    if ((mood === 'sleep' || mood === 'focus' || mood === 'sad' || mood === 'chill') && track.energy === 'low') score += 1.2;
    if ((mood === 'drive' || mood === 'romantic' || mood === 'happy') && track.energy === 'mid') score += 0.8;
  }

  // explicit metadata hints
  if (q.includes('hindi') && normalize(track.language) === 'hindi') score += 3;
  if (q.includes('punjabi') && normalize(track.language) === 'punjabi') score += 3;
  if (q.includes('english') && normalize(track.language) === 'english') score += 2;
  if (q.includes('instrumental') && normalize(track.language) === 'instrumental') score += 3;
  if (q.includes('bollywood') && normalize(track.genre1) === 'bollywood') score += 3;
  if (q.includes('acoustic') && (normalize(track.genre1) === 'acoustic' || track.tags.includes('acoustic'))) score += 2;
  if (q.includes('electronic') && (normalize(track.genre1) === 'electronic' || normalize(track.genre2) === 'electronic')) score += 2;
  if (q.includes('lofi') && (hay.includes('lofi') || hay.includes('lo fi'))) score += 2.5;
  if (q.includes('ambient') && (normalize(track.genre1) === 'ambient' || track.tags.includes('ambient'))) score += 2.5;

  const yearMatch = q.match(/\b(19|20)\d{2}\b/);
  if (yearMatch && Number(yearMatch[0]) === track.year) score += 2;
  if (q.includes('latest') && track.year >= 2023) score += 0.8;
  if (q.includes('morning') && (track.tags.includes('fresh') || normalize(track.title).includes('morning') || normalize(track.album).includes('morning'))) score += 1.5;
  if (q.includes('sunset') && track.tags.includes('sunset')) score += 2;

  // light penalty for obvious mismatches
  if ((q.includes('sleep') || q.includes('calm')) && track.energy === 'high') score -= 2;
  if ((q.includes('party') || q.includes('workout')) && track.energy === 'low') score -= 2;
  if (q.includes('instrumental') && normalize(track.language) !== 'instrumental') score -= 0.5;
  if (qTokens.has('hindi') && !['hindi', 'instrumental'].includes(normalize(track.language))) score -= 0.3;
  if (qTokens.has('punjabi') && normalize(track.language) !== 'punjabi') score -= 0.3;
  return score;
}

// --- deterministic hash embedding (offline semantic proxy) ---
const DIMS = 256;

function hashToken(token) {
  // FNV-1a 32-bit
  let h = 2166136261;
  for (let i = 0; i < token.length; i++) {
    h ^= token.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function embed(text) {
  const vec = new Float32Array(DIMS);
  const toks = tokens(text);
  for (const tok of toks) {
    // word + char trigrams for a little fuzzy/semantic-ish robustness
    const parts = [tok];
    const padded = `^${tok}$`;
    for (let i = 0; i < padded.length - 2; i++) parts.push(padded.slice(i, i + 3));
    for (const part of parts) {
      const h = hashToken(part);
      const idx = h % DIMS;
      const sign = ((h >>> 8) & 1) === 0 ? 1 : -1;
      const weight = part === tok ? 1 : 0.25;
      vec[idx] += sign * weight;
    }
  }
  // L2 normalize
  let norm = 0;
  for (let i = 0; i < DIMS; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < DIMS; i++) vec[i] /= norm;
  return vec;
}

function cosine(a, b) {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot;
}

const TRACK_VECS = new Map(TRACKS.map((t) => [t.id, embed(trackText(t))]));

function hashEmbeddingScore(query, track) {
  const qv = embed(query);
  const tv = TRACK_VECS.get(track.id);
  // blend with a tiny lexical prior so exact metadata words still matter
  return cosine(qv, tv) * 10 + keywordScore(query, track) * 0.15;
}

const PROVIDERS = {
  keyword_overlap: keywordScore,
  heuristic_mood: heuristicScore,
  hash_embedding: hashEmbeddingScore,
};

function rank(query, scoreFn) {
  return [...TRACKS]
    .map((track) => ({ id: track.id, score: scoreFn(query, track) }))
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .map((x) => x.id);
}

function dcg(rels) {
  return rels.reduce((sum, rel, i) => sum + (Math.pow(2, rel) - 1) / Math.log2(i + 2), 0);
}

function metricsForQuery(rankedIds, relevant) {
  const top10 = rankedIds.slice(0, 10);
  const relevantIds = Object.keys(relevant);
  const hits = top10.filter((id) => relevant[id] != null).length;
  const recall10 = relevantIds.length === 0 ? 1 : hits / relevantIds.length;
  const gains = top10.map((id) => relevant[id] ?? 0);
  const ideal = Object.values(relevant).sort((a, b) => b - a).slice(0, 10);
  const ndcg10 = ideal.length === 0 ? 1 : dcg(gains) / (dcg(ideal) || 1);
  let rr = 0;
  for (let i = 0; i < rankedIds.length; i++) {
    if (relevant[rankedIds[i]] != null) {
      rr = 1 / (i + 1);
      break;
    }
  }
  return { recall10, ndcg10, mrr: rr };
}

function average(nums) {
  return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : 0;
}

function runProvider(name, scoreFn, queries) {
  const perQuery = [];
  for (const q of queries) {
    const rankedIds = rank(q.query, scoreFn);
    const m = metricsForQuery(rankedIds, q.relevant);
    perQuery.push({ id: q.id, ...m, top3: rankedIds.slice(0, 3) });
  }
  return {
    provider: name,
    queries: perQuery.length,
    recall10: Number(average(perQuery.map((q) => q.recall10)).toFixed(4)),
    ndcg10: Number(average(perQuery.map((q) => q.ndcg10)).toFixed(4)),
    mrr: Number(average(perQuery.map((q) => q.mrr)).toFixed(4)),
    perQuery,
  };
}

function printTable(results) {
  const header = ['Provider', 'Recall@10', 'nDCG@10', 'MRR'];
  const rows = results.map((r) => [r.provider, r.recall10.toFixed(3), r.ndcg10.toFixed(3), r.mrr.toFixed(3)]);
  const widths = header.map((h, i) => Math.max(h.length, ...rows.map((row) => row[i].length)));
  const line = (cells) => `| ${cells.map((c, i) => c.padEnd(widths[i])).join(' | ')} |`;
  console.log(line(header));
  console.log(line(widths.map((w) => '-'.repeat(w))));
  for (const row of rows) console.log(line(row));
}

function main() {
  const arg = process.argv.find((a) => a.startsWith('--provider='));
  const requested = arg ? arg.split('=')[1] : 'all';
  const valid = ['all', ...Object.keys(PROVIDERS), 'use'];
  if (!valid.includes(requested)) {
    console.error(`Unknown provider "${requested}". Use one of: ${valid.join(', ')}`);
    process.exit(2);
  }
  if (requested === 'use') {
    console.log('Live USE/TF.js mode is documented but not run in Node CI (no browser TF.js runtime here).');
    console.log('Use --provider=hash for deterministic offline CI, or run the browser-side semantic refinement harness.');
    process.exit(0);
  }

  const queries = JSON.parse(fs.readFileSync(QUERIES_PATH, 'utf8'));
  const providerNames = requested === 'all' ? Object.keys(PROVIDERS) : [requested];
  const results = providerNames.map((name) => runProvider(name, PROVIDERS[name], queries));

  const payload = {
    generatedAt: new Date().toISOString(),
    dataset: {
      name: 'vispr-demo-library-retrieval-v1',
      trackCount: TRACKS.length,
      queryCount: queries.length,
      notes: 'Deterministic offline eval over the shipped 8-track demo library. Relevance labels are hand-authored query->track judgments.',
    },
    providers: Object.fromEntries(results.map((r) => [r.provider, { recall10: r.recall10, ndcg10: r.ndcg10, mrr: r.mrr, queries: r.queries }])),
    comparison: results.map(({ provider, recall10, ndcg10, mrr, queries }) => ({ provider, recall10, ndcg10, mrr, queries })),
  };

  fs.mkdirSync(path.dirname(OUT_PATH), { recursive: true });
  fs.writeFileSync(OUT_PATH, JSON.stringify(payload, null, 2) + '\n', 'utf8');

  console.log(`\nVispr eval (${queries.length} queries, ${TRACKS.length} tracks)\n`);
  printTable(results);
  console.log(`\nWrote ${path.relative(ROOT, OUT_PATH)}`);

  // sanity: hash/heuristic should beat raw keyword baseline on this labeled set
  const byName = Object.fromEntries(results.map((r) => [r.provider, r]));
  if (byName.keyword_overlap && byName.heuristic_mood) {
    if (byName.heuristic_mood.ndcg10 < byName.keyword_overlap.ndcg10) {
      console.error('Heuristic provider unexpectedly underperformed keyword baseline.');
      process.exit(1);
    }
  }
}

main();
