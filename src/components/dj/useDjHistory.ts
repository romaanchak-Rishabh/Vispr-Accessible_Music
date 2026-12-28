import { useCallback } from 'react';
import type { CuratedCatalogTrack } from '../../lib/curatedCatalog';
import {
  clearDjHistory,
  recordDjHistory,
  useDjHistory as useDjHistoryStore,
  type DjHistoryEntry,
  type DjHistoryInput,
} from '../../lib/djHistory';
import { useLibrary } from '../../store/library';
import { useUI } from '../../store/ui';
import type { DjSession } from '../../store/dj';
import { libraryToCatalogTracks, resolveHistoryTracks, youtubeIdOfTrack } from './djHelpers';

export interface DjHistoryController {
  entries: DjHistoryEntry[];
  resolveEntry: (entry: DjHistoryEntry) => CuratedCatalogTrack[];
  recordCurated: (input: DjHistoryInput) => void;
  recordLibraryHistory: (nextSession: DjSession | null) => void;
  clearHistory: () => void;
}

interface UseDjHistoryArgs {
  catalogByYoutubeId: Map<string, CuratedCatalogTrack>;
}

/**
 * Owns DJ history persistence and replay resolution: records curated/planned
 * sets and YouTube-backed library sessions, resolves a history row back to
 * playable tracks, and clears the stored list.
 */
export function useDjHistory({ catalogByYoutubeId }: UseDjHistoryArgs): DjHistoryController {
  const entries = useDjHistoryStore();
  const showToast = useUI((s) => s.showToast);

  const resolveEntry = useCallback(
    (entry: DjHistoryEntry): CuratedCatalogTrack[] =>
      resolveHistoryTracks(entry, catalogByYoutubeId, useLibrary.getState().byId),
    [catalogByYoutubeId],
  );

  const recordCurated = useCallback((input: DjHistoryInput): void => {
    recordDjHistory(input);
  }, []);

  const recordLibraryHistory = useCallback((nextSession: DjSession | null): void => {
    if (!nextSession || nextSession.trackIds.length === 0) return;
    const lib = useLibrary.getState().byId;
    const youtubeIds: string[] = [];
    const youtubeTracks: CuratedCatalogTrack[] = [];
    for (const id of nextSession.trackIds) {
      const yt = youtubeIdOfTrack(lib[id]);
      if (!yt) continue;
      youtubeIds.push(yt);
      const resolved = catalogByYoutubeId.get(yt) ?? libraryToCatalogTracks([id], lib)[0];
      if (resolved) youtubeTracks.push(resolved);
    }
    // YouTube-backed library sets can be replayed through the fast curated
    // player; local-file-only sets keep their session snapshot as fallback.
    const allYoutube = youtubeTracks.length === nextSession.trackIds.length && youtubeTracks.length > 0;
    recordDjHistory({
      title: nextSession.label,
      kind: 'library',
      youtubeIds,
      tracks: allYoutube ? youtubeTracks : undefined,
      session: nextSession,
      categoryId: nextSession.categoryId,
    });
  }, [catalogByYoutubeId]);

  const clearHistory = useCallback((): void => {
    clearDjHistory();
    showToast('History cleared');
  }, [showToast]);

  return { entries, resolveEntry, recordCurated, recordLibraryHistory, clearHistory };
}
