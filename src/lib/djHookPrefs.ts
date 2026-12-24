import { useSyncExternalStore } from 'react';

export interface DjHookRange {
  entrySec: number;
  exitSec: number;
}

const STORAGE_KEY = 'vispr-dj-hook-overrides-v1';

let cache: Record<string, DjHookRange> | null = null;
const listeners = new Set<() => void>();

function sanitize(input: unknown): Record<string, DjHookRange> {
  const out: Record<string, DjHookRange> = {};
  if (!input || typeof input !== 'object') return out;
  for (const [songId, value] of Object.entries(input as Record<string, unknown>)) {
    if (!songId || !value || typeof value !== 'object') continue;
    const entry = Number((value as DjHookRange).entrySec);
    const exit = Number((value as DjHookRange).exitSec);
    if (!Number.isFinite(entry) || !Number.isFinite(exit)) continue;
    const entrySec = Math.max(0, Math.round(entry));
    const exitSec = Math.max(entrySec + 1, Math.round(exit));
    out[songId] = { entrySec, exitSec };
  }
  return out;
}

function emit(): void {
  for (const listener of listeners) listener();
}

function persist(): void {
  if (!cache) return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(cache));
  } catch {
    // Storage may be unavailable (private mode / quota); keep in-memory copy.
  }
}

function read(): Record<string, DjHookRange> {
  if (cache) return cache;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    cache = raw ? sanitize(JSON.parse(raw)) : {};
  } catch {
    cache = {};
  }
  return cache;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function getSnapshot(): Record<string, DjHookRange> {
  return read();
}

export function getHookOverride(songId: string): DjHookRange | undefined {
  return read()[songId];
}

export function setHookOverride(songId: string, entrySec: number, exitSec: number): void {
  if (!songId) return;
  const entry = Math.max(0, Math.round(Number(entrySec) || 0));
  const exit = Math.max(entry + 1, Math.round(Number(exitSec) || 0));
  const current = read();
  const existing = current[songId];
  if (existing && existing.entrySec === entry && existing.exitSec === exit) return;
  cache = { ...current, [songId]: { entrySec: entry, exitSec: exit } };
  persist();
  emit();
}

export function clearHookOverride(songId: string): void {
  const current = read();
  if (!current[songId]) return;
  const next = { ...current };
  delete next[songId];
  cache = next;
  persist();
  emit();
}

/** Saved custom hook in/out points per catalog song, persisted in localStorage. */
export function useHookOverrides(): Record<string, DjHookRange> {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
