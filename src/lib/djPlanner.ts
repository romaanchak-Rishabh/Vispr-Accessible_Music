export interface DjPlanConstraints {
  mood: string | null;
  language: string | null;
  energy: string | null;
  familiarity: string | null;
  target_minutes: number | null;
}

export interface DjPlanCandidate {
  id: string;
  title: string;
  artist: string;
  language?: string;
  era?: string;
  subtype?: string;
  mood?: string;
  energy?: number;
  duration_sec?: number;
  source: 'library' | 'catalog';
  familiarity?: string;
}

export interface DjPlanResult {
  track_ids: string[];
  reasons: Record<string, string>;
  constraints: DjPlanConstraints;
  source: 'gemini' | 'fallback';
  note: string;
}

const DEFAULT_CONSTRAINTS: DjPlanConstraints = { mood: null, language: null, energy: null, familiarity: null, target_minutes: null };

function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

function normalizeConstraints(raw: any): DjPlanConstraints {
  const c = raw && typeof raw === 'object' ? raw : {};
  const target = c.target_minutes;
  return {
    mood: typeof c.mood === 'string' && c.mood.trim() ? c.mood.trim().slice(0, 40) : null,
    language: typeof c.language === 'string' && c.language.trim() ? c.language.trim().slice(0, 40) : null,
    energy: typeof c.energy === 'string' && c.energy.trim() ? c.energy.trim().slice(0, 40) : null,
    familiarity: typeof c.familiarity === 'string' && c.familiarity.trim() ? c.familiarity.trim().slice(0, 40) : null,
    target_minutes: typeof target === 'number' && Number.isFinite(target) ? clamp(Math.round(target), 5, 180) : null,
  };
}

function tokenize(s: string): string[] {
  return s.toLowerCase().replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((w) => w.length > 1);
}

function scoreCandidate(reqWords: string[], normalized: DjPlanConstraints, c: DjPlanCandidate): number {
  const hay = [c.title, c.artist, c.language, c.era, c.subtype, c.mood, c.source, ...(c.id.startsWith('yt:') ? ['youtube recent external'] : [])].filter(Boolean).join(' ').toLowerCase();
  let score = 0;
  for (const w of reqWords) if (hay.includes(w)) score += 3;
  if (normalized.mood) {
    const want = normalized.mood.toLowerCase();
    if (hay.includes(want)) score += 4;
  }
  if (normalized.language) {
    const want = normalized.language.toLowerCase();
    if ((c.language || '').toLowerCase().includes(want)) score += 3;
    else if (c.language) score -= 1;
  }
  if (normalized.energy === 'high' && typeof c.energy === 'number') score += Math.max(0, c.energy - 5) * 0.25;
  if (normalized.energy === 'low' && typeof c.energy === 'number') score += Math.max(0, 6 - c.energy) * 0.25;
  if (c.source === 'library') score += 0.1;
  return score;
}

function localFallback(request: string, candidates: DjPlanCandidate[], constraints: Partial<DjPlanConstraints>, limit: number): DjPlanResult {
  const normalized = normalizeConstraints(constraints);
  const reqWords = tokenize(request);
  const scored = candidates.map((c) => ({ c, score: scoreCandidate(reqWords, normalized, c) }))
    .sort((a, b) => b.score - a.score || a.c.id.localeCompare(b.c.id));
  const best = scored[0]?.score ?? 0;
  const STOP = new Set(['song','songs','track','tracks','music','playlist','set','mix','some','good','best','the','for','and','with','please','make','play','want','a','an','new','latest','recent','fresh','famous','popular','top','hit','hits','banger','bangers','vibe','vibes']);
  const meaningful = reqWords.filter((w) => w.length > 2 && !STOP.has(w));
  const mood = (normalized.mood || '').toLowerCase();
  const topicalBest = scored.reduce((m, x) => {
    const hay = [x.c.title,x.c.artist,x.c.language,x.c.era,x.c.subtype,x.c.mood].filter(Boolean).join(' ').toLowerCase();
    let hits = meaningful.filter((w) => hay.includes(w)).length;
    if (mood && hay.includes(mood)) hits += 1;
    return Math.max(m, hits);
  }, 0);
  // If request has specific words but no topical/word match, don't return random unrelated tracks.
  if (meaningful.length > 0 && topicalBest === 0) {
    return {
      track_ids: [],
      reasons: {},
      constraints: normalized,
      source: 'fallback',
      note: 'No matching tracks found in your local library/catalog for this request. For specific/new songs, use a searchable request (song discovery via YouTube/Google) or import matching tracks.',
    };
  }
  const minScore = best > 0 ? 1 : 0;
  const picked = scored.filter((x) => x.score >= minScore).slice(0, limit).map((x) => x.c);
  const reasons: Record<string, string> = {};
  for (const c of picked) {
    const bits = [c.language, c.mood || c.subtype, c.era].filter(Boolean) as string[];
    reasons[c.id] = bits.length ? `Matches ${bits.slice(0, 2).join(', ')}` : 'Matches your request';
  }
  return {
    track_ids: picked.map((c) => c.id),
    reasons,
    constraints: normalized,
    source: 'fallback',
    note: best <= 1
      ? 'Local fallback used. Matches were weak; try adding more library tracks or use YouTube search for specific/new songs.'
      : 'Used local deterministic planning (AI planner unavailable).',
  };
}

export async function planDjSet(args: {
  request: string;
  candidates: DjPlanCandidate[];
  constraints?: Partial<DjPlanConstraints>;
  limit?: number;
  signal?: AbortSignal;
}): Promise<DjPlanResult> {
  const limit = clamp(Math.round(args.limit ?? 12), 3, 20);
  const candidates = args.candidates.slice(0, 60);
  const constraints = normalizeConstraints(args.constraints ?? DEFAULT_CONSTRAINTS);
  try {
    const res = await fetch('/api/dj_plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ request: args.request, candidates, constraints, limit }),
      signal: args.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || typeof data !== 'object') throw new Error((data as any)?.error || `Planner failed (${res.status})`);
    const plan = (data as any).plan;
    if (!plan || !Array.isArray(plan.track_ids)) throw new Error('Invalid planner response');
    const allowed = new Set(candidates.map((c) => c.id));
    const seen = new Set<string>();
    const ids = plan.track_ids.filter((id: unknown) => typeof id === 'string' && allowed.has(id) && !seen.has(id) && (seen.add(id), true)).slice(0, limit);
    if (ids.length === 0) {
      // Model/fallback returned nothing usable; try local fallback.
      return localFallback(args.request, candidates, constraints, limit);
    }
    const reasons: Record<string, string> = {};
    const rawReasons = plan.reasons && typeof plan.reasons === 'object' ? plan.reasons : {};
    for (const id of ids) {
      const r = (rawReasons as any)[id];
      reasons[id] = typeof r === 'string' && r.trim() ? r.trim().slice(0, 120) : 'Matches your request';
    }
    return {
      track_ids: ids,
      reasons,
      constraints: normalizeConstraints(plan.constraints),
      source: plan.source === 'gemini' ? 'gemini' : 'fallback',
      note: typeof plan.note === 'string' && plan.note.trim() ? plan.note.trim().slice(0, 160) : (plan.source === 'gemini' ? 'Planned with AI from eligible candidates only. Review before playing.' : 'Used local deterministic planning.'),
    };
  } catch {
    return localFallback(args.request, candidates, constraints, limit);
  }
}
