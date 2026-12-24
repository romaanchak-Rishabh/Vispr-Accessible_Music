import { useSyncExternalStore } from 'react';

export interface DjPrefs {
  /** Fade / crossfade between tracks. On by default unless the user turns it off. */
  crossfade: boolean;
}

const STORAGE_KEY = 'vispr-dj-prefs-v1';
const DEFAULTS: DjPrefs = { crossfade: true };

let cache: DjPrefs | null = null;
const listeners = new Set<() => void>();

function sanitize(input: unknown): DjPrefs {
  if (!input || typeof input !== 'object') return { ...DEFAULTS };
  const raw = input as Partial<DjPrefs>;
  return {
    crossfade: typeof raw.crossfade === 'boolean' ? raw.crossfade : DEFAULTS.crossfade,
  };
}

function emit(): void {
  for (const listener of listeners) listener();
}

function read(): DjPrefs {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cache = raw ? sanitize(JSON.parse(raw)) : { ...DEFAULTS };
  } catch {
    cache = { ...DEFAULTS };
  }
  return cache;
}

function persist(): void {
  if (!cache) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Storage may be unavailable (private mode / quota); keep the in-memory copy.
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): DjPrefs {
  return read();
}

export function setDjCrossfade(crossfade: boolean): void {
  const current = read();
  const next = Boolean(crossfade);
  if (current.crossfade === next) return;
  cache = { ...current, crossfade: next };
  persist();
  emit();
}

export function toggleDjCrossfade(): boolean {
  const next = !read().crossfade;
  setDjCrossfade(next);
  return next;
}

/** Persisted AI DJ playback preferences (crossfade defaults on). */
export function useDjPrefs(): DjPrefs {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
