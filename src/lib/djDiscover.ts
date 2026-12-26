import { isSingleSongTitle, type YouTubeSearchResult } from './youtubeSearch';

export type DiscoverTool = 'youtube_search' | 'google_search' | 'gemini_search';

export interface DjDiscoverOutcome {
  results: YouTubeSearchResult[];
  toolUsed: DiscoverTool | '';
  toolPlanned: DiscoverTool | '';
  toolReason: string;
  source: string;
  note: string;
  error: string | null;
}

const DISCOVER_TIMEOUT_MS = 25_000;
const TOOLS: DiscoverTool[] = ['youtube_search', 'google_search', 'gemini_search'];
const VIDEO_ID_RE = /^[A-Za-z0-9_-]{11}$/;

function asTool(value: unknown): DiscoverTool | '' {
  return typeof value === 'string' && (TOOLS as string[]).includes(value) ? (value as DiscoverTool) : '';
}

/**
 * Ask the server-side discovery router to choose a tool (YouTube search,
 * Google Programmable Search restricted to YouTube, or Gemini Google Search
 * grounding resolved to real YouTube IDs) and return factual video metadata.
 * Only the query/request text is sent; results are plan candidates and never
 * auto-play. The API keys stay on the server.
 */
export async function discoverSongs(
  query: string,
  opts?: { request?: string; recency?: 'week' | 'month'; limit?: number },
): Promise<DjDiscoverOutcome> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed) {
    return { results: [], toolUsed: '', toolPlanned: '', toolReason: '', source: '', note: '', error: 'Type a search request first.' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DISCOVER_TIMEOUT_MS);
  try {
    const res = await fetch('/api/dj_discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: trimmed,
        request: (opts?.request || trimmed).slice(0, 280),
        recency: opts?.recency,
        limit: opts?.limit ?? 8,
      }),
      signal: controller.signal,
    });
    const data: any = await res.json().catch(() => null);
    if (!res.ok || !data || typeof data !== 'object') {
      return {
        results: [],
        toolUsed: '',
        toolPlanned: '',
        toolReason: '',
        source: '',
        note: '',
        error: (data && typeof data.error === 'string' && data.error) || `Song discovery failed (${res.status})`,
      };
    }
    const rawResults = Array.isArray(data.results) ? data.results : [];
    const seen = new Set<string>();
    const results: YouTubeSearchResult[] = [];
    for (const r of rawResults) {
      if (!r || typeof r !== 'object') continue;
      const videoId = typeof r.videoId === 'string' ? r.videoId : '';
      const title = typeof r.title === 'string' ? r.title.trim().slice(0, 200) : '';
      if (!VIDEO_ID_RE.test(videoId) || !title || seen.has(videoId) || !isSingleSongTitle(title)) continue;
      seen.add(videoId);
      results.push({
        videoId,
        title,
        artist: typeof r.artist === 'string' ? r.artist.slice(0, 200) : '',
        publishedAt: typeof r.publishedAt === 'string' ? r.publishedAt.slice(0, 40) : '',
        thumbnailUrl: typeof r.thumbnailUrl === 'string' ? r.thumbnailUrl.slice(0, 500) : '',
        source: 'youtube',
      });
    }
    return {
      results,
      toolUsed: asTool(data.tool_used),
      toolPlanned: asTool(data.tool_planned),
      toolReason: typeof data.tool_reason === 'string' ? data.tool_reason.slice(0, 280) : '',
      source: typeof data.source === 'string' ? data.source.slice(0, 60) : '',
      note: typeof data.note === 'string' ? data.note.slice(0, 280) : '',
      error: null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { results: [], toolUsed: '', toolPlanned: '', toolReason: '', source: '', note: '', error: 'Song search timed out. Try again.' };
    }
    return {
      results: [],
      toolUsed: '',
      toolPlanned: '',
      toolReason: '',
      source: '',
      note: '',
      error: 'Song search request failed (network). Check that the local server is running.',
    };
  } finally {
    clearTimeout(timer);
  }
}

export function discoverToolLabel(tool: DiscoverTool | ''): string {
  if (tool === 'google_search') return 'Google search (YouTube results)';
  if (tool === 'gemini_search') return 'Gemini Google Search grounding';
  if (tool === 'youtube_search') return 'YouTube search';
  return 'Song search';
}

export function discoverSourceLabel(source: string): string {
  switch (source) {
    case 'youtube_data_api_v3':
      return 'official YouTube Data API v3';
    case 'rapidapi_youtube_search':
      return 'existing RapidAPI YouTube search provider';
    case 'google_custom_search':
      return 'official Google Programmable Search JSON API';
    case 'gemini_google_search':
      return 'Gemini Google Search grounding (video IDs resolved via YouTube search)';
    case 'none':
      return 'no provider';
    default:
      return source || 'unknown source';
  }
}
