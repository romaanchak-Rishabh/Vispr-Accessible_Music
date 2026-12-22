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

function parseMeta(raw: unknown): GeminiMetadata | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const artists = Array.isArray(r.artists) ? r.artists.filter((a): a is string => typeof a === 'string') : [];
  const genres = Array.isArray(r.genres) ? r.genres.filter((g): g is string => typeof g === 'string') : [];
  const tags = Array.isArray(r.tags) ? r.tags.filter((t): t is string => typeof t === 'string') : [];
  return {
    title: typeof r.title === 'string' ? r.title : '',
    artists,
    album: typeof r.album === 'string' ? r.album : null,
    year: typeof r.year === 'number' && Number.isFinite(r.year) ? r.year : null,
    genres,
    language: typeof r.language === 'string' ? r.language : null,
    mood: typeof r.mood === 'string' ? r.mood : null,
    tags,
    isMashup: r.isMashup === true,
    isRemix: r.isRemix === true,
    remixer: typeof r.remixer === 'string' ? r.remixer : null,
  };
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
  if (!title.trim()) return null;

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
      signal,
    });

    if (!resp.ok) return null;
    const data = (await resp.json()) as { meta?: unknown };
    return parseMeta(data.meta);
  } catch {
    return null;
  }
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
