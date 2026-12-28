import { useEffect, useRef } from 'react';
import type { CuratedSet } from '../../lib/curatedCatalog';
import { ledgerRecordPlay, track as trackEvent, trackInfo } from '../../lib/analytics';
import { categoryFor } from './djHelpers';
import type { DjPlayback } from './useDjPlayback';

interface UseDjCuratedPlayAnalyticsArgs {
  djOpen: boolean;
  step: string;
  categoryId: string;
  activeCatalogSet: CuratedSet | null;
  playback: DjPlayback;
}

/**
 * Records curated (YouTube) DJ track plays once per track start, feeding both
 * PostHog and the local daily listening ledger (the main player records the
 * generated local-library DJ sets itself).
 */
export function useDjCuratedPlayAnalytics({
  djOpen,
  step,
  categoryId,
  activeCatalogSet,
  playback,
}: UseDjCuratedPlayAnalyticsArgs): void {
  const lastCuratedPlayRef = useRef('');
  const {
    catalogActuallyPlaying,
    catalogSet,
    catalogIndex,
    catalogEpoch,
    playHookOnly,
    crossfadeOn,
  } = playback;

  useEffect(() => {
    if (!djOpen || step !== 'set' || !catalogActuallyPlaying) return;
    const t = catalogSet[catalogIndex];
    if (!t) return;
    const key = `${catalogEpoch}:${catalogIndex}:${t.songId}`;
    if (lastCuratedPlayRef.current === key) return;
    lastCuratedPlayRef.current = key;
    const cat = categoryFor(categoryId);
    const info = {
      id: t.songId,
      title: t.title,
      artist: t.artist,
      album: cat.label,
      duration: t.durationSec,
      genre1: t.subtype || undefined,
      language: t.language || undefined,
      tags: t.tags,
    };
    const contextName = `DJ · ${activeCatalogSet?.label ?? cat.label}`;
    ledgerRecordPlay(info, 'dj_curated');
    trackEvent('track_play', {
      ...trackInfo(info),
      trigger: 'dj_curated',
      source_surface: 'dj_curated',
      context_name: contextName,
      context_type: 'dj',
      queue_length: catalogSet.length,
      queue_index: catalogIndex,
      shuffle: false,
      repeat: 'off',
      crossfade: crossfadeOn,
      hook_mode: playHookOnly && !t.playFull,
      video_id: t.youtubeId,
      played_at_hour: new Date().getHours(),
      day_of_week: new Date().getDay(),
    });
  }, [djOpen, step, catalogActuallyPlaying, catalogIndex, catalogEpoch, catalogSet, categoryId, activeCatalogSet, crossfadeOn, playHookOnly]);
}
