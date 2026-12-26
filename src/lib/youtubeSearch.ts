export interface YouTubeSearchResult {
  videoId: string;
  title: string;
  artist: string;
  publishedAt: string;
  thumbnailUrl: string;
  source: 'youtube';
}

const SEARCH_TIMEOUT_MS = 15_000;

export async function searchYouTubeOfficial(query: string, opts?: { recency?: 'week' | 'month' }): Promise<{ results: YouTubeSearchResult[]; error: string | null }> {
  const trimmed = query.trim().slice(0, 120);
  if (!trimmed) return { results: [], error: 'Type a search request first.' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const res = await fetch('/api/youtube_search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: trimmed, recency: opts?.recency }),
      signal: controller.signal,
    });
    const data = await res.json().catch(() => null);
    if (!res.ok || !data || typeof data !== 'object') {
      return { results: [], error: (data as any)?.error || `YouTube search failed (${res.status})` };
    }
    const results = Array.isArray((data as any).results) ? (data as any).results : [];
    return {
      results: results
        .filter((r: any) => r && typeof r.videoId === 'string' && /^[A-Za-z0-9_-]{11}$/.test(r.videoId) && typeof r.title === 'string')
        .map((r: any) => ({
          videoId: r.videoId,
          title: String(r.title || '').slice(0, 200),
          artist: String(r.artist || '').slice(0, 200),
          publishedAt: String(r.publishedAt || '').slice(0, 40),
          thumbnailUrl: String(r.thumbnailUrl || '').slice(0, 500),
          source: 'youtube' as const,
        })),
      error: null,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { results: [], error: 'YouTube search timed out. Try again.' };
    }
    return { results: [], error: 'YouTube search request failed (network). Check that the local server is running.' };
  } finally {
    clearTimeout(timer);
  }
}
