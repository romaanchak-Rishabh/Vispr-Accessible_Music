import { useCallback, useState } from 'react';
import type { CuratedCatalogTrack } from '../../lib/curatedCatalog';
import type { DjPlanCandidate, DjPlanResult } from '../../lib/djPlanner';
import { planDjSet } from '../../lib/djPlanner';
import { parseDjIntent, type DjIntent } from '../../lib/djIntent';
import { discoverSongs } from '../../lib/djDiscover';
import { mergePlannerCandidates } from '../../lib/djDiscoverMap';
import type { YouTubeSearchResult } from '../../lib/youtubeSearch';
import { track as trackEvent } from '../../lib/analytics';
import type { Track } from '../../types';

export type AiPlanStage = 'idle' | 'reading' | 'searching' | 'building' | 'done';

export const AI_PLAN_STAGES: Array<{ key: AiPlanStage; label: string }> = [
  { key: 'reading', label: 'Reading' },
  { key: 'searching', label: 'Searching' },
  { key: 'building', label: 'Building' },
];

export interface DjPlanning {
  prompt: string;
  setPrompt: (value: string) => void;
  busy: boolean;
  result: DjPlanResult | null;
  error: string | null;
  setError: (value: string | null) => void;
  intent: DjIntent | null;
  stage: AiPlanStage;
  ytResults: YouTubeSearchResult[];
  runPlan: () => Promise<void>;
}

interface UseDjPlanningArgs {
  tracks: Track[];
  catalogSongs: CuratedCatalogTrack[];
}

/**
 * Owns the optional "Plan with AI" request state: input prompt, in-flight
 * stage, discovery results, planner output and errors. Discovery falls back
 * to local/catalog planning when the online search is unavailable.
 */
export function useDjPlanning({ tracks, catalogSongs }: UseDjPlanningArgs): DjPlanning {
  const [prompt, setPrompt] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<DjPlanResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [intent, setIntent] = useState<DjIntent | null>(null);
  const [stage, setStage] = useState<AiPlanStage>('idle');
  const [ytResults, setYtResults] = useState<YouTubeSearchResult[]>([]);

  const runPlan = useCallback(async (): Promise<void> => {
    const request = prompt.trim();
    if (!request || busy) return;
    setBusy(true);
    setStage('reading');
    setError(null);
    setResult(null);
    setYtResults([]);
    try {
      // 1) Understand/validate request before any external/model call.
      const parsedIntent = parseDjIntent(request);
      setIntent(parsedIntent);
      if (!parsedIntent.valid) {
        setError(parsedIntent.reason || 'Invalid request.');
        return;
      }

      // 2) Optional external discovery: server-side router picks YouTube search or
      //    Gemini Google Search grounding resolved to YouTube IDs when the request
      //    asks for recent/seasonal/online songs. Only single-song results are accepted.
      let externalCandidates: DjPlanCandidate[] = [];
      if (parsedIntent.needsExternalSearch) {
        setStage('searching');
        const outcome = await discoverSongs(parsedIntent.searchQuery || parsedIntent.normalizedRequest, {
          request: parsedIntent.normalizedRequest,
          recency: parsedIntent.recency ?? undefined,
          limit: 8,
        });
        const results = outcome.results;
        if (outcome.error) {
          // Keep going with local/catalog planning; show one short, non-technical note.
          setError('Online search unavailable. Using saved songs.');
        } else {
          setYtResults(results);
          externalCandidates = results.map((r) => ({
            id: 'yt:' + r.videoId,
            title: r.title,
            artist: r.artist || 'YouTube',
            language: parsedIntent.constraints.language || '',
            era: 'recent',
            subtype: 'youtube-search',
            mood: parsedIntent.constraints.mood || '',
            energy: undefined,
            duration_sec: undefined,
            source: 'catalog' as const,
            familiarity: 'new',
          }));
        }
      }
      setStage('building');

      // 3) Build eligible candidates only from local library + repo-owned catalog (+ explicit discovery results if requested).
      const libraryCandidates: DjPlanCandidate[] = tracks.map((t) => ({
        id: t.id,
        title: t.title,
        artist: t.artist,
        language: t.language ?? (t as any).meta?.language ?? '',
        era: String(t.year ?? ''),
        subtype: t.genre2 ?? t.genre ?? '',
        mood: (t as any).mood ?? '',
        energy: undefined,
        duration_sec: Math.round(t.duration || 0),
        source: 'library' as const,
      }));
      const catalogCandidates: DjPlanCandidate[] = catalogSongs.map((s) => ({
        id: s.songId,
        title: s.title,
        artist: s.artist,
        language: s.language,
        era: s.era,
        subtype: s.subtype,
        mood: s.style || '',
        energy: s.energy,
        duration_sec: s.durationSec,
        source: 'catalog' as const,
      }));
      // Discovery results go first so the 60-candidate cap never drops them when
      // the catalog/library is large; they remain ordinary planner candidates.
      const candidates = mergePlannerCandidates(externalCandidates, libraryCandidates, catalogCandidates, 60);
      if (candidates.length < 2) {
        setError('Not enough eligible candidates. Add local tracks, load catalog, or use YouTube search.');
        return;
      }

      // 4) Constrained planner (LLM when available, deterministic fallback otherwise).
      const planned = await planDjSet({
        request: parsedIntent.normalizedRequest,
        candidates,
        limit: 12,
        constraints: parsedIntent.constraints,
      });
      setResult(planned);
      setStage('done');
      trackEvent('dj_plan_requested', {
        source: planned.source,
        candidate_count: candidates.length,
        track_count: planned.track_ids.length,
        used_youtube_search: parsedIntent.needsExternalSearch,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not plan set.');
    } finally {
      setBusy(false);
    }
  }, [prompt, busy, tracks, catalogSongs]);

  return {
    prompt,
    setPrompt,
    busy,
    result,
    error,
    setError,
    intent,
    stage,
    ytResults,
    runPlan,
  };
}
