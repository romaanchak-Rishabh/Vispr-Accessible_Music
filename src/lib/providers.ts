/**
 * Music source providers.
 *
 * yt-dlp  — resolves + downloads through the backend server (existing flow).
 * audius  — Audius open API, streams full tracks directly, no key/server.
 * saavn   — JioSaavn via the unofficial saavn API, direct CDN streams.
 */

export type MusicProvider = 'ytdlp' | 'audius' | 'saavn';

export interface ProviderDef {
  id: MusicProvider;
  label: string;
  hint: string;
  needsServer: boolean;
}

export const PROVIDERS: ProviderDef[] = [
  { id: 'ytdlp', label: 'YouTube', hint: 'yt-dlp server', needsServer: true },
  { id: 'audius', label: 'Audius', hint: 'Open API, direct', needsServer: false },
  { id: 'saavn', label: 'JioSaavn', hint: 'Unofficial API', needsServer: false },
];

export function providerLabel(provider: MusicProvider): string {
  return PROVIDERS.find((p) => p.id === provider)?.label ?? 'YouTube';
}

export function providerAlbum(provider: MusicProvider): string {
  if (provider === 'audius') return 'Audius';
  if (provider === 'saavn') return 'JioSaavn';
  return 'YouTube';
}

export function providerTrackId(provider: MusicProvider, id: string): string {
  if (provider === 'audius') return `a-${id}`;
  if (provider === 'saavn') return `s-${id}`;
  return `y-${id}`;
}

export interface ProviderResult {
  provider: MusicProvider;
  id: string;
  title: string;
  artist: string;
  duration?: number;
  thumbnail?: string;
  /** Direct audio stream URL for providers that don't need the yt-dlp server. */
  streamUrl?: string;
  /** Original webpage URL (YouTube links). */
  url?: string;
  album?: string;
  year?: number;
  language?: string;
  artists?: string[];
  genre?: string;
  mood?: string;
  tags?: string[];
  description?: string;
}

function sanitizeName(name: string): string {
  return (name || 'song')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 90) || 'song';
}

function withTimeout(ms: number): { signal: AbortSignal; done: () => void } {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, done: () => clearTimeout(t) };
}

// ---------------------------------------------------------------------------
// Audius
// ---------------------------------------------------------------------------

interface AudiusTrack {
  id: string;
  title?: string;
  duration?: number;
  is_streamable?: boolean;
  artwork?: Record<string, string>;
  user?: { name?: string; handle?: string };
  genre?: string;
  mood?: string;
  tags?: string;
  description?: string;
  release_date?: string;
  created_at?: string;
}

async function searchAudius(query: string, limit: number): Promise<ProviderResult[]> {
  const url = `https://api.audius.co/v1/tracks/search?query=${encodeURIComponent(query)}&limit=${limit}&app_name=VISPR`;
  const { signal, done } = withTimeout(15_000);
  try {
    const resp = await fetch(url, { signal, headers: { Accept: 'application/json' } });
    if (!resp.ok) throw new Error(`Audius search failed (HTTP ${resp.status})`);
    const data = (await resp.json()) as { data?: AudiusTrack[] };
    const tracks = data.data ?? [];
    return tracks
      .filter((t) => t.is_streamable !== false && t.id)
      .map((t) => {
        const dateStr = t.release_date || t.created_at || '';
        const yearMatch = dateStr.match(/^(\d{4})/);
        const tags = t.tags ? t.tags.split(',').map((x) => x.trim()).filter(Boolean) : undefined;
        return {
          provider: 'audius' as const,
          id: String(t.id),
          title: t.title || 'Untitled',
          artist: t.user?.name || t.user?.handle || 'Audius Artist',
          duration: t.duration,
          thumbnail: t.artwork?.['480x480'] || t.artwork?.['150x150'] || t.artwork?.['1000x1000'],
          streamUrl: `https://api.audius.co/v1/tracks/${t.id}/stream?app_name=VISPR`,
          year: yearMatch ? parseInt(yearMatch[1], 10) : undefined,
          genre: t.genre || undefined,
          mood: t.mood || undefined,
          tags: tags?.length ? tags : undefined,
          description: t.description || undefined,
        };
      });
  } finally {
    done();
  }
}

// ---------------------------------------------------------------------------
// JioSaavn (saavn.dev — unofficial)
// ---------------------------------------------------------------------------

interface SaavnDownload {
  quality?: string;
  url?: string;
}

interface SaavnSong {
  id: string;
  name?: string;
  duration?: number;
  year?: number;
  language?: string;
  album?: { name?: string };
  artists?: { primary?: { name?: string }[] };
  primaryArtists?: string;
  image?: { quality?: string; url?: string }[];
  downloadUrl?: SaavnDownload[];
}

function bestSaavnUrl(list?: SaavnDownload[]): string | undefined {
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const score = (q?: string): number => parseInt(String(q ?? '').replace(/\D/g, ''), 10) || 0;
  return [...list].sort((a, b) => score(b.quality) - score(a.quality))[0]?.url;
}

const SAAVN_HOSTS = ['https://saavn.sumit.co', 'https://saavn.dev'];

async function searchSaavn(query: string, limit: number): Promise<ProviderResult[]> {
  let songs: SaavnSong[] | null = null;
  let lastErr: unknown = null;
  for (const host of SAAVN_HOSTS) {
    const { signal, done } = withTimeout(12_000);
    try {
      const resp = await fetch(
        `${host}/api/search/songs?query=${encodeURIComponent(query)}&limit=${limit}`,
        { signal, headers: { Accept: 'application/json' } }
      );
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const data = (await resp.json()) as { data?: { results?: SaavnSong[] } };
      songs = data.data?.results ?? [];
      break;
    } catch (e) {
      lastErr = e;
    } finally {
      done();
    }
  }
  if (songs === null) {
    const msg = lastErr instanceof Error ? lastErr.message : String(lastErr);
    throw new Error(`JioSaavn search failed (${msg})`);
  }
  return songs
    .map((s) => {
      const artists = s.artists?.primary?.map((a) => a.name).filter((n): n is string => !!n) ?? [];
      const artist = artists.join(', ') || s.primaryArtists || 'JioSaavn Artist';
      const image =
        [...(s.image ?? [])].sort((a, b) => (parseInt(a.quality ?? '0', 10) || 0) - (parseInt(b.quality ?? '0', 10) || 0)).pop()?.url;
      return {
        provider: 'saavn' as const,
        id: String(s.id),
        title: s.name || 'Untitled',
        artist,
        duration: s.duration,
        thumbnail: image,
        streamUrl: bestSaavnUrl(s.downloadUrl),
        album: s.album?.name || undefined,
        year: typeof s.year === 'number' ? s.year : undefined,
        language: s.language || undefined,
        artists: artists.length ? artists : undefined,
      };
    })
    .filter((r) => r.id && r.streamUrl);
}

// ---------------------------------------------------------------------------
// Unified search
// ---------------------------------------------------------------------------

export async function searchProvider(
  provider: MusicProvider,
  query: string,
  limit: number,
  server: string,
  token: string
): Promise<ProviderResult[]> {
  if (provider === 'audius') return searchAudius(query, limit);
  if (provider === 'saavn') return searchSaavn(query, limit);

  const { searchYouTube } = await import('./ytdlp');
  const results = await searchYouTube(server, token, query, limit);
  return results.map((r) => ({
    provider: 'ytdlp' as const,
    id: r.id,
    title: r.title,
    artist: r.uploader || 'YouTube',
    duration: r.duration,
    thumbnail: r.thumbnail,
    url: r.url || `https://www.youtube.com/watch?v=${r.id}`,
  }));
}

// ---------------------------------------------------------------------------
// Direct download
// ---------------------------------------------------------------------------

export async function downloadProviderTrack(
  item: ProviderResult
): Promise<{ blob: Blob; ext: string; filename: string }> {
  if (!item.streamUrl) throw new Error('No stream URL for this track');
  const { signal, done } = withTimeout(180_000);
  let resp: Response;
  try {
    resp = await fetch(item.streamUrl, { signal, redirect: 'follow' });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    if (msg.includes('abort') || msg.includes('timeout')) throw new Error('Download timed out');
    throw new Error(`${providerLabel(item.provider)} could not stream that track`);
  } finally {
    done();
  }
  if (!resp.ok) throw new Error(`Stream failed (HTTP ${resp.status})`);
  const blob = await resp.blob();
  if (blob.size < 1024) throw new Error('Stream returned no audio');

  const mime = (blob.type || '').toLowerCase();
  const ext = mime.includes('mp4') || mime.includes('aac') || mime.includes('m4a')
    ? 'm4a'
    : mime.includes('ogg') || mime.includes('opus')
      ? 'ogg'
      : mime.includes('wav')
        ? 'wav'
        : 'mp3';
  const filename = `${sanitizeName(item.artist)} - ${sanitizeName(item.title)}.${ext}`;
  return { blob, ext, filename };
}
