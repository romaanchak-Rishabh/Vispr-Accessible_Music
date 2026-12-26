import { describe, expect, it, vi } from 'vitest';
import { discoverSongs, discoverSourceLabel, discoverToolLabel } from '../../src/lib/djDiscover';

function mockFetchResponse(status: number, body: unknown, opts?: { jsonThrows?: boolean }) {
  return vi.fn(async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => {
      if (opts?.jsonThrows) throw new Error('not json');
      return body;
    },
  }));
}

describe('discoverSongs client', () => {
  it('rejects blank queries without calling fetch', async () => {
    const fetchMock = mockFetchResponse(200, { results: [] });
    vi.stubGlobal('fetch', fetchMock);
    const out = await discoverSongs('   ');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(out.error).toMatch(/search request/i);
    expect(out.results).toEqual([]);
  });

  it('posts bounded query/request to /api/dj_discover and filters invalid results', async () => {
    const fetchMock = mockFetchResponse(200, {
      tool_planned: 'google_search',
      tool_used: 'google_search',
      tool_reason: 'Recent release request.',
      source: 'google_custom_search',
      results: [
        { videoId: 'abcdefghijk', title: '  New Hit  ', artist: 'Artist', publishedAt: '2026-12-20T00:00:00Z', thumbnailUrl: 'https://img' },
        { videoId: 'bad', title: 'Bad ID' },
        { videoId: 'abcdefghijk', title: 'Duplicate' },
        { videoId: 'bcdefghijkl', title: '   ' },
        { videoId: 'cdefghijklm', title: 'Second Song' },
        null,
        'nope',
      ],
    });
    vi.stubGlobal('fetch', fetchMock);
    const out = await discoverSongs('  latest hits  ', { request: 'latest hits this week', recency: 'week', limit: 5 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = (fetchMock.mock.calls[0] as unknown) as [string, RequestInit];
    expect(url).toBe('/api/dj_discover');
    expect(init.method).toBe('POST');
    const sent = JSON.parse(String(init.body));
    expect(sent).toEqual({ query: 'latest hits', request: 'latest hits this week', recency: 'week', limit: 5 });
    expect(out.error).toBeNull();
    expect(out.toolPlanned).toBe('google_search');
    expect(out.toolUsed).toBe('google_search');
    expect(out.toolReason).toBe('Recent release request.');
    expect(out.source).toBe('google_custom_search');
    expect(out.results.map((r) => r.videoId)).toEqual(['abcdefghijk', 'cdefghijklm']);
    expect(out.results[0].title).toBe('New Hit');
    expect(out.results[0].source).toBe('youtube');
  });

  it('recognizes Gemini grounding and drops compilation-style results client-side', async () => {
    vi.stubGlobal('fetch', mockFetchResponse(200, {
      tool_planned: 'gemini_search',
      tool_used: 'gemini_search',
      tool_reason: 'Fresh songs via grounding.',
      source: 'gemini_google_search',
      results: [
        { videoId: 'abcdefghijk', title: 'Wham! - Last Christmas', artist: 'Wham!' },
        { videoId: 'bcdefghijkl', title: 'Top 50 Christmas Songs of All Time', artist: 'Comp' },
        { videoId: 'cdefghijklm', title: '2 Hours of Christmas Music', artist: 'Comp' },
        { videoId: 'efghijklmno', title: 'Happy New Year 2027 Wishes | Greeting Video', artist: 'Wishes' },
        { videoId: 'defghijklmn', title: 'Mariah Carey - All I Want for Christmas Is You', artist: 'Mariah Carey' },
        { videoId: 'fghijklmnop', title: 'Wham! - Last Christmas (Official Video)', artist: 'Wham!' },
        { videoId: 'ghijklmnopq', title: 'Christmas Songs Playlist', artist: 'Comp' },
      ],
    }));
    const out = await discoverSongs('christmas songs');
    expect(out.error).toBeNull();
    expect(out.toolPlanned).toBe('gemini_search');
    expect(out.toolUsed).toBe('gemini_search');
    expect(out.source).toBe('gemini_google_search');
    // Hard markers are dropped client-side; soft titles have no client-side duration,
    // so the server decides them with duration corroboration.
    expect(out.results.map((r) => r.videoId)).toEqual([
      'abcdefghijk',
      'defghijklmn',
      'fghijklmnop',
      'ghijklmnopq',
    ]);
  });

  it('normalizes unknown tool names and keeps the server error message', async () => {
    vi.stubGlobal('fetch', mockFetchResponse(503, { error: 'Google search is not configured on the server.', tool_used: 'shell_exec' }));
    const out = await discoverSongs('christmas songs');
    expect(out.error).toBe('Google search is not configured on the server.');
    expect(out.toolUsed).toBe('');
    expect(out.toolPlanned).toBe('');
    expect(out.results).toEqual([]);
  });

  it('handles non-JSON error responses with a status fallback', async () => {
    vi.stubGlobal('fetch', mockFetchResponse(502, null, { jsonThrows: true }));
    const out = await discoverSongs('christmas songs');
    expect(out.error).toBe('Song discovery failed (502)');
  });

  it('reports network failures clearly', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('fetch failed'); }));
    const out = await discoverSongs('christmas songs');
    expect(out.error).toMatch(/network/i);
    expect(out.results).toEqual([]);
  });

  it('reports timeouts distinctly', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new DOMException('Aborted', 'AbortError'); }));
    const out = await discoverSongs('christmas songs');
    expect(out.error).toMatch(/timed out/i);
  });

  it('returns a note for an empty successful search', async () => {
    vi.stubGlobal('fetch', mockFetchResponse(200, {
      tool_planned: 'youtube_search',
      tool_used: 'youtube_search',
      tool_reason: 'Seasonal query.',
      source: 'none',
      note: 'No matching results found.',
      results: [],
    }));
    const out = await discoverSongs('christmas songs');
    expect(out.error).toBeNull();
    expect(out.results).toEqual([]);
    expect(out.toolUsed).toBe('youtube_search');
    expect(out.note).toBe('No matching results found.');
  });

  it('labels tools and sources honestly', () => {
    expect(discoverToolLabel('google_search')).toContain('Google search');
    expect(discoverToolLabel('gemini_search')).toContain('Gemini');
    expect(discoverToolLabel('youtube_search')).toBe('YouTube search');
    expect(discoverToolLabel('')).toBe('Song search');
    expect(discoverSourceLabel('youtube_data_api_v3')).toContain('official YouTube Data API v3');
    expect(discoverSourceLabel('rapidapi_youtube_search')).toContain('RapidAPI');
    expect(discoverSourceLabel('google_custom_search')).toContain('Google Programmable Search');
    expect(discoverSourceLabel('gemini_google_search')).toContain('Gemini Google Search grounding');
    expect(discoverSourceLabel('')).toBe('unknown source');
  });

  it('detects single-song titles vs compilations', async () => {
    const { isSingleSongTitle } = await import('../../src/lib/youtubeSearch');
    expect(isSingleSongTitle('Wham! - Last Christmas (Official Video)')).toBe(true);
    expect(isSingleSongTitle('Mariah Carey - All I Want for Christmas Is You')).toBe(true);
    expect(isSingleSongTitle('Hanuman Chalisa')).toBe(true);
    expect(isSingleSongTitle('Top 50 Christmas Songs of All Time')).toBe(false);
    expect(isSingleSongTitle('Non-Stop Arijit Singh Jukebox 2026')).toBe(false);
    expect(isSingleSongTitle('Arijit Singh Mashup 2025')).toBe(false);
    expect(isSingleSongTitle('2 Hours of Christmas Music')).toBe(false);
    expect(isSingleSongTitle('Happy New Year 2027 Wishes | Greeting Video')).toBe(false);
    // Soft cues need server-side duration corroboration, so the browser keeps them.
    expect(isSingleSongTitle('Christmas Songs Playlist')).toBe(true);
    expect(isSingleSongTitle('Best Of Arijit Singh 2024')).toBe(true);
    expect(isSingleSongTitle('Drake - Nonstop')).toBe(true);
  });
});
