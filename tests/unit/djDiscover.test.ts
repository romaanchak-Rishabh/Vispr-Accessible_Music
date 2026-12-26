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
    expect(discoverToolLabel('youtube_search')).toBe('YouTube search');
    expect(discoverToolLabel('')).toBe('Song search');
    expect(discoverSourceLabel('youtube_data_api_v3')).toContain('official YouTube Data API v3');
    expect(discoverSourceLabel('rapidapi_youtube_search')).toContain('RapidAPI');
    expect(discoverSourceLabel('google_custom_search')).toContain('Google Programmable Search');
    expect(discoverSourceLabel('')).toBe('unknown source');
  });
});
