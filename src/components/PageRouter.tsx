import { lazy, Suspense } from 'react';
import { useEffect, useMemo, useState, useCallback, useRef } from 'react';
import type { JSX } from 'react';
import { useLibrary, getFavourites, getMostListened, isAutoPlaylist, AUTO_FAVOURITES_ID, AUTO_MOST_LISTENED_ID, SMART_PLAYLISTS, isSmartPlaylist, getSmartPlaylistTracks } from '../store/library';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { useSettings } from '../store/settings';
import type { Album, Artist, Track } from '../types';
import { formatArtist } from '../types';
import { TrackRow } from './TrackRow';
import { Artwork } from './Artwork';
import { PlaylistArtwork } from './PlaylistArtwork';
import { EmptyLibrary } from './Views';
import { ImportBar } from './ImportBar';
import { ChevronRightIcon, PlusCircleIcon, EllipsisIcon, ShuffleIcon, PlayIcon, SparklesIcon, ShareIcon, SpinnerIcon, MagnifyingGlassIcon, CloseIcon } from './Icons';
import { getRecommendations, getSmartRecommendations, type Recommendation } from '../lib/recommender';
import { getTrackProfile } from '../lib/classifier';
import { formatGenre } from '../lib/tags';
import { ReceiveTextSheet } from './ReceiveTextSheet';
import { PasteShareSheet } from './PasteShareSheet';
import { shareTracks, shareAlbum, shareArtist, sharePlaylist, shareMix } from '../lib/share';
import { searchProvider, providerLabel, type ProviderResult } from '../lib/providers';
import { ImportConfirmSheet, type ImportOverrides } from './ImportConfirmSheet';
import { PostImportSheet } from './PostImportSheet';
import { track as trackEvent } from '../lib/analytics';

async function isServerReachable(server: string): Promise<boolean> {
  const base = server?.trim().replace(/\/+$/, '') || '';
  const url = base ? `${base}/api/ping` : '/api/ping';
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const r = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    return r.ok;
  } catch {
    return false;
  }
}

export function PageRouter(): JSX.Element {
  const pageStack = useUI((s) => s.pageStack);
  const page = pageStack[pageStack.length - 1];

  if (!page) return <div style={{ padding: 16 }}>Loading...</div>;

  switch (page.type) {
    case 'listen':
      return <ListenNowLazy />;
    case 'forYou':
      return <ForYouPage />;
    case 'browse':
      return <BrowseView />;
    case 'library':
      return <LibraryView section={page.section} />;
    case 'search':
      return <SearchView />;
    case 'album':
      return <AlbumDetailView albumKey={page.key} />;
    case 'artist':
      return <ArtistDetailView name={page.name} />;
    case 'playlist':
      return <PlaylistDetailView playlistId={page.id} />;
    case 'mix-detail':
      return <MixDetailView mix={page} />;
    case 'settings':
      return (
        <Suspense fallback={<RouteLoading />}>
          <SettingsPage />
        </Suspense>
      );
    case 'wrapped':
      return <WrappedLazy />;
    case 'stats':
      return (
        <Suspense fallback={<RouteLoading />}>
          <StatsView />
        </Suspense>
      );
    case 'monthly-recap':
      return (
        <Suspense fallback={<RouteLoading />}>
          <MonthlyRecapView />
        </Suspense>
      );
  }
}

// Listen Now lives in Views.tsx (exported as ListenNowView)
import { ListenNowView } from './Views';
function ListenNowLazy(): JSX.Element {
  return <ListenNowView />;
}

// Heavy secondary routes are split into their own chunks so the first screen
// stays small; Settings/Wrapped/Stats are only fetched when opened.
const SettingsPage = lazy(() => import('./SettingsPage').then((m) => ({ default: m.SettingsPage })));
const StatsView = lazy(() => import('./StatsView').then((m) => ({ default: m.StatsView })));
const WrappedView = lazy(() => import('./WrappedView').then((m) => ({ default: m.WrappedView })));
const MonthlyRecapView = lazy(() => import('./MonthlyRecapView').then((m) => ({ default: m.MonthlyRecapView })));

function RouteLoading(): JSX.Element {
  return (
    <div className="empty-state" role="status" aria-live="polite">
      <SpinnerIcon size={28} />
      <p>Loading…</p>
    </div>
  );
}

function WrappedLazy(): JSX.Element {
  return (
    <Suspense fallback={<RouteLoading />}>
      <WrappedView />
    </Suspense>
  );
}

const LIB_SECTIONS = [
  { id: 'playlists', label: 'Playlists' },
  { id: 'artists', label: 'Artists' },
  { id: 'albums', label: 'Albums' },
  { id: 'songs', label: 'Songs' },
  { id: 'recent', label: 'Recently Added' },
  { id: 'downloads', label: 'Downloads' }
] as const;

function DownloadsView(): JSX.Element {
  const queue = useLibrary((s) => s.downloadQueue);
  const processQueue = useLibrary((s) => s.processDownloadQueue);

  const pending = queue.filter((q) => q.status === 'pending');
  const downloading = queue.filter((q) => q.status === 'downloading');
  const failed = queue.filter((q) => q.status === 'failed');
  const done = queue.filter((q) => q.status === 'done');

  const statusColor = (s: string) => {
    if (s === 'downloading') return 'var(--accent)';
    if (s === 'pending') return 'var(--label-secondary)';
    if (s === 'failed') return '#ff3b30';
    if (s === 'done') return '#34c759';
    return 'var(--label-secondary)';
  };

  const statusLabel = (s: string) => {
    if (s === 'downloading') return 'Downloading…';
    if (s === 'pending') return 'Pending';
    if (s === 'failed') return 'Failed';
    if (s === 'done') return 'Done';
    return s;
  };

  return (
    <>
      <h2 className="section-header" style={{ paddingTop: 4 }}>
        Downloads
        {queue.length > 0 && <span style={{ fontWeight: 400, fontSize: 13, marginLeft: 6 }}>({queue.length})</span>}
      </h2>

      {queue.length === 0 ? (
        <div style={{ padding: '24px 16px', textAlign: 'center', color: 'var(--label-secondary)', fontSize: 14 }}>
          No downloads yet
        </div>
      ) : (
        <>
          {downloading.length > 0 && (
            <div className="group" style={{ marginTop: 0 }}>
              {downloading.map((q) => (
                <div key={q.id} className="row" style={{ margin: '0 16px', width: 'auto' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.title}</div>
                    <div style={{ fontSize: 12, color: statusColor(q.status) }}>{statusLabel(q.status)}</div>
                  </div>
                  <SpinnerIcon size={16} />
                </div>
              ))}
            </div>
          )}

          {pending.length > 0 && (
            <div className="group" style={{ marginTop: downloading.length > 0 ? 12 : 0 }}>
              <div style={{ padding: '0 16px 6px', fontSize: 12, fontWeight: 600, color: 'var(--label-secondary)', textTransform: 'uppercase' }}>
                Queued ({pending.length})
              </div>
              {pending.map((q) => (
                <div key={q.id} className="row" style={{ margin: '0 16px', width: 'auto' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.title}</div>
                    <div style={{ fontSize: 12, color: 'var(--label-secondary)' }}>{q.artist}</div>
                  </div>
                  <span style={{ fontSize: 12, color: statusColor(q.status) }}>{statusLabel(q.status)}</span>
                </div>
              ))}
            </div>
          )}

          {failed.length > 0 && (
            <div className="group" style={{ marginTop: 12 }}>
              <div style={{ padding: '0 16px 6px', fontSize: 12, fontWeight: 600, color: '#ff3b30', textTransform: 'uppercase' }}>
                Failed ({failed.length})
              </div>
              {failed.map((q) => (
                <div key={q.id} className="row" style={{ margin: '0 16px', width: 'auto' }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.title}</div>
                    <div style={{ fontSize: 12, color: '#ff3b30' }}>{q.error || 'Download failed'}</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {done.length > 0 && (
            <div className="group" style={{ marginTop: 12 }}>
              <div style={{ padding: '0 16px 6px', fontSize: 12, fontWeight: 600, color: '#34c759', textTransform: 'uppercase' }}>
                Completed ({done.length})
              </div>
              {done.map((q) => (
                <div key={q.id} className="row" style={{ margin: '0 16px', width: 'auto', opacity: 0.6 }}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{q.title}</div>
                    <div style={{ fontSize: 12, color: '#34c759' }}>Added to library</div>
                  </div>
                </div>
              ))}
            </div>
          )}

          {pending.length > 0 && (
            <div style={{ padding: '12px 16px' }}>
              <button className="pill-btn primary" style={{ width: '100%' }} onClick={() => void processQueue()}>
                Start Downloads
              </button>
            </div>
          )}
        </>
      )}
    </>
  );
}

function LibraryView({ section }: { section?: 'playlists' | 'artists' | 'albums' | 'songs' | 'recent' | 'downloads' }): JSX.Element {
  const status = useLibrary((s) => s.status);
  const tracks = useLibrary((s) => s.tracks);
  const albums = useLibrary((s) => s.albums);
  const artists = useLibrary((s) => s.artists);
  const navigate = useUI((s) => s.navigate);
  const playTracks = usePlayer((s) => s.playTracks);
  const [pastedPayload, setPastedPayload] = useState<import('../lib/share').SharePayload | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);

  if (status === 'loading') {
    return <div style={{ padding: 40, textAlign: 'center', color: 'var(--label-secondary)' }}>Loading…</div>;
  }
  if (status !== 'ready') {
    return (
      <div>
        <h1 className="large-title">Library</h1>
        <EmptyLibrary />
      </div>
    );
  }

  const active = section ?? 'songs';

  return (
    <div className="fade-page library-page">
      <div className="page-head">
        <h1 className="large-title">Library</h1>
      </div>
      <LibraryStats />
      <div className="library-tabs" role="tablist" aria-label="Library sections">
        {LIB_SECTIONS.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            aria-selected={active === s.id}
            className={`ds-chip ${active === s.id ? 'active' : ''}`}
            onClick={() => navigate({ type: 'library', section: s.id })}
          >
            {s.label}
          </button>
        ))}
      </div>

      {active === 'songs' && (
        <>
          <div className="library-import">
            <ImportBar
              onPasteShare={() => setPasteOpen(true)}
              onReceiveShare={() => {
                const input = document.createElement('input');
                input.type = 'file';
                input.multiple = true;
                input.accept = '.json,.vispr.json,.vpr,.m4a,.mp3,.mp4,.aac,.ogg,.opus,.flac';
                input.onchange = () => {
                  if (input.files && input.files.length > 0) {
                    useUI.getState().setReceiveFiles(Array.from(input.files));
                  }
                };
                input.click();
              }}
            />
          </div>
          <div className="library-actions">
            <button className="ds-btn ds-btn-primary" onClick={() => playTracks(tracks, Math.floor(Math.random() * tracks.length), 'Shuffle All')}>
              <ShuffleIcon size={16} /> Shuffle
            </button>
            {tracks.length > 0 && (
              <button
                className="ds-btn ds-btn-ghost ds-btn-sm"
                onClick={() => void shareTracks(tracks)}
              >
                Share Library
              </button>
            )}
          </div>
          <div className="group">
            {tracks.map((t) => (
              <TrackRow key={t.id} track={t} contextTracks={tracks} contextName="Library" />
            ))}
          </div>
        </>
      )}

      {active === 'albums' && (
        <>
          <h2 className="section-header" style={{ paddingTop: 4 }}>{albums.length} Albums</h2>
          <div className="grid-albums" style={{ paddingTop: 0 }}>
            {albums.map((a) => (
              <AlbumGridCard key={a.key} album={a} />
            ))}
          </div>
        </>
      )}

      {active === 'artists' && (
        <>
          <h2 className="section-header" style={{ paddingTop: 4 }}>{artists.length} Artists</h2>
          <div style={{ paddingTop: 0 }}>
            {artists.map((a) => (
              <ArtistRow key={a.name} artist={a} />
            ))}
          </div>
        </>
      )}

      {active === 'recent' && (
        <>
          <h2 className="section-header" style={{ paddingTop: 4 }}>Recently Added</h2>
          <div className="group" style={{ marginTop: 0 }}>
            {[...tracks]
              .sort((a, b) => b.addedAt - a.addedAt)
              .slice(0, 50)
              .map((t, _, arr) => (
                <TrackRow key={t.id} track={t} contextTracks={arr} contextName="Recently Added" />
              ))}
          </div>
        </>
      )}

      {active === 'downloads' && <DownloadsView />}

      {active === 'playlists' && <PlaylistsManager />}

      {pastedPayload && <ReceiveTextSheet payload={pastedPayload} onClose={() => setPastedPayload(null)} />}

      {pasteOpen && (
        <PasteShareSheet
          onParse={(payload) => { setPasteOpen(false); setPastedPayload(payload); }}
          onClose={() => setPasteOpen(false)}
        />
      )}
    </div>
  );
}

function formatBytes(bytes: number): string {
  if (!isFinite(bytes) || bytes <= 0) return '0 MB';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let v = bytes;
  let u = 0;
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024;
    u++;
  }
  return `${v >= 100 ? Math.round(v) : v.toFixed(1)} ${units[u]}`;
}

function LibraryStats(): JSX.Element {
  const tracks = useLibrary((s) => s.tracks);
  const albums = useLibrary((s) => s.albums);
  const artists = useLibrary((s) => s.artists);
  const playlists = useLibrary((s) => s.playlists);
  const [estimate, setEstimate] = useState<{ usage: number | null; quota: number | null }>({
    usage: null,
    quota: null
  });

  useEffect(() => {
    let alive = true;
    try {
      navigator.storage?.estimate?.().then((est) => {
        if (alive) setEstimate({ usage: est.usage ?? null, quota: est.quota ?? null });
      });
    } catch {
      /* estimate unsupported */
    }
    return () => {
      alive = false;
    };
  }, [tracks.length]);

  const trackBytes = tracks.reduce((n, t) => n + (t.size ?? 0), 0);
  const usedBytes = estimate.usage ?? trackBytes;
  const stats: [string, number][] = [
    ['Songs', tracks.length],
    ['Artists', artists.length],
    ['Albums', albums.length],
    ['Playlists', playlists.length]
  ];

  return (
    <div className="library-stats" role="group" aria-label="Library summary">
      {stats.map(([label, count]) => (
        <div key={label} className="library-stat">
          <strong>{count}</strong>
          <span>{label}</span>
        </div>
      ))}
      <div className="library-storage">
        <strong>{formatBytes(usedBytes)}</strong> stored offline
        {estimate.quota != null && (
          <>
            {' · '}
            {formatBytes(estimate.quota)} available
          </>
        )}
      </div>
    </div>
  );
}

function PlaylistsManager(): JSX.Element {
  const playlists = useLibrary((s) => s.playlists);
  const tracks = useLibrary((s) => s.tracks);
  const playCounts = usePlayer((s) => s.playCounts);
  const topExcluded = useLibrary((s) => s.topExcluded);
  const createPlaylist = useLibrary((s) => s.createPlaylist);
  const navigate = useUI((s) => s.navigate);
  const [name, setName] = useState('');

  const autoCounts: [string, string, number][] = [
    [AUTO_FAVOURITES_ID, 'Favourites', getFavourites(tracks).length],
    [AUTO_MOST_LISTENED_ID, 'Most Listened', getMostListened(tracks, playCounts, topExcluded).length]
  ];

  const smartCounts: [string, string, string, number][] = SMART_PLAYLISTS.map((sp) => [
    sp.id,
    sp.name,
    sp.icon,
    getSmartPlaylistTracks(sp.id, tracks, playCounts, topExcluded).length
  ]);

  return (
    <div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!name.trim()) return;
          createPlaylist(name.trim());
          setName('');
        }}
        style={{ display: 'flex', gap: 10, padding: '4px 16px 18px' }}
      >
        <input
          className="search-input"
          style={{ padding: '9px 12px' }}
          placeholder="New playlist name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button type="submit" className="pill-btn primary" aria-label="Create playlist">
          <PlusCircleIcon size={18} /> Create
        </button>
      </form>

      <div className="group">
        {autoCounts.map(([id, label, count]) => (
          <button key={id} className="row" onClick={() => navigate({ type: 'playlist', id })}>
            <Artwork className="row-artwork" placeholderSize={20} />
            <span className="row-texts">
              <span className="row-title" style={{ display: 'block' }}>
                {label}
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                {count} {count === 1 ? 'song' : 'songs'} · auto
              </span>
            </span>
            <ChevronRightIcon size={16} />
          </button>
        ))}
        {smartCounts.map(([id, label, icon, count]) => (
          <button key={id} className="row" onClick={() => navigate({ type: 'playlist', id })}>
            <span style={{ width: 40, height: 40, display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 20, flexShrink: 0 }}>
              {icon}
            </span>
            <span className="row-texts">
              <span className="row-title" style={{ display: 'block' }}>
                {label}
              </span>
              <span className="row-subtitle" style={{ display: 'block' }}>
                {count} {count === 1 ? 'song' : 'songs'}
              </span>
            </span>
            <ChevronRightIcon size={16} />
          </button>
        ))}
      </div>

      {playlists.length > 0 && (
        <div className="group">
          {playlists.map((p) => (
            <button key={p.id} className="row" onClick={() => navigate({ type: 'playlist', id: p.id })}>
              <PlaylistArtwork trackIds={p.trackIds} size={40} />
              <span className="row-texts">
                <span className="row-title" style={{ display: 'block' }}>
                  {p.name}
                </span>
                <span className="row-subtitle" style={{ display: 'block' }}>
                  {p.trackIds.length} songs
                </span>
              </span>
              <ChevronRightIcon size={16} />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function ArtistRow({ artist }: { artist: Artist }): JSX.Element | null {
  const navigate = useUI((s) => s.navigate);
  return (
    <button
      className="row"
      style={{ margin: '0 16px', width: 'auto', background: 'var(--bg-primary)', borderRadius: 8, marginBottom: 6 }}
      onClick={() => navigate({ type: 'artist', name: artist.name })}
    >
      <Artwork src={artist.artwork} className="row-artwork row-art-circle" placeholderSize={18} alt="" />
      <span className="row-texts">
        <span className="row-title" style={{ display: 'block' }}>
          {artist.name}
        </span>
        <span className="row-subtitle" style={{ display: 'block' }}>
          {artist.albumKeys.length} albums · {artist.trackIds.length} songs
        </span>
      </span>
      <ChevronRightIcon size={16} />
    </button>
  );
}

function AlbumGridCard({ album }: { album: Album }): JSX.Element {
  const navigate = useUI((s) => s.navigate);
  return (
    <button className="album-grid-card" style={{ background: 'none' }} onClick={() => navigate({ type: 'album', key: album.key })}>
      <Artwork src={album.artwork} className="album-grid-art" placeholderSize={30} alt={album.title} />
      <div className="card-title">{album.title}</div>
      <div className="card-subtitle">{album.artist}</div>
    </button>
  );
}

interface BrowseFilterOption {
  value: string;
  label: string;
  count: number;
}

interface BrowseFilterCategory {
  id: string;
  title: string;
  options: BrowseFilterOption[];
  selected: Set<string>;
  onToggle: (value: string) => void;
}

function BrowseFilters({ categories }: { categories: BrowseFilterCategory[] }): JSX.Element | null {
  const [activeId, setActiveId] = useState(categories[0]?.id ?? '');
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const active = categories.find((c) => c.id === activeId) ?? categories[0];
  if (!active) return null;

  const q = query.trim().toLowerCase();
  const visible = q
    ? active.options.filter((o) => o.label.toLowerCase().includes(q))
    : active.options;

  const selectTab = (id: string): void => {
    setActiveId(id);
    setQuery('');
  };

  const onTabKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>): void => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const idx = categories.findIndex((c) => c.id === active.id);
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const next = categories[(idx + delta + categories.length) % categories.length];
    selectTab(next.id);
    document.getElementById(`browse-tab-${next.id}`)?.focus();
  };

  return (
    <section className="browse-filters" aria-label="Browse filters">
      <div className="browse-filter-tabs" role="tablist" aria-label="Filter categories">
        {categories.map((c) => {
          const isActive = c.id === active.id;
          const selectedCount = c.selected.size;
          return (
            <button
              key={c.id}
              id={`browse-tab-${c.id}`}
              type="button"
              role="tab"
              aria-selected={isActive}
              aria-controls={`browse-panel-${c.id}`}
              tabIndex={isActive ? 0 : -1}
              className={`browse-filter-tab${isActive ? ' is-active' : ''}${selectedCount > 0 ? ' has-selection' : ''}`}
              onClick={() => selectTab(c.id)}
              onKeyDown={onTabKeyDown}
            >
              {c.title}
              {selectedCount > 0 && (
                <span className="browse-tab-count" aria-label={`${selectedCount} selected`}>{selectedCount}</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="browse-filter-search">
        <div className="search-wrap-rel">
          <span className="search-icon-abs" aria-hidden="true">
            <MagnifyingGlassIcon size={16} />
          </span>
          <input
            ref={inputRef}
            type="search"
            className="search-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={`Search ${active.title.toLowerCase()}`}
            aria-label={`Search ${active.title}`}
          />
          {query && (
            <button
              type="button"
              className="browse-filter-clear"
              aria-label="Clear search"
              onClick={() => { setQuery(''); inputRef.current?.focus(); }}
            >
              <CloseIcon size={14} />
            </button>
          )}
        </div>
      </div>
      <div
        id={`browse-panel-${active.id}`}
        role="tabpanel"
        aria-labelledby={`browse-tab-${active.id}`}
        className="chips browse-chip-row"
      >
        {visible.length === 0 ? (
          <span className="browse-chip-empty">No matches</span>
        ) : (
          visible.map((o) => (
            <button
              key={o.value}
              type="button"
              className="chip"
              aria-pressed={active.selected.has(o.value)}
              onClick={() => active.onToggle(o.value)}
            >
              {o.label} <span style={{ opacity: 0.6, fontSize: 11 }}>({o.count})</span>
            </button>
          ))
        )}
      </div>
    </section>
  );
}

function BrowseView(): JSX.Element {
  const status = useLibrary((s) => s.status);
  const albums = useLibrary((s) => s.albums);
  const tracks = useLibrary((s) => s.tracks);
  const playTracks = usePlayer((s) => s.playTracks);
  const [filterGenres, setFilterGenres] = useState<Set<string>>(new Set());
  const [filterDecades, setFilterDecades] = useState<Set<string>>(new Set());
  const [filterLanguages, setFilterLanguages] = useState<Set<string>>(new Set());
  const [filterSongTypes, setFilterSongTypes] = useState<Set<string>>(new Set());

  const toggleFilter = (set: React.Dispatch<React.SetStateAction<Set<string>>>, value: string): void => {
    set((prev) => {
      const next = new Set(prev);
      if (next.has(value)) next.delete(value);
      else next.add(value);
      return next;
    });
  };

  const genres = useMemo(() => tracks.reduce<Map<string, number>>((m, t) => {
    const g = (t.genre1 ?? t.genre2 ?? t.genre ?? '').trim();
    if (!g) return m;
    m.set(g, (m.get(g) ?? 0) + 1);
    return m;
  }, new Map()), [tracks]);

  const decades = useMemo(() => tracks.reduce<Map<string, number>>((m, t) => {
    if (!t.year) return m;
    const d = `${Math.floor(t.year / 10) * 10}s`;
    m.set(d, (m.get(d) ?? 0) + 1);
    return m;
  }, new Map()), [tracks]);

  const languages = useMemo(() => tracks.reduce<Map<string, number>>((m, t) => {
    const l = (t.language ?? '').trim();
    if (!l) return m;
    m.set(l, (m.get(l) ?? 0) + 1);
    return m;
  }, new Map()), [tracks]);

  const songTypes = useMemo(() => {
    const map = new Map<string, number>();
    for (const t of tracks) {
      const s = (t.songType ?? '').trim();
      if (!s) continue;
      map.set(s, (map.get(s) ?? 0) + 1);
    }
    return map;
  }, [tracks]);

  const matchesFilters = useCallback((t: Track): boolean => {
    if (filterGenres.size > 0) {
      const g = (t.genre1 ?? t.genre2 ?? t.genre ?? '').toLowerCase();
      if (!filterGenres.has(g)) return false;
    }
    if (filterDecades.size > 0) {
      if (!t.year) return false;
      const d = `${Math.floor(t.year / 10) * 10}s`;
      if (!filterDecades.has(d)) return false;
    }
    if (filterLanguages.size > 0) {
      const l = (t.language ?? '').toLowerCase();
      if (!filterLanguages.has(l)) return false;
    }
    if (filterSongTypes.size > 0) {
      const s = (t.songType ?? '').toLowerCase();
      if (!filterSongTypes.has(s)) return false;
    }
    return true;
  }, [filterGenres, filterDecades, filterLanguages, filterSongTypes]);

  const hasFilters = filterGenres.size > 0 || filterDecades.size > 0 || filterLanguages.size > 0 || filterSongTypes.size > 0;

  const filteredAlbums = useMemo(() => {
    if (!hasFilters) return albums;
    return albums.filter((a) => {
      const aTracks = a.trackIds.map((id) => tracks.find((t) => t.id === id)).filter(Boolean) as Track[];
      return aTracks.some(matchesFilters);
    });
  }, [albums, tracks, hasFilters, matchesFilters]);

  const filteredSongs = useMemo(() => {
    if (!hasFilters) return [];
    return tracks.filter(matchesFilters);
  }, [tracks, hasFilters, matchesFilters]);

  const clearAllFilters = (): void => {
    setFilterGenres(new Set());
    setFilterDecades(new Set());
    setFilterLanguages(new Set());
    setFilterSongTypes(new Set());
  };

  if (status === 'loading') return <div style={{ padding: 40 }}>Loading…</div>;
  if (status !== 'ready') {
    return (
      <div>
        <h1 className="large-title">Browse</h1>
        <EmptyLibrary />
      </div>
    );
  }

  const genreOptions = useMemo<BrowseFilterOption[]>(
    () => [...genres.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([g, count]) => ({ value: g.toLowerCase(), label: formatGenre(g), count })),
    [genres]
  );

  const decadeOptions = useMemo<BrowseFilterOption[]>(
    () => [...decades.entries()]
      .sort((a, b) => b[0].localeCompare(a[0]))
      .map(([d, count]) => ({ value: d, label: d, count })),
    [decades]
  );

  const languageOptions = useMemo<BrowseFilterOption[]>(
    () => [...languages.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([l, count]) => ({
        value: l.toLowerCase(),
        label: l.charAt(0).toUpperCase() + l.slice(1).toLowerCase(),
        count,
      })),
    [languages]
  );

  const songTypeOptions = useMemo<BrowseFilterOption[]>(
    () => [...songTypes.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([s, count]) => ({
        value: s.toLowerCase(),
        label: s.charAt(0).toUpperCase() + s.slice(1),
        count,
      })),
    [songTypes]
  );

  const browseCategories: BrowseFilterCategory[] = [];
  if (genreOptions.length > 0) browseCategories.push({ id: 'genres', title: 'Genres', options: genreOptions, selected: filterGenres, onToggle: (value) => toggleFilter(setFilterGenres, value) });
  if (decadeOptions.length > 0) browseCategories.push({ id: 'decade', title: 'By Decade', options: decadeOptions, selected: filterDecades, onToggle: (value) => toggleFilter(setFilterDecades, value) });
  if (languageOptions.length > 0) browseCategories.push({ id: 'language', title: 'By Language', options: languageOptions, selected: filterLanguages, onToggle: (value) => toggleFilter(setFilterLanguages, value) });
  if (songTypeOptions.length > 0) browseCategories.push({ id: 'type', title: 'By Type', options: songTypeOptions, selected: filterSongTypes, onToggle: (value) => toggleFilter(setFilterSongTypes, value) });

  return (
    <div className="fade-page">
      <h1 className="large-title">Browse</h1>

      {browseCategories.length > 0 && <BrowseFilters categories={browseCategories} />}


      <h2 className="section-header">
        Albums {hasFilters && (
          <button
            onClick={clearAllFilters}
            style={{ background: 'none', border: 'none', color: 'var(--accent)', cursor: 'pointer', fontSize: 14, fontWeight: 400, marginLeft: 6, padding: 0 }}
          >
            Clear filters ✕
          </button>
        )}
      </h2>
      <div className="grid-albums" style={{ paddingTop: 0 }}>
        {filteredAlbums.map((a) => (
          <AlbumGridCard key={a.key} album={a} />
        ))}
        {filteredAlbums.length === 0 && (
          <div style={{ gridColumn: '1 / -1', textAlign: 'center', padding: 24, color: 'var(--label-secondary)', fontSize: 13 }}>
            No albums match these filters
          </div>
        )}
      </div>

      {hasFilters && filteredSongs.length > 0 && (
        <>
          <h2 className="section-header" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            Songs <span style={{ fontSize: 13, fontWeight: 400, color: 'var(--label-secondary)' }}>({filteredSongs.length})</span>
            <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
              <button className="pill-btn primary" style={{ fontSize: 12, padding: '4px 12px' }} onClick={() => playTracks(filteredSongs, 0, 'Browse — Play')}>
                <PlayIcon size={13} /> Play
              </button>
              <button className="pill-btn" style={{ fontSize: 12, padding: '4px 12px' }} onClick={() => playTracks(filteredSongs, Math.floor(Math.random() * filteredSongs.length), 'Browse — Shuffle')}>
                <ShuffleIcon size={13} /> Shuffle
              </button>
            </div>
          </h2>
          <div className="group">
            {filteredSongs.map((t) => (
              <TrackRow key={t.id} track={t} showArtwork={false} contextTracks={filteredSongs} contextName="Browse" />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function SearchView(): JSX.Element {
  const status = useLibrary((s) => s.status);
  const tracks = useLibrary((s) => s.tracks);
  const artists = useLibrary((s) => s.artists);
  const navigate = useUI((s) => s.navigate);
  const [query, setQuery] = useState('');
  const [ytResults, setYtResults] = useState<ProviderResult[]>([]);
  const [ytLoading, setYtLoading] = useState(false);
  const [importingId, setImportingId] = useState<string | null>(null);
  const [pendingYtItem, setPendingYtItem] = useState<ProviderResult | null>(null);
  const [postImportIds, setPostImportIds] = useState<string[] | null>(null);
  const [filterGenre, setFilterGenre] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [sortBy, setSortBy] = useState<'relevance' | 'title' | 'artist' | 'date'>('relevance');
  const ytdlpServer = useSettings((s) => s.ytdlpServer);
  const ytdlpToken = useSettings((s) => s.ytdlpToken);
  const provider = useSettings((s) => s.provider);
  const importYouTube = useLibrary((s) => s.importYouTube);
  const importProviderTrack = useLibrary((s) => s.importProviderTrack);
  const queueYouTubeImport = useLibrary((s) => s.queueYouTubeImport);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const genres = useMemo(() => {
    const set = new Set<string>();
    for (const t of tracks) {
      const g = (t.genre1 ?? t.genre2 ?? '').trim();
      if (g) set.add(g);
    }
    return [...set].sort();
  }, [tracks]);

  const years = useMemo(() => {
    const set = new Set<string>();
    for (const t of tracks) {
      if (t.year) {
        const decade = `${Math.floor(t.year / 10) * 10}s`;
        set.add(decade);
      }
    }
    return [...set].sort().reverse();
  }, [tracks]);

  const artistResults = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return [];
    return artists.filter((a) => a.name.toLowerCase().includes(q)).slice(0, 10);
  }, [query, artists]);

  const results = useMemo(() => {
    const q = query.trim().toLowerCase();
    let filtered = tracks.filter(
      (t) =>
        t.title.toLowerCase().includes(q) ||
        t.artist.toLowerCase().includes(q) ||
        (t.artist2 ?? '').toLowerCase().includes(q) ||
        t.album.toLowerCase().includes(q) ||
        (t.genre1 ?? t.genre2 ?? '').toLowerCase().includes(q)
    );

    // Genre filter
    if (filterGenre) {
      const g = filterGenre.toLowerCase();
      filtered = filtered.filter((t) => (t.genre1 ?? t.genre2 ?? '').toLowerCase().includes(g));
    }

    // Year filter
    if (filterYear) {
      const decadeStart = parseInt(filterYear);
      filtered = filtered.filter((t) => t.year && t.year >= decadeStart && t.year < decadeStart + 10);
    }

    // Sort
    if (sortBy === 'title') filtered.sort((a, b) => a.title.localeCompare(b.title));
    else if (sortBy === 'artist') filtered.sort((a, b) => a.artist.localeCompare(b.artist));
    else if (sortBy === 'date') filtered.sort((a, b) => (b.addedAt ?? 0) - (a.addedAt ?? 0));

    return filtered;
  }, [query, tracks, filterGenre, filterYear, sortBy]);

  // Debounced source search (yt-dlp / Audius / JioSaavn)
  const localResultsRef = useRef(results.length);
  localResultsRef.current = results.length;
  const artistResultsRef = useRef(artistResults.length);
  artistResultsRef.current = artistResults.length;
  const searchFlagsRef = useRef({ hasFilters: false });
  searchFlagsRef.current = { hasFilters: Boolean(filterGenre || filterYear || sortBy !== 'relevance') };
  const searchTelemetry = (q: string, sourceResults: number, sourceSuccess: boolean): void => {
    trackEvent('search_performed', {
      query: q.slice(0, 120),
      query_length: q.length,
      provider,
      local_results: localResultsRef.current,
      artist_results: artistResultsRef.current,
      source_results: sourceResults,
      source_success: sourceSuccess,
      has_filters: searchFlagsRef.current.hasFilters,
    });
  };
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current);
    const q = query.trim();
    if (!q || q.length < 2) {
      setYtResults([]);
      if (q) {
        // One-character queries only search the local library; still count them.
        const handle = setTimeout(() => searchTelemetry(q, 0, true), 900);
        return () => clearTimeout(handle);
      }
      return;
    }
    let active = true;
    debounceRef.current = setTimeout(async () => {
      setYtLoading(true);
      try {
        const res = await searchProvider(provider, q, 8, ytdlpServer, ytdlpToken);
        if (!active) return;
        setYtResults(res);
        searchTelemetry(q, res.length, true);
      } catch {
        if (!active) return;
        setYtResults([]);
        searchTelemetry(q, 0, false);
      } finally {
        if (active) setYtLoading(false);
      }
    }, 600);
    return () => { active = false; if (debounceRef.current) clearTimeout(debounceRef.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, provider, ytdlpServer, ytdlpToken]);

  // Auto-process download queue when server comes online
  const processQueue = useLibrary((s) => s.processDownloadQueue);
  const downloadQueue = useLibrary((s) => s.downloadQueue);
  const queueProcessing = useLibrary((s) => s.queueProcessing);
  const queueCheckRef = useRef<ReturnType<typeof setInterval> | null>(null);

  useEffect(() => {
    // Check server every 10s and process queue if server is up
    queueCheckRef.current = setInterval(async () => {
      if (queueProcessing) return;
      const pending = downloadQueue.filter((q) => q.status === 'pending' || q.status === 'failed');
      if (pending.length === 0) return;
      const up = ytdlpServer ? await isServerReachable(ytdlpServer) : false;
      if (up) {
        useUI.getState().showToast('Server is up — starting downloads');
        processQueue();
      }
    }, 10_000);
    return () => { if (queueCheckRef.current) clearInterval(queueCheckRef.current); };
  }, [ytdlpServer, downloadQueue, queueProcessing, processQueue]);

  const handleImportYt = async (item: ProviderResult): Promise<void> => {
    trackEvent('search_result_selected', {
      provider: item.provider,
      result_id: item.id,
      title: item.title,
      artist: item.artist,
      duration_seconds: item.duration ? Math.round(item.duration) : undefined,
    });
    setPendingYtItem(item);
  };

  const handleConfirmYtImport = async (overrides: Record<string, ImportOverrides>): Promise<void> => {
    if (!pendingYtItem) return;
    const item = pendingYtItem;
    setPendingYtItem(null);
    setImportingId(item.id);
    try {
      if (item.provider !== 'ytdlp') {
        const res = await importProviderTrack(item, undefined, overrides);
        useUI.getState().showToast(`Imported from ${providerLabel(item.provider)}`);
        if (res.trackIds.length > 0) setPostImportIds(res.trackIds);
        return;
      }
      const videoUrl = item.url || `https://www.youtube.com/watch?v=${item.id}`;
      const serverUp = ytdlpServer ? await isServerReachable(ytdlpServer) : false;
      if (serverUp) {
        const res = await importYouTube(videoUrl, undefined, overrides);
        if (res.trackIds.length > 0) setPostImportIds(res.trackIds);
      } else {
        const ov = overrides[item.id];
        await queueYouTubeImport({
          id: item.id,
          url: videoUrl,
          title: ov?.title || item.title || '',
          artist: ov?.artist || item.artist || '',
          artists: ov?.artists,
          album: ov?.album,
          genre1: ov?.genre1,
          genre2: ov?.genre2,
          year: ov?.year ? parseInt(ov.year) || undefined : undefined,
          mood: ov?.mood,
          language: ov?.language,
          tags: ov?.tags,
          songType: ov?.songType,
          thumbnail: item.thumbnail || '',
          duration: item.duration || 0,
        });
      }
    } catch (err) {
      useUI.getState().showToast(err instanceof Error ? err.message : 'Import failed');
    } finally {
      setImportingId(null);
    }
  };

  const formatDuration = (secs: number): string => {
    if (!secs) return '';
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  if (status === 'loading') return <div style={{ padding: 40 }}>Loading…</div>;
  if (status !== 'ready') {
    return (
      <div>
        <h1 className="large-title">Search</h1>
        <EmptyLibrary />
      </div>
    );
  }

  return (
    <div className="fade-page">
      <h1 className="large-title">Search</h1>
      <div className="search-box-wrap search-wrap-rel">
        <svg className="search-icon-abs" width="17" height="17" viewBox="0 0 24 24" fill="none">
          <circle cx="10.5" cy="10.5" r="6.5" stroke="currentColor" strokeWidth="2" />
          <path d="m15.5 15.5 5 5" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </svg>
        <input
          className="search-input"
          placeholder="Artists, Songs, Albums…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          autoCorrect="off"
          autoCapitalize="off"
        />
      </div>

      {/* Compact filters — single row, horizontally scrollable */}
      <div style={{ display: 'flex', gap: 6, padding: '6px 16px', overflowX: 'auto', flexShrink: 0 }}>
        {genres.slice(0, 8).map((g) => (
          <button
            key={g}
            className="chip"
            style={{ flexShrink: 0, fontSize: 11, padding: '3px 8px', ...(filterGenre === g ? { background: 'var(--accent)', color: '#fff' } : {}) }}
            onClick={() => setFilterGenre(filterGenre === g ? '' : g)}
          >
            {g}
          </button>
        ))}
        {years.slice(0, 4).map((y) => (
          <button
            key={y}
            className="chip"
            style={{ flexShrink: 0, fontSize: 11, padding: '3px 8px', ...(filterYear === y ? { background: 'var(--accent)', color: '#fff' } : {}) }}
            onClick={() => setFilterYear(filterYear === y ? '' : y)}
          >
            {y}
          </button>
        ))}
        <select
          style={{
            flexShrink: 0,
            fontSize: 11,
            padding: '3px 6px',
            borderRadius: 12,
            border: '1px solid var(--separator)',
            background: 'var(--bg-secondary)',
            color: 'var(--label)',
            appearance: 'none' as const
          }}
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as typeof sortBy)}
        >
          <option value="relevance">Relevance</option>
          <option value="title">Title</option>
          <option value="artist">Artist</option>
          <option value="date">Date Added</option>
        </select>
        {(filterGenre || filterYear || sortBy !== 'relevance') && (
          <button
            className="chip"
            style={{ flexShrink: 0, fontSize: 11, padding: '3px 8px', color: 'var(--accent)' }}
            onClick={() => { setFilterGenre(''); setFilterYear(''); setSortBy('relevance'); }}
          >
            Clear
          </button>
        )}
      </div>

      {!query.trim() ? (
        <div>
          <h2 className="section-header">Your Top Plays</h2>
          <TopPlaysInline />
        </div>
      ) : (
        <>
          {artistResults.length > 0 && (
            <>
              <h2 className="section-header">Artists</h2>
              <div className="hscroll">
                {artistResults.map((a) => (
                  <button
                    key={a.name}
                    style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6, background: 'none', border: 'none', cursor: 'pointer', minWidth: 100, padding: '8px 4px' }}
                    onClick={() => navigate({ type: 'artist', name: a.name })}
                  >
                    <Artwork src={a.artwork} className="row-artwork row-art-circle" style={{ width: 80, height: 80 }} placeholderSize={32} alt="" />
                    <span style={{ fontSize: 12, fontWeight: 600, textAlign: 'center', lineHeight: 1.2, maxWidth: 100, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{a.name}</span>
                    <span style={{ fontSize: 11, color: 'var(--label-secondary)' }}>{a.trackIds.length} songs</span>
                  </button>
                ))}
              </div>
            </>
          )}

          {results.length > 0 && (
            <>
              <h2 className="section-header">Your Library</h2>
              <div className="group">
                {results.slice(0, 60).map((t) => (
                  <TrackRow key={t.id} track={t} contextTracks={results.slice(0, 60)} contextName="Search" />
                ))}
              </div>
            </>
          )}

          <h2 className="section-header" style={{ marginTop: 16 }}>
            {providerLabel(provider)}{ytLoading ? ' — Searching…' : ytResults.length > 0 ? ` — ${ytResults.length} results` : ''}
          </h2>
          {ytLoading && ytResults.length === 0 ? (
            <p style={{ textAlign: 'center', color: 'var(--label-secondary)', padding: 20 }}>Searching {providerLabel(provider)}…</p>
          ) : ytResults.length === 0 && !ytLoading ? (
            <p style={{ textAlign: 'center', color: 'var(--label-secondary)', padding: 20 }}>
              {results.length === 0 ? `No results for "${query}"` : `No ${providerLabel(provider)} results found`}
            </p>
          ) : (
            <div className="group">
              {ytResults.filter(r => r && r.id).map((r) => (
                <button
                  key={String(r.id)}
                  className="row"
                  style={{ textAlign: 'left' }}
                  onClick={() => void handleImportYt(r)}
                  disabled={importingId === r.id}
                >
                  <div style={{ position: 'relative', width: 48, height: 48, borderRadius: 6, overflow: 'hidden', flexShrink: 0, background: 'var(--fill-secondary)' }}>
                    {r.thumbnail ? (
                      <img
                        src={r.thumbnail}
                        alt=""
                        style={{ width: 48, height: 48, objectFit: 'cover' }}
                        onError={(e) => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                    ) : (
                      <div style={{ width: 48, height: 48, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--label-tertiary)' }}>
                        <PlayIcon size={20} />
                      </div>
                    )}
                    {(r.duration ?? 0) > 0 && (
                      <span style={{
                        position: 'absolute', bottom: 2, right: 2,
                        background: 'rgba(0,0,0,0.75)', color: '#fff',
                        fontSize: 10, padding: '1px 4px', borderRadius: 3,
                      }}>
                        {formatDuration(r.duration ?? 0)}
                      </span>
                    )}
                  </div>
                  <span className="row-texts" style={{ minWidth: 0 }}>
                    <span className="row-title" style={{ display: 'block' }}>{r.title}</span>
                    <span className="row-subtitle" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {r.artist || providerLabel(provider)}
                    </span>
                  </span>
                  <span style={{ flexShrink: 0, marginLeft: 8 }}>
                    {importingId === r.id ? (
                      <span style={{ fontSize: 12, color: 'var(--accent)' }}>Adding…</span>
                    ) : (
                      <span className="icon-btn" style={{ color: 'var(--accent)' }}>
                        <PlusCircleIcon size={22} />
                      </span>
                    )}
                  </span>
                </button>
              ))}
            </div>
          )}
        </>
      )}

      {pendingYtItem && (
        <ImportConfirmSheet
          items={[{
            id: pendingYtItem.id,
            title: pendingYtItem.title,
            webpage_url: pendingYtItem.url,
            uploader: pendingYtItem.artist,
            duration: pendingYtItem.duration,
            thumbnail: pendingYtItem.thumbnail,
            album: pendingYtItem.album,
            year: pendingYtItem.year,
            language: pendingYtItem.language,
            artists: pendingYtItem.artists,
            genre: pendingYtItem.genre,
            mood: pendingYtItem.mood,
            tags: pendingYtItem.tags,
            description: pendingYtItem.description,
          }]}
          onConfirm={(overrides) => void handleConfirmYtImport(overrides)}
          onCancel={() => setPendingYtItem(null)}
        />
      )}

      {postImportIds && (
        <PostImportSheet trackIds={postImportIds} onClose={() => setPostImportIds(null)} />
      )}
    </div>
  );
}

function TopPlaysInline(): JSX.Element | null {
  const playCounts = usePlayer((s) => s.playCounts);
  const byId = useLibrary((s) => s.byId);
  const top = [...Object.entries(playCounts)].sort((a, b) => b[1] - a[1]).slice(0, 10);
  if (top.length === 0) return null;
  return (
    <div className="group">
      {top.map(([id]) => {
        const t = byId[id];
        if (!t) return null;
        return <TrackRow key={id} track={t} />;
      })}
    </div>
  );
}

function DetailHeader({
  kicker,
  title,
  subtitle,
  artwork,
  children,
  topRight
}: {
  kicker: string;
  title: string;
  subtitle?: string;
  artwork?: string;
  children?: React.ReactNode;
  topRight?: React.ReactNode;
}): JSX.Element {
  return (
    <>
      <div className="detail-hero">
        <Artwork src={artwork} className="detail-hero-art" placeholderSize={36} alt={title} />
        <div className="detail-hero-texts">
          <div className="detail-kicker">{kicker}</div>
          <h1 className="detail-title">{title}</h1>
          {subtitle && <div className="detail-sub">{subtitle}</div>}
        </div>
        {topRight}
      </div>
      {children && <div className="detail-actions">{children}</div>}
    </>
  );
}

const ROW_H = 56;

function DragRow({ track, index, totalCount, showIndex, onMove, trailing, contextTracks, contextName }: {
  track: Track;
  index: number;
  totalCount: number;
  showIndex?: boolean;
  onMove: (from: number, to: number) => void;
  trailing?: React.ReactNode;
  contextTracks?: Track[];
  contextName?: string;
}): JSX.Element {
  const dragRef = useRef<{ startY: number } | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  return (
    <div
      className="rowwrap"
      style={dragging ? { transform: `translateY(${dragOffset}px)`, background: 'var(--bg-elevated)', borderRadius: 8, zIndex: 2, position: 'relative' as const } : undefined}
    >
      <span
        onPointerDown={(e) => {
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          dragRef.current = { startY: e.clientY };
          setDragging(true);
        }}
        onPointerMove={(e) => {
          if (!dragRef.current) return;
          setDragOffset(e.clientY - dragRef.current.startY);
        }}
        onPointerUp={(e) => {
          (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
          if (dragRef.current) {
            const delta = Math.round((e.clientY - dragRef.current.startY) / ROW_H);
            if (delta !== 0) {
              const to = Math.max(0, Math.min(totalCount - 1, index + delta));
              if (to !== index) onMove(index, to);
            }
          }
          dragRef.current = null;
          setDragging(false);
          setDragOffset(0);
        }}
        style={{
          touchAction: 'none',
          cursor: 'grab',
          fontSize: 18,
          color: 'var(--label-tertiary)',
          padding: '4px 0 4px 4px',
          userSelect: 'none',
          display: 'flex',
          alignItems: 'center'
        }}
      >
        ≡
      </span>
      <TrackRow track={track} showIndex={showIndex ? index + 1 : undefined} showArtwork={!showIndex} contextTracks={contextTracks} contextName={contextName} />
      {trailing}
    </div>
  );
}

function AlbumDetailView({ albumKey }: { albumKey: string }): JSX.Element | null {
  const album = useLibrary((s) => s.albums.find((a) => a.key === albumKey));
  const byId = useLibrary((s) => s.byId);
  const renameAlbum = useLibrary((s) => s.renameAlbum);
  const reorderAlbum = useLibrary((s) => s.reorderAlbum);
  const playTracks = usePlayer((s) => s.playTracks);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const shuffle = usePlayer((s) => s.shuffle);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);

  if (!album) return null;
  const albumTracks = album.trackIds.map((id) => byId[id]).filter(Boolean);

  // sort tracks based on selected option
  const sortTracks = (option: string) => {
    let sorted = [...albumTracks];
    switch (option) {
      case 'az':
        sorted.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case 'za':
        sorted.sort((a, b) => b.title.localeCompare(a.title));
        break;
      case 'date':
        sorted.sort((a, b) => b.addedAt - a.addedAt);
        break;
      default:
        break;
    }
    setTracks(sorted);
    setSortMenuOpen(false);
  };

  // Initialize tracks if empty
  if (tracks.length === 0 && albumTracks.length > 0) {
    setTracks(albumTracks);
  }

  if (editing) {
    return (
      <div className="fade-page">
        <DetailHeader kicker="Album" title="Rename Album" subtitle={`${album.artist}${album.year ? ` · ${album.year}` : ''}`} artwork={album.artwork}>
          <></>
        </DetailHeader>
        <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            className="search-input"
            style={{ paddingLeft: 12, fontSize: 15 }}
            placeholder="Album name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && editName.trim()) {
                renameAlbum(album.title, editName.trim());
                setEditing(false);
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
            autoFocus
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="pill-btn primary"
              style={{ flex: 1 }}
              disabled={!editName.trim()}
              onClick={() => {
                if (editName.trim()) {
                  renameAlbum(album.title, editName.trim());
                  setEditing(false);
                }
              }}
            >
              Save
            </button>
            <button className="pill-btn" style={{ flex: 1 }} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fade-page">
      <DetailHeader
        kicker="Album"
        title={album.title}
        subtitle={`${album.artist}${album.year ? ` · ${album.year}` : ''}`}
        artwork={album.artwork}
        topRight={
          <button
            className="icon-btn"
            style={{ position: 'absolute', top: 16, right: 16, zIndex: 1 }}
            onClick={() => {
              setEditName(album.title);
              setEditing(true);
            }}
          >
            Edit
          </button>
        }
      >
        <button className="pill-btn primary" onClick={() => playTracks(tracks, 0, album.title)}>
          <PlayIcon size={15} /> Play
        </button>
        <button className={`pill-btn ${shuffle ? 'primary' : ''}`} onClick={() => {
          if (!shuffle) {
            playTracks(tracks, Math.floor(Math.random() * tracks.length), album.title);
            if (!usePlayer.getState().shuffle) toggleShuffle();
          }
        }}>
          <ShuffleIcon size={15} /> Shuffle
        </button>
        <button className="pill-btn" onClick={() => void shareAlbum(album.title, tracks)}>
          <ShareIcon size={15} /> Share
        </button>
        <div style={{ position: 'relative', marginLeft: 'auto' }}>
          <button className="pill-btn" style={{ fontSize: 12 }} onClick={() => setSortMenuOpen(!sortMenuOpen)}>
            Sort
          </button>
          {sortMenuOpen && (
            <div className="sort-menu" style={{
              position: 'absolute',
              top: '100%',
              right: 0,
              background: 'var(--surface)',
              borderRadius: 12,
              padding: '6px 0',
              boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
              zIndex: 10,
              minWidth: 140,
            }}>
              <button className="sort-menu-item" onClick={() => sortTracks('az')}>A → Z</button>
              <button className="sort-menu-item" onClick={() => sortTracks('za')}>Z → A</button>
              <button className="sort-menu-item" onClick={() => sortTracks('date')}>Date Added</button>
            </div>
          )}
        </div>
      </DetailHeader>
      <div className="group">
        {tracks.map((t, i) => (
          <DragRow
            key={t.id}
            track={t}
            index={i}
            totalCount={tracks.length}
            showIndex
            contextTracks={tracks}
            contextName={album.title}
            onMove={(from, to) => {
              const newTracks = [...tracks];
              const [moved] = newTracks.splice(from, 1);
              newTracks.splice(to, 0, moved);
              setTracks(newTracks);
              reorderAlbum(album.title, from, to);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function ArtistDetailView({ name }: { name: string }): JSX.Element | null {
  const artist = useLibrary((s) => s.artists.find((a) => a.name === name));
  const byId = useLibrary((s) => s.byId);
  const playTracks = usePlayer((s) => s.playTracks);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const shuffle = usePlayer((s) => s.shuffle);
  const [sortMenuOpen, setSortMenuOpen] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);

  if (!artist) return null;
  const artistTracks = artist.trackIds.map((id) => byId[id]).filter(Boolean);

  const sortTracks = (option: string) => {
    let sorted = [...tracks];
    switch (option) {
      case 'az':
        sorted.sort((a, b) => a.title.localeCompare(b.title));
        break;
      case 'za':
        sorted.sort((a, b) => b.title.localeCompare(a.title));
        break;
      case 'date':
        sorted.sort((a, b) => b.addedAt - a.addedAt);
        break;
      default:
        break;
    }
    setTracks(sorted);
    setSortMenuOpen(false);
  };

  if (tracks.length === 0 && artistTracks.length > 0) {
    setTracks(artistTracks);
  }

  return (
    <div className="fade-page">
      <DetailHeader kicker="Artist" title={artist.name} subtitle={`${artist.trackIds.length} songs`} artwork={artist.artwork}>
        <button className="pill-btn primary" onClick={() => playTracks(tracks, 0, artist.name)}>
          <PlayIcon size={15} /> Play
        </button>
        <button className={`pill-btn ${shuffle ? 'primary' : ''}`} onClick={() => {
          if (!shuffle) {
            playTracks(tracks, Math.floor(Math.random() * tracks.length), artist.name);
            if (!usePlayer.getState().shuffle) toggleShuffle();
          }
        }}>
          <ShuffleIcon size={15} /> Shuffle
        </button>
        <button className="pill-btn" onClick={() => void shareArtist(artist.name, tracks)}>
          <ShareIcon size={15} /> Share
        </button>
        <div style={{ position: 'relative', marginLeft: 'auto' }}>
          <button className="pill-btn" style={{ fontSize: 12 }} onClick={() => setSortMenuOpen(!sortMenuOpen)}>
            Sort
          </button>
          {sortMenuOpen && (
            <div className="sort-menu" style={{
              position: 'absolute',
              top: '100%',
              right: 0,
              background: 'var(--surface)',
              borderRadius: 12,
              padding: '6px 0',
              boxShadow: '0 4px 20px rgba(0,0,0,0.15)',
              zIndex: 10,
              minWidth: 140,
            }}>
              <button className="sort-menu-item" onClick={() => sortTracks('az')}>A → Z</button>
              <button className="sort-menu-item" onClick={() => sortTracks('za')}>Z → A</button>
              <button className="sort-menu-item" onClick={() => sortTracks('date')}>Date Added</button>
            </div>
          )}
        </div>
      </DetailHeader>
      <div className="group">
        {tracks.map((t, i) => (
          <DragRow
            key={t.id}
            track={t}
            index={i}
            totalCount={tracks.length}
            showIndex
            contextTracks={tracks}
            contextName={artist.name}
            onMove={(from, to) => {
              const newTracks = [...tracks];
              const [moved] = newTracks.splice(from, 1);
              newTracks.splice(to, 0, moved);
              setTracks(newTracks);
            }}
          />
        ))}
      </div>
    </div>
  );
}

function PlaylistDetailView({ playlistId }: { playlistId: string }): JSX.Element | null {
  const realPlaylist = useLibrary((s) => s.playlists.find((p) => p.id === playlistId));
  const tracks = useLibrary((s) => s.tracks);
  const byId = useLibrary((s) => s.byId);
  const topExcluded = useLibrary((s) => s.topExcluded);
  const playCounts = usePlayer((s) => s.playCounts);
  const deletePlaylist = useLibrary((s) => s.deletePlaylist);
  const renamePlaylist = useLibrary((s) => s.renamePlaylist);
  const removeFromPlaylist = useLibrary((s) => s.removeFromPlaylist);
  const reorderPlaylist = useLibrary((s) => s.reorderPlaylist);
  const sortPlaylistByDate = useLibrary((s) => s.sortPlaylistByDate);
  const toggleFavourite = useLibrary((s) => s.toggleFavourite);
  const removeFromMostListened = useLibrary((s) => s.removeFromMostListened);
  const goBack = useUI((s) => s.goBack);
  const playTracks = usePlayer((s) => s.playTracks);
  const [editing, setEditing] = useState(false);
  const [editName, setEditName] = useState('');

  if (isAutoPlaylist(playlistId) || isSmartPlaylist(playlistId)) {
    const isFav = playlistId === AUTO_FAVOURITES_ID;
    const smartMeta = !isAutoPlaylist(playlistId) ? SMART_PLAYLISTS.find((sp) => sp.id === playlistId) : null;
    const list = getSmartPlaylistTracks(playlistId, tracks, playCounts, topExcluded);
    const title = isFav ? 'Favourites' : playlistId === AUTO_MOST_LISTENED_ID ? 'Most Listened' : smartMeta?.name ?? 'Playlist';
    return (
      <div className="fade-page">
        <DetailHeader
          kicker={smartMeta ? 'Smart Playlist' : 'Playlist'}
          title={smartMeta ? `${smartMeta.icon} ${title}` : title}
          subtitle={`${list.length} songs${isAutoPlaylist(playlistId) ? ' · auto' : ''}`}
          artwork={list[0]?.artwork}
        >
          <button
            className="pill-btn primary"
            disabled={list.length === 0}
            style={list.length === 0 ? { opacity: 0.5 } : undefined}
            onClick={() => playTracks(list, 0, title)}
          >
            <PlayIcon size={15} /> Play
          </button>
          <button className="pill-btn" disabled={list.length === 0} style={list.length === 0 ? { opacity: 0.5 } : undefined} onClick={() => void sharePlaylist(title, list)}>
            <ShareIcon size={15} /> Share
          </button>
        </DetailHeader>

        {list.length === 0 ? (
          <p style={{ textAlign: 'center', color: 'var(--label-secondary)', padding: 30 }}>
            {isFav
              ? 'Nothing here yet. Use the ⋯ menu on any song and choose "Add to Favourites".'
              : smartMeta?.id === 'smart-never-played'
                ? 'All songs have been played at least once.'
                : 'No songs match this playlist yet.'}
          </p>
        ) : (
          <div className="group">
            {list.map((t) => (
              <div key={t.id} className="rowwrap">
                <TrackRow track={t} contextTracks={list} contextName={title} />
                {isAutoPlaylist(playlistId) && (
                  <button
                    className="icon-btn"
                    style={{ paddingRight: 14, color: 'var(--label-secondary)' }}
                    onClick={() => (isFav ? void toggleFavourite(t.id) : void removeFromMostListened(t.id))}
                    aria-label="Remove from list"
                  >
                    A-
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  );
  }

  if (!realPlaylist) return null;
  const playlist = realPlaylist;
  const plTracks = playlist.trackIds.map((id) => byId[id]).filter(Boolean);

  if (editing) {
    return (
      <div className="fade-page">
        <DetailHeader kicker="Playlist" title="Rename Playlist" subtitle={`${plTracks.length} songs`} artwork={plTracks[0]?.artwork}>
          <></>
        </DetailHeader>
        <div style={{ padding: '0 16px 16px', display: 'flex', flexDirection: 'column', gap: 10 }}>
          <input
            className="search-input"
            style={{ paddingLeft: 12, fontSize: 15 }}
            placeholder="Playlist name"
            value={editName}
            onChange={(e) => setEditName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && editName.trim()) {
                renamePlaylist(playlist.id, editName.trim());
                setEditing(false);
              } else if (e.key === 'Escape') {
                setEditing(false);
              }
            }}
            autoFocus
          />
          <div style={{ display: 'flex', gap: 8 }}>
            <button
              className="pill-btn primary"
              style={{ flex: 1 }}
              disabled={!editName.trim()}
              onClick={() => {
                if (editName.trim()) {
                  renamePlaylist(playlist.id, editName.trim());
                  setEditing(false);
                }
              }}
            >
              Save
            </button>
            <button className="pill-btn" style={{ flex: 1 }} onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="fade-page">
      <DetailHeader kicker="Playlist" title={playlist.name} subtitle={`${plTracks.length} songs`} artwork={plTracks[0]?.artwork}>
        <button className="pill-btn primary" disabled={plTracks.length === 0} style={plTracks.length === 0 ? { opacity: 0.5 } : undefined} onClick={() => playTracks(plTracks, 0, playlist.name)}>
          <PlayIcon size={15} /> Play
        </button>
        <button className="pill-btn" disabled={plTracks.length === 0} style={plTracks.length === 0 ? { opacity: 0.5 } : undefined} onClick={() => void sharePlaylist(playlist.name, plTracks)}>
          <ShareIcon size={15} /> Share
        </button>
        <button
          className="pill-btn"
          onClick={() => {
            setEditName(playlist.name);
            setEditing(true);
          }}
        >
          Edit
        </button>
        <button
          className="pill-btn"
          onClick={() => {
            deletePlaylist(playlist.id);
            goBack();
          }}
        >
          Delete Playlist
        </button>
      </DetailHeader>

      {plTracks.length === 0 ? (
        <p style={{ textAlign: 'center', color: 'var(--label-secondary)', padding: 30 }}>
          Empty playlist. Add songs using the ⋯ button on any track.
        </p>
      ) : (
        <>
          <div style={{ display: 'flex', gap: 8, padding: '0 16px 12px' }}>
            <button className="pill-btn" style={{ fontSize: 12 }} onClick={() => sortPlaylistByDate(playlist.id)}>
              Sort by Date
            </button>
          </div>
          <div className="group">
            {plTracks.map((t, i) => (
              <DragRow
                key={t.id}
                track={t}
                index={i}
                totalCount={plTracks.length}
                contextTracks={plTracks}
                contextName={playlist.name}
                onMove={(from, to) => reorderPlaylist(playlist.id, from, to)}
                trailing={
                  <button
                    className="icon-btn"
                    style={{ paddingRight: 14, color: 'var(--label-secondary)' }}
                    onClick={() => removeFromPlaylist(playlist.id, t.id)}
                    aria-label="Remove from playlist"
                  >
                    A-
                  </button>
                }
              />
            ))}
          </div>
        </>
      )}
    </div>
  );
}


/* ── Mix Detail View ────────────────────────────────────────────────── */

function MixDetailView({ mix }: { mix: { id: string; title: string; subtitle: string; icon: React.ReactNode; gradient: string; tracks: Track[] } }): JSX.Element | null {
  const playTracks = usePlayer((s) => s.playTracks);

  if (!mix || mix.tracks.length === 0) {
    return <div style={{ padding: 40, textAlign: 'center', color: 'var(--label-secondary)' }}>Mix not found</div>;
  }

  return (
    <div className="fade-page">
      <DetailHeader
        kicker="Mix"
        title={mix.title}
        subtitle={mix.subtitle}
        artwork={mix.tracks[0]?.artwork}
      >
        <button
          className="pill-btn primary"
          disabled={mix.tracks.length === 0}
          style={mix.tracks.length === 0 ? { opacity: 0.5 } : undefined}
          onClick={() => playTracks(mix.tracks, 0, mix.title)}
        >
          <PlayIcon size={15} /> Play
        </button>
        <button
          className="pill-btn"
          onClick={() => {
            const shuffled = [...mix.tracks].sort(() => Math.random() - 0.5);
            playTracks(shuffled, 0, mix.title + ' — Shuffle');
          }}
        >
          <ShuffleIcon size={15} /> Shuffle
        </button>
        <button className="pill-btn" onClick={() => void shareMix(mix.title, mix.tracks)}>
          <ShareIcon size={15} /> Share
        </button>
      </DetailHeader>
      <div className="group">
        {mix.tracks.map((t) => (
          <TrackRow key={t.id} track={t} contextTracks={mix.tracks} contextName={mix.title} />
        ))}
      </div>
    </div>
  );
}

/* ── For You — NLP recommendations ──────────────────────────────────── */

function ForYouPage(): JSX.Element {
  const status = useLibrary((s) => s.status);
  const tracks = useLibrary((s) => s.tracks);
  const playCounts = usePlayer((s) => s.playCounts);
  const recentlyPlayed = usePlayer((s) => s.recentlyPlayed);
  const playlists = useLibrary((s) => s.playlists);
  const favouriteIds = useMemo(() => new Set(tracks.filter((t) => !!t.favouritedAt).map((t) => t.id)), [tracks]);
  const playTracks = usePlayer((s) => s.playTracks);

  const [recs, setRecs] = useState<Recommendation[]>([]);
  const [phase, setPhase] = useState<'idle' | 'refining' | 'refined' | 'unavailable'>('idle');
  const [embeddingProgress, setEmbeddingProgress] = useState<{ done: number; total: number } | null>(null);
  const [showSweep, setShowSweep] = useState(false);
  const requestRef = useRef(0);

  const refresh = useCallback(() => {
    const newSeed = Date.now();
    const recentTracks = recentlyPlayed.map((e) => e.track);
    // Immediate local heuristic picks; the semantic pass runs in the background
    // and never blocks playback or the first render.
    const heuristic = getRecommendations(tracks, playCounts, recentTracks, playlists, favouriteIds, 10, newSeed);
    setRecs([...heuristic].sort(() => Math.random() - 0.5));
    setShowSweep(true);
    window.setTimeout(() => setShowSweep(false), 1500);

    if (heuristic.length === 0) {
      setPhase('idle');
      return;
    }
    const req = ++requestRef.current;
    setPhase('refining');
    setEmbeddingProgress(null);
    void getSmartRecommendations(
      tracks,
      playCounts,
      recentTracks,
      playlists,
      favouriteIds,
      10,
      newSeed,
      (done, total) => {
        if (requestRef.current === req) setEmbeddingProgress({ done, total });
      },
    )
      .then((results) => {
        if (requestRef.current !== req) return;
        if (results.length > 0) {
          setRecs([...results].sort(() => Math.random() - 0.5));
          setPhase('refined');
        } else {
          setPhase('unavailable');
        }
      })
      .catch(() => {
        if (requestRef.current === req) setPhase('unavailable');
      })
      .finally(() => {
        if (requestRef.current === req) setEmbeddingProgress(null);
      });
  }, [tracks, playCounts, recentlyPlayed, playlists, favouriteIds]);

  useEffect(() => {
    if (status === 'ready' && tracks.length > 0 && recs.length === 0) {
      refresh();
    }
  }, [status, tracks.length, recs.length, refresh]);

  if (status === 'loading') {
    return <div style={{ padding: 40, textAlign: 'center', color: 'var(--label-secondary)' }}>Loading.</div>;
  }

  if (status !== 'ready' || tracks.length === 0) {
    return (
      <div>
        <h1 className="large-title">For You</h1>
        <EmptyLibrary />
      </div>
    );
  }

  const isRefining = phase === 'refining';
  const statusLine = isRefining
    ? embeddingProgress
      ? `Picks ready · refining with the on-device model (${embeddingProgress.done}/${embeddingProgress.total})`
      : 'Picks ready · loading the on-device model in the background…'
    : phase === 'refined'
      ? 'Refined with the on-device model from your listening history.'
      : phase === 'unavailable'
        ? 'Heuristic picks from your listening history · on-device refinement unavailable.'
        : 'Picked from your library based on what you listen to most.';

  return (
    <div className="fade-page for-you-page" style={{ position: 'relative' }}>
      {showSweep && <div className="magic-sweep" aria-hidden="true" />}
      <div className="for-you-header">
        <h1 className="large-title" style={{ margin: 0 }}>For You</h1>
        <button
          type="button"
          className="ds-btn ds-btn-sm ds-btn-glass"
          onClick={refresh}
          disabled={isRefining}
          aria-label="Refresh recommendations"
        >
          <SparklesIcon size={14} /> {isRefining ? 'Refining…' : 'Refresh'}
        </button>
      </div>

      <p className="for-you-status" role="status" aria-live="polite">
        {statusLine}
      </p>

      {recs.length === 0 ? (
        <p style={{ textAlign: 'center', color: 'var(--label-secondary)', padding: 30 }}>
          Play some songs first — recommendations improve as you listen.
        </p>
      ) : (
        <>
          <div className="detail-actions for-you-actions">
            <button
              type="button"
              className="ds-btn ds-btn-primary"
              onClick={() => playTracks(recs.map((r) => r.track), 0, 'For You')}
            >
              <PlayIcon size={15} /> Play All
            </button>
            <button
              type="button"
              className="ds-btn ds-btn-glass"
              onClick={() => {
                const shuffled = [...recs].sort(() => Math.random() - 0.5);
                playTracks(shuffled.map((r) => r.track), 0, 'For You - Shuffle');
              }}
            >
              <ShuffleIcon size={15} /> Shuffle
            </button>
          </div>

          <div className="group for-you-list">
            {recs.map((rec, i) => (
              <ForYouCard key={rec.track.id} rec={rec} index={i + 1} onPlay={() => playTracks(recs.map((r) => r.track), i, 'For You')} />
            ))}
          </div>
        </>
      )}
    </div>
  );
}

function ForYouCard({ rec, index, onPlay }: { rec: Recommendation; index: number; onPlay: () => void }): JSX.Element {
  const profile = getTrackProfile(rec.track);
  const setActionSheet = useUI((s) => s.setActionSheet);
  const currentId = usePlayer((s) => s.queue[s.index]?.id);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const current = currentId === rec.track.id;

  const genreLabel = (g: string): string => {
    if (!g || g === 'unknown') return '';
    return g.charAt(0).toUpperCase() + g.slice(1);
  };

  const genre = profile.genre1 !== 'unknown' ? profile.genre1 : profile.genre2;
  const genreName = genreLabel(genre);
  // The genre badge already names the genre, so don't repeat it in the desktop reason line.
  const genreReason = genre !== 'unknown'
    ? rec.reasons.find((r) => new RegExp(`\\b${genre}\\b`, 'i').test(r))
    : undefined;
  const desktopReasons = rec.reasons.filter((r) => r !== genreReason).slice(0, 2);
  const mobileReasons = rec.reasons.slice(0, 2);

  return (
    <div
      role="button"
      tabIndex={0}
      className={`row for-you-row${current ? ' is-current' : ''}`}
      onClick={onPlay}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          onPlay();
        }
      }}
      aria-label={`Play ${rec.track.title} by ${formatArtist(rec.track)}`}
    >
      <span className="for-you-index" aria-hidden="true">{index}</span>
      <Artwork src={rec.track.artwork} className="row-artwork" placeholderSize={22} alt="" />
      <span className="row-texts" style={{ minWidth: 0 }}>
        <span className="row-title" style={{ display: 'block' }}>
          {isPlaying && current ? '▶ ' : ''}{rec.track.title}
        </span>
        <span className="row-subtitle" style={{ display: 'block', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {formatArtist(rec.track)}
        </span>
        {desktopReasons.length > 0 && (
          <span className="for-you-reason for-you-reason-desktop">
            {desktopReasons.join(' · ')}
          </span>
        )}
        {mobileReasons.length > 0 && (
          <span className="for-you-reason for-you-reason-mobile">
            {mobileReasons.join(' · ')}
          </span>
        )}
      </span>
      <span className="for-you-tags">
        {genre !== 'unknown' && (
          <span className="for-you-tag for-you-tag-accent">
            {genreName}
          </span>
        )}
      </span>
      <button
        type="button"
        aria-label={`More options for ${rec.track.title}`}
        className="icon-btn row-btn-dots"
        onClick={(e) => {
          e.stopPropagation();
          setActionSheet(rec.track.id);
        }}
      >
        <EllipsisIcon size={18} />
      </button>
    </div>
  );
}
