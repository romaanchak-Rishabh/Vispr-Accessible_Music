import { mapGenre } from './metadataLookup';

export interface GeminiMetadata {
  title: string;
  artists: string[];
  album: string | null;
  year: number | null;
  genres: string[];
  language: string | null;
  mood: string | null;
  tags: string[];
  isMashup: boolean;
  isRemix: boolean;
  remixer: string | null;
}

export interface GeminiRequestResult {
  meta: GeminiMetadata | null;
  error: string | null;
  status?: number;
}

function parseMeta(raw: unknown): GeminiMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const artists = Array.isArray(r.artists) ? r.artists.filter((a): a is string => typeof a === 'string') : [];
  const genres = Array.isArray(r.genres) ? r.genres.filter((g): g is string => typeof g === 'string') : [];
  const tags = Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [];
  const meta: GeminiMetadata = {
    title: typeof r.title === 'string' ? r.title : '',
    artists,
    album: typeof r.album === 'string' && r.album.trim() ? r.album : null,
    year: typeof r.year === 'number' && Number.isFinite(r.year) ? r.year : null,
    genres,
    language: typeof r.language === 'string' && r.language.trim() ? r.language : null,
    mood: typeof r.mood === 'string' && r.mood.trim() ? r.mood : null,
    tags,
    isMashup: r.isMashup === true,
    isRemix: r.isRemix === true,
    remixer: typeof r.remixer === 'string' && r.remixer.trim() ? r.remixer : null,
  };
  if (!meta.title && meta.artists.length === 0 && !meta.album && meta.genres.length === 0) return null;
  return meta;
}

/**
 * Request AI metadata from the server-side Gemini endpoint and keep the
 * server's safe error message so the UI can explain what went wrong.
 * The API key is never exposed to the browser.
 */
export async function requestGeminiMetadata(
  title: string,
  uploader?: string,
  description?: string,
  tags?: string[],
  signal?: AbortSignal
): Promise<GeminiRequestResult> {
  if (!title.trim()) return { meta: null, error: 'A song title is required for AI metadata.' };

  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    ctrl.abort();
  }, 15000);
  const onExternalAbort = (): void => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onExternalAbort, { once: true });
  }

  try {
    const resp = await fetch('/api/gemini', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        title: title.slice(0, 300),
        uploader: uploader?.slice(0, 200),
        description: description?.slice(0, 1500),
        tags: tags?.slice(0, 20),
      }),
      signal: ctrl.signal,
    });

    let data: { meta?: unknown; error?: unknown } | null = null;
    try {
      data = (await resp.json()) as { meta?: unknown; error?: unknown };
    } catch {
      data = null;
    }

    if (!resp.ok) {
      const message =
        data && typeof data.error === 'string' && data.error.trim()
          ? data.error.trim().slice(0, 200)
          : `AI metadata request failed (HTTP ${resp.status}).`;
      return { meta: null, error: message, status: resp.status };
    }

    const meta = parseMeta(data?.meta);
    if (!meta) {
      return { meta: null, error: 'AI returned no usable metadata for this track.', status: resp.status };
    }
    return { meta, error: null, status: resp.status };
  } catch {
    if (signal?.aborted) return { meta: null, error: 'AI metadata request was cancelled.' };
    if (timedOut) return { meta: null, error: 'AI metadata request timed out. Try again.' };
    return { meta: null, error: 'Could not reach the AI metadata service.' };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onExternalAbort);
  }
}

/**
 * Request AI metadata from the server-side Gemini endpoint.
 * The API key is never exposed to the browser.
 */
export async function fetchGeminiMetadata(
  title: string,
  uploader?: string,
  description?: string,
  tags?: string[],
  signal?: AbortSignal
): Promise<GeminiMetadata | null> {
  return (await requestGeminiMetadata(title, uploader, description, tags, signal)).meta;
}

/** Map Gemini genres to our genre system */
export function mapGeminiGenres(genres: string[]): { genre1?: string; genre2?: string } {
  const mapped = genres.map(mapGenre).filter(Boolean);
  const unique = [...new Set(mapped)];
  return {
    genre1: unique[0] || undefined,
    genre2: unique[1] || undefined,
  };
}
