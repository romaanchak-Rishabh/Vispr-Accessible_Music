import { useCallback, useEffect, useRef, useState } from 'react';
import { loadCuratedCatalog, type CuratedCatalogTrack, type CuratedSet } from '../../lib/curatedCatalog';

export type DjCatalogStatus = 'loading' | 'success' | 'empty' | 'error';

export const DJ_CATALOG_ERROR_MESSAGE =
  "We couldn't load the curated sets. Your own library still works — check your connection and try again.";
export const DJ_CATALOG_EMPTY_MESSAGE =
  'No curated sets are available right now. You can still build a set from your own library.';

export function catalogStatusForSets(sets: CuratedSet[]): 'success' | 'empty' {
  return sets.length > 0 ? 'success' : 'empty';
}

export interface DjCatalogState {
  status: DjCatalogStatus;
  sets: CuratedSet[];
  songs: CuratedCatalogTrack[];
  error: string | null;
  retry: () => void;
}

interface CatalogSnapshot {
  status: DjCatalogStatus;
  sets: CuratedSet[];
  songs: CuratedCatalogTrack[];
  error: string | null;
}

/**
 * Owns the curated-catalog fetch lifecycle for DJ mode: loading, success,
 * empty and recoverable error (with retry). Local-library DJ planning never
 * depends on this succeeding.
 */
export function useDjCatalog(active: boolean): DjCatalogState {
  const [snapshot, setSnapshot] = useState<CatalogSnapshot>({
    status: 'loading',
    sets: [],
    songs: [],
    error: null,
  });
  const mountedRef = useRef(true);
  const requestIdRef = useRef(0);
  const startedRef = useRef(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const load = useCallback(() => {
    const requestId = ++requestIdRef.current;
    setSnapshot((prev) => ({ ...prev, status: 'loading', error: null }));
    void loadCuratedCatalog()
      .then((data) => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setSnapshot({
          status: catalogStatusForSets(data.sets),
          sets: data.sets,
          songs: data.songs ?? [],
          error: null,
        });
      })
      .catch(() => {
        if (!mountedRef.current || requestId !== requestIdRef.current) return;
        setSnapshot({ status: 'error', sets: [], songs: [], error: DJ_CATALOG_ERROR_MESSAGE });
      });
  }, []);

  useEffect(() => {
    if (!active || startedRef.current) return;
    startedRef.current = true;
    load();
  }, [active, load]);

  return { ...snapshot, retry: load };
}
