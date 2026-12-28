import type { JSX } from 'react';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useLibrary } from '../store/library';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { Artwork } from './Artwork';
import { ImportBar } from './ImportBar';
import { PostImportSheet } from './PostImportSheet';
import { ReceiveTextSheet } from './ReceiveTextSheet';
import { PasteShareSheet } from './PasteShareSheet';
import { FolderIcon, SpinnerIcon, ChevronRightIcon, ChevronDownIcon } from './Icons';
import { HomeHero } from './HomeHero';
import type { Album, Track } from '../types';
import { formatArtist } from '../types';
import { getSmartRecommendations, getRecommendations, type Recommendation } from '../lib/recommender';
import { getTrackProfile, type GenreTag } from '../lib/classifier';
import { DEMO_TRACK_COUNT, seedDemoLibrary } from '../lib/demoLibrary';

function useResponsiveCardWidth(): number {
  const [w, setW] = useState(() => Math.min(180, Math.max(140, (window.innerWidth - 48) / 2 - 8)));
  useEffect(() => {
    const onResize = () => setW(Math.min(180, Math.max(140, (window.innerWidth - 48) / 2 - 8)));
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);
  return w;
}
import {
  HeartFillIcon,
  RadioIcon,
  MusicMixIcon,
  WaveformIcon,
  MoodIcon,
  StarIcon,
  SparklesIcon,
  PlayIcon,
} from './Icons';

export function ListenNowView(): JSX.Element {
  const status = useLibrary((s) => s.status);
  const scanning = useLibrary((s) => s.scanning);
  const scanProgress = useLibrary((s) => s.scanProgress);
  const [showExplore, setShowExplore] = useState(false);

  if (status === 'loading') {
    return (
      <div className="empty-state">
        <SpinnerIcon size={32} />
        <p>Loading your library…</p>
      </div>
    );
  }

  if (status === 'empty' || status === 'needs-permission') {
    return (
      <>
        <h1 className="large-title">Listen Now</h1>
        <EmptyLibrary />
      </>
    );
  }

  return (
    <div className="fade-page home-v2">
      <HomeHero />
      <WrappedBanner />
      <EnhancedRecentlyPlayedSection />

      <div className="home-explore-toggle-wrap">
        <button
          type="button"
          className="ds-btn ds-btn-glass home-explore-toggle"
          aria-expanded={showExplore}
          aria-controls="home-explore-sections"
          onClick={() => setShowExplore((v) => !v)}
        >
          <SparklesIcon size={16} />
          {showExplore ? 'Hide mixes & discovery' : 'Explore mixes, picks & genres'}
          <ChevronDownIcon size={16} />
        </button>
      </div>

      <div id="home-explore-sections" className="home-secondary" hidden={!showExplore}>
        {showExplore && (
          <>
            <MadeForYouSection />
            <TopPicksSection />
            <StationsSection />
            <MoodGenreChips />
            <EnhancedJumpBackInSection />
            <EnhancedRecentlyAddedSection />
          </>
        )}
      </div>

      {scanning && scanProgress && (
        <p className="scan-progress" style={{ padding: '0 16px 16px' }}>
          Importing music — {scanProgress.found > 0 ? `${scanProgress.scanned}/${scanProgress.found}` : 'scanning folder'}
        </p>
      )}
    </div>
  );
}

function WrappedBanner(): JSX.Element {
  const navigate = useUI((s) => s.navigate);
  const playCounts = usePlayer((s) => s.playCounts);
  const monthlyPlays = usePlayer((s) => s.monthlyPlays);
  const hasData = Object.values(playCounts).some((c) => c > 0);
  const hasMonthly = Object.keys(monthlyPlays).length > 0;
  if (!hasData) return <div />;
  return (
    <div style={{ padding: '4px 16px 12px', display: 'flex', flexDirection: 'column', gap: 8 }}>
      <button
        onClick={() => navigate({ type: 'wrapped' })}
        style={{
          width: '100%',
          padding: '16px 20px',
          borderRadius: 16,
          background: 'linear-gradient(135deg, #0f0c29 0%, #302b63 50%, #24243e 100%)',
          border: 'none',
          cursor: 'pointer',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          color: '#fff',
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        <div style={{
          position: 'absolute',
          width: 120,
          height: 120,
          borderRadius: '50%',
          background: '#a78bfa',
          opacity: 0.15,
          filter: 'blur(40px)',
          top: -30,
          right: -20,
        }} />
        <div style={{ textAlign: 'left', position: 'relative', zIndex: 1 }}>
          <div style={{ fontSize: 11, fontWeight: 600, color: 'rgba(255,255,255,0.5)', letterSpacing: 2 }}>
            YOUR MUSIC YEAR
          </div>
          <div style={{ fontSize: 20, fontWeight: 800, marginTop: 2 }}>
            Wrapped {new Date().getFullYear()} ✨
          </div>
          <div style={{ fontSize: 12, color: 'rgba(255,255,255,0.5)', marginTop: 2 }}>
            See your top artists, songs & more
          </div>
        </div>
        <ChevronRightIcon size={20} />
      </button>
      {hasMonthly && (
        <button
          onClick={() => navigate({ type: 'monthly-recap' })}
          style={{
            width: '100%',
            padding: '12px 20px',
            borderRadius: 14,
            background: 'linear-gradient(135deg, #1a1a2e 0%, #16213e 50%, #0f3460 100%)',
            border: 'none',
            cursor: 'pointer',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            color: '#fff',
            position: 'relative',
            overflow: 'hidden',
          }}
        >
          <div style={{
            position: 'absolute',
            width: 80,
            height: 80,
            borderRadius: '50%',
            background: '#34c759',
            opacity: 0.12,
            filter: 'blur(30px)',
            top: -20,
            right: 10,
          }} />
          <div style={{ textAlign: 'left', position: 'relative', zIndex: 1 }}>
            <div style={{ fontSize: 15, fontWeight: 700 }}>
              Monthly Recap 📅
            </div>
            <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.5)', marginTop: 1 }}>
              Your month in music — play it on the go
            </div>
          </div>
          <ChevronRightIcon size={18} />
        </button>
      )}
    </div>
  );
}

export function EmptyLibrary(): JSX.Element {
  const status = useLibrary((s) => s.status);
  const scanning = useLibrary((s) => s.scanning);
  const scanProgress = useLibrary((s) => s.scanProgress);
  const connectFolder = useLibrary((s) => s.connectFolder);
  const addFiles = useLibrary((s) => s.addFiles);
  const [postImportIds, setPostImportIds] = useState<string[] | null>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pastedPayload, setPastedPayload] = useState<import('../lib/share').SharePayload | null>(null);
  const [demoLoading, setDemoLoading] = useState(false);

  const loadDemoLibrary = async (): Promise<void> => {
    if (demoLoading) return;
    setDemoLoading(true);
    try {
      const result = await seedDemoLibrary();
      useUI.getState().showToast(result.added > 0 ? 'Demo library loaded' : 'Demo library is already in your library');
    } catch {
      useUI.getState().showToast('Could not load the demo library');
    } finally {
      setDemoLoading(false);
    }
  };

  const pickFilesAndTag = (): void => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.accept = 'audio/*,.mp3,.m4a,.flac,.wav,.ogg,.opus';
    input.onchange = () => {
      if (input.files) {
        void addFiles(Array.from(input.files)).then((ids) => {
          if (ids.length > 0) setPostImportIds(ids);
        });
      }
    };
    input.click();
  };

  if (scanning) {
    return (
      <div className="empty-state">
        <SpinnerIcon size={36} />
        <h2>Importing your music…</h2>
        <p>Keep this page open while your library is scanned.</p>
        {scanProgress && scanProgress.found > 0 && (
          <p style={{ marginTop: 10, fontSize: 14, color: 'var(--label)' }}>
            {scanProgress.scanned}/{scanProgress.found}
            {scanProgress.label ? ` — ${scanProgress.label}` : ''}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="empty-state empty-state-v2">
      <span
        className="art-placeholder empty-state-art"
        aria-hidden="true"
      >
        <FolderIcon size={36} />
      </span>
      <h2>Your music library is empty</h2>
      <p>
        Connect your Music folder once and it stays linked across sessions. You can also pick songs or add a link
        below.
      </p>
      {status === 'needs-permission' ? (
        <button className="ds-btn ds-btn-primary ds-btn-lg empty-primary-cta" onClick={() => void useLibrary.getState().reconnectFolder()}>
          Reconnect Folder
        </button>
      ) : (
        <button className="ds-btn ds-btn-primary ds-btn-lg empty-primary-cta" onClick={() => void connectFolder()}>
          Connect Music Folder
        </button>
      )}
      <div className="empty-secondary-actions">
        <button
          className="ds-btn ds-btn-primary"
          onClick={() => void loadDemoLibrary()}
          disabled={demoLoading}
          aria-label={`Load demo library of ${DEMO_TRACK_COUNT} real songs`}
        >
          {demoLoading ? <SpinnerIcon size={16} /> : <SparklesIcon size={16} />}
          {demoLoading ? 'Loading demo songs…' : 'Load Demo Library'}
        </button>
        <button className="ds-btn ds-btn-glass" onClick={pickFilesAndTag}>
          Choose Files Instead
        </button>
        <button className="ds-btn ds-btn-glass" onClick={() => setPasteOpen(true)}>
          Paste Share
        </button>
        <button
          className="ds-btn ds-btn-ghost ds-btn-sm"
          onClick={() => {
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
        >
          Receive Share
        </button>
      </div>
      <p className="empty-demo-note">
        New here? Load the demo library — {DEMO_TRACK_COUNT} real songs across genres and languages.
        They play via the official YouTube player and need an internet connection. No account, no download, no keys.
      </p>
      <div className="empty-import-block">
        <p className="empty-import-label">Or add from a link</p>
        <ImportBar compact />
      </div>
      {postImportIds && (
        <PostImportSheet trackIds={postImportIds} onClose={() => setPostImportIds(null)} />
      )}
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



export function AlbumCard({ album, size = 150 }: { album: Album; size?: number }): JSX.Element | null {
  const navigate = useUI((s) => s.navigate);
  return (
    <button className="card" style={{ width: size, background: 'none' }} onClick={() => navigate({ type: 'album', key: album.key })}>
      <Artwork src={album.artwork} className="card-artwork" placeholderSize={30} alt={album.title} style={{ width: size, height: size } as React.CSSProperties} />
      <div className="card-title">{album.title}</div>
      <div className="card-subtitle">{album.artist}</div>
    </button>
  );
}

export function SectionRow({ title, onSeeAll }: { title: string; onSeeAll: () => void }): JSX.Element {
  return (
    <button
      className="section-header"
      style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: 'calc(100% - 32px)', margin: '18px 16px 0' }}
      onClick={onSeeAll}
    >
      {title}
      <ChevronRightIcon size={18} />
    </button>
  );
}

/* ============================================================
   Listen Now — Apple Music inspired components
   ============================================================ */

// Smart Mix Card for Made For You section
interface MixCardProps {
  title: string;
  subtitle: string;
  icon: React.ReactNode;
  gradient: string;
  tracks: Track[];
}

function MixCard({ title, subtitle, icon, gradient, tracks }: MixCardProps): JSX.Element | null {
  const cardWidth = useResponsiveCardWidth();
  const navigate = useUI((s) => s.navigate);

  if (tracks.length === 0) return null;

  const primaryTrack = tracks[0];

  const handleOpen = () => {
    navigate({ type: 'mix-detail', id: tracks[0].id, title, subtitle, icon, gradient, tracks });
  };

  return (
    <button
      className="mix-card"
      onClick={handleOpen}
      style={{
        position: 'relative',
        borderRadius: 16,
        overflow: 'hidden',
        background: gradient,
        padding: 16,
        display: 'flex',
        flexDirection: 'column',
        gap: 12,
        minHeight: 160,
        width: cardWidth,
        flexShrink: 0,
      }}
    >
      <div style={{ position: 'absolute', inset: 0, zIndex: 0, opacity: 0.15 }}>
        {primaryTrack?.artwork && (
          <Artwork
            src={primaryTrack.artwork}
            style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(16px)' }}
            placeholderSize={80}
            alt=""
          />
        )}
      </div>
      <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
        <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', letterSpacing: 0.5 }}>
              Made For You
            </span>
          </div>
          <div style={{ color: 'rgba(255,255,255,0.6)', fontSize: 24 }}>
            {icon}
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          <h4 style={{ fontSize: 16, fontWeight: 700, color: '#fff', margin: 0 }}>{title}</h4>
          <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', margin: 0 }}>{subtitle}</p>
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
          <span
            className="pill-btn primary"
            style={{ padding: '8px 12px', fontSize: 12, display: 'flex', alignItems: 'center', gap: 5, justifyContent: 'center', minWidth: 0, whiteSpace: 'nowrap', cursor: 'pointer' }}
          >
            <PlayIcon size={13} /> Play
          </span>
        </div>
      </div>
      <div style={{ position: 'absolute', bottom: 12, right: 12, zIndex: 1, opacity: 0.3 }}>
        {primaryTrack?.artwork && (
          <Artwork src={primaryTrack.artwork} className="row-artwork" placeholderSize={18} alt="" style={{ width: 48, height: 48, borderRadius: 8 }} />
        )}
      </div>
    </button>
  );
}

// Made For You Section
export function MadeForYouSection(): JSX.Element | null {
  const tracks = useLibrary((s) => s.tracks);
  const playCounts = usePlayer((s) => s.playCounts);
  const recentlyPlayed = usePlayer((s) => s.recentlyPlayed);
  const playlists = useLibrary((s) => s.playlists);
  const favouriteIds = useMemo(() => new Set(tracks.filter((t) => !!t.favouritedAt).map((t) => t.id)), [tracks]);

  const [recs, setRecs] = useState<Recommendation[]>([]);
  const requestRef = useRef(0);

  const refresh = useCallback(() => {
    const recentTracks = recentlyPlayed.map((e) => e.track);
    // Immediate heuristic picks; semantic refinement never blocks the cards.
    const heuristic = getRecommendations(tracks, playCounts, recentTracks, playlists, favouriteIds, 10, Date.now());
    setRecs(heuristic);
    const req = ++requestRef.current;
    void getSmartRecommendations(tracks, playCounts, recentTracks, playlists, favouriteIds, 10, Date.now())
      .then((results) => {
        if (requestRef.current !== req || results.length === 0) return;
        setRecs(results);
      })
      .catch(() => {
        /* heuristic picks already visible */
      });
  }, [tracks, playCounts, recentlyPlayed, playlists, favouriteIds]);

  useEffect(() => {
    if (tracks.length > 0 && recs.length === 0) {
      refresh();
    }
  }, [tracks.length, recs.length, refresh]);

  if (tracks.length === 0) return null;

  const smartMixes = [
    { title: 'Favorites Mix', subtitle: 'Your top songs, updated weekly', icon: <HeartFillIcon size={28} />, gradient: 'linear-gradient(135deg, #fa233b, #fb5c74)', tracks: recs.map(r => r.track).slice(0, 25) },
    { title: 'Chill Mix', subtitle: 'Relax and unwind', icon: <MoodIcon size={28} />, gradient: 'linear-gradient(135deg, #30d158, #63e284)', tracks: tracks.filter(t => (t.genre1 ?? '').toLowerCase().includes('chill') || (t.genre2 ?? '').toLowerCase().includes('chill') || (t.genre1 ?? '').toLowerCase().includes('ambient')).slice(0, 25) },
    { title: 'New Music Mix', subtitle: 'Fresh tracks from your library', icon: <SparklesIcon size={28} />, gradient: 'linear-gradient(135deg, #0a84ff, #409cff)', tracks: [...tracks].sort((a, b) => b.addedAt - a.addedAt).slice(0, 25) },
    { title: 'Discovery Mix', subtitle: 'Songs you might like', icon: <StarIcon size={28} />, gradient: 'linear-gradient(135deg, #ff9f0a, #ffb84d)', tracks: recs.filter(r => (playCounts[r.track.id] ?? 0) < 3).map(r => r.track).slice(0, 25) },
  ];

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <h2 className="section-header">Made For You</h2>
      <div className="hscroll" style={{ gap: 14 }}>
        {smartMixes.map((mix, _i) => (
          <MixCard
            key={mix.title}
            title={mix.title}
            subtitle={mix.subtitle}
            icon={mix.icon}
            gradient={mix.gradient}
            tracks={mix.tracks}
          />
        ))}
      </div>
    </div>
  );
}

// Enhanced Recently Played Card
interface EnhancedRecentCardProps {
  track: Track;
  playedAt: number;
}

function EnhancedRecentCard({ track, playedAt }: EnhancedRecentCardProps): JSX.Element | null {
  const playTracks = usePlayer((s) => s.playTracks);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const fullTrack = useLibrary((s) => s.byId[track?.id ?? '']);
  const cardWidth = useResponsiveCardWidth();

  if (!track) return null;

  const displayTrack = fullTrack ?? track;

  const timeAgo = formatTimeAgo(playedAt);

  return (
    <button
      className="enhanced-recent-card"
      onClick={() => {
        playTracks([displayTrack], 0);
        openNowPlaying();
      }}
      style={{ width: cardWidth, background: 'none', flexShrink: 0 }}
    >
      <Artwork src={displayTrack.artwork} className="enhanced-card-artwork" placeholderSize={30} alt="" style={{ width: cardWidth, height: cardWidth } as React.CSSProperties} />
      <div className="card-title" style={{ marginTop: 10 }}>{track.title}</div>
      <div className="card-subtitle">{formatArtist(track)}</div>
      <div className="card-timestamp">{timeAgo}</div>
    </button>
  );
}

function formatTimeAgo(timestamp: number): string {
  const diff = Date.now() - timestamp;
  const minutes = Math.floor(diff / 60000);
  const hours = Math.floor(diff / 3600000);
  const days = Math.floor(diff / 86400000);

  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  if (days < 7) return `${days}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

// Enhanced Recently Played Section
export function EnhancedRecentlyPlayedSection(): JSX.Element | null {
  const recentlyPlayed = usePlayer((s) => s.recentlyPlayed);

  if (recentlyPlayed.length === 0) return null;

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <SectionRow
        title="Recently Played"
        onSeeAll={() => useUI.getState().navigate({ type: 'library', section: 'recent' })}
      />
      <div className="hscroll" style={{ gap: 14 }}>
        {recentlyPlayed.slice(0, 20).map(({ track, playedAt }, _i) => (
          <EnhancedRecentCard key={track.id} track={track} playedAt={playedAt} />
        ))}
      </div>
    </div>
  );
}

// Top Picks Section
export function TopPicksSection(): JSX.Element | null {
  const tracks = useLibrary((s) => s.tracks);
  const playCounts = usePlayer((s) => s.playCounts);
  const playTracks = usePlayer((s) => s.playTracks);
  const cardWidth = useResponsiveCardWidth();

  if (tracks.length === 0) return null;

  // Get top artists from play counts
  const artistCounts = new Map<string, number>();
  tracks.forEach((t) => {
    const count = playCounts[t.id] ?? 0;
    if (count > 0) {
      artistCounts.set(t.artist, (artistCounts.get(t.artist) ?? 0) + count);
    }
  });

  const topArtists = [...artistCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([artist]) => artist);

  if (topArtists.length === 0) return null;

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <h2 className="section-header">Top Picks for You</h2>
      <p style={{ padding: '0 16px 12px', fontSize: 13, color: 'var(--label-secondary)' }}>
        Based on what you've been listening to
      </p>
      <div className="hscroll" style={{ gap: 14 }}>
        {topArtists.map((artist, _i) => {
          const artistTracks = tracks.filter((t) => t.artist === artist).slice(0, 5);
          if (artistTracks.length === 0) return null;
return (
    <button
      key={artist}
      className="top-pick-card"
      style={{ width: cardWidth, background: 'none', flexShrink: 0 }}
      onClick={() => playTracks(artistTracks, 0, artist)}
    >
      <Artwork src={artistTracks[0]?.artwork} className="top-pick-artwork" placeholderSize={30} alt="" style={{ width: cardWidth, height: cardWidth } as React.CSSProperties} />
      <div className="card-title" style={{ marginTop: 10 }}>{artist}</div>
      <div className="card-subtitle">Artist · {artistTracks.length} songs</div>
      <div className="top-pick-badge">
        <StarIcon size={14} /> Top Pick
      </div>
    </button>
  );
        })}
      </div>
    </div>
  );
}

// Stations Section
export function StationsSection(): JSX.Element | null {
  const tracks = useLibrary((s) => s.tracks);
  const playCounts = usePlayer((s) => s.playCounts);
  const playTracks = usePlayer((s) => s.playTracks);

  // Memoize Your Station — reshuffle only when the library actually changes
  const yourStationTracks = useMemo(() => {
    if (tracks.length === 0) return [];
    // Prefer played tracks first (they're likely favourites), then fill randomly
    const played = tracks.filter((t) => (playCounts[t.id] ?? 0) > 0);
    const unplayed = tracks.filter((t) => (playCounts[t.id] ?? 0) === 0);
    const shuffledPlayed = [...played].sort(() => Math.random() - 0.5);
    const shuffledUnplayed = [...unplayed].sort(() => Math.random() - 0.5);
    return [...shuffledPlayed, ...shuffledUnplayed].slice(0, 50);
  }, [tracks, playCounts]);

  const genreStations: { name: string; icon: JSX.Element; gradient: string; genres: GenreTag[] }[] = [
    { name: 'Bollywood Radio', icon: <MusicMixIcon size={28} />, gradient: 'linear-gradient(135deg, #fa233b, #fb5c74)', genres: ['bollywood', 'hindi', 'punjabi', 'tamil', 'telugu', 'malayalam', 'kannada', 'marathi', 'bengali'] },
    { name: 'Rock Radio', icon: <WaveformIcon size={28} />, gradient: 'linear-gradient(135deg, #0a84ff, #409cff)', genres: ['rock', 'metal', 'punk', 'alternative', 'indie'] },
    { name: 'Chill Radio', icon: <MoodIcon size={28} />, gradient: 'linear-gradient(135deg, #30d158, #63e284)', genres: ['lo-fi', 'ambient', 'acoustic', 'folk', 'classical', 'jazz'] },
    { name: 'Party Radio', icon: <SparklesIcon size={28} />, gradient: 'linear-gradient(135deg, #ff9f0a, #ffb84d)', genres: ['edm', 'electronic', 'pop', 'reggaeton'] },
  ];

  const getGenreTracks = (genres: GenreTag[]): Track[] => {
    return tracks.filter((t) => {
      const profile = getTrackProfile(t);
      return genres.includes(profile.genre1) || genres.includes(profile.genre2);
    }).slice(0, 50);
  };

  // Station-specific fallback: if no genre match, use mood matching instead of a shared random list
  const getStationTracks = async (station: { genres: GenreTag[]; name: string }): Promise<Track[]> => {
    const matched = getGenreTracks(station.genres);
    if (matched.length > 0) return matched;
    // Fall back to mood matching based on station vibe
    const { getMoodTracks } = await import('../lib/moodMatcher');
    const moodKey = station.name.includes('Chill') ? 'chill'
      : station.name.includes('Party') ? 'party'
        : station.name.includes('Rock') ? 'workout'
          : 'commute'; // Bollywood → commute-ish
    const moodMatched = getMoodTracks(tracks, moodKey, 50);
    return moodMatched.length > 0 ? moodMatched : yourStationTracks;
  };

  const cardWidth = useResponsiveCardWidth();

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <h2 className="section-header">Stations for You</h2>
      <div className="hscroll" style={{ gap: 14 }}>
        <button
          className="station-card"
          style={{ width: cardWidth, background: 'linear-gradient(135deg, #fa233b, #fb5c74)', borderRadius: 16, padding: 16, minHeight: 160, overflow: 'hidden', position: 'relative', flexShrink: 0 }}
          onClick={() => playTracks(yourStationTracks, 0, 'Your Station')}
        >
          <div style={{ position: 'absolute', inset: 0, zIndex: 0, opacity: 0.15, background: 'linear-gradient(135deg, #fa233b, #fb5c74)' }} />
          <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', height: '100%' }}>
            <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Your Station</span>
              <span style={{ color: 'rgba(255,255,255,0.6)' }}><RadioIcon size={28} /></span>
            </div>
            <h4 style={{ fontSize: 16, fontWeight: 700, color: '#fff', margin: '8px 0 0' }}>Your Station</h4>
            <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', margin: '4px 0 0' }}>Endless mix of your favorites</p>
            <div style={{ flex: 1 }} />
            <span className="pill-btn primary" style={{ alignSelf: 'flex-start', padding: '8px 16px', fontSize: 13, cursor: 'pointer' }} onClick={(e) => { e.stopPropagation(); playTracks(yourStationTracks, 0, 'Your Station'); }}>
              <PlayIcon size={14} /> Play
            </span>
          </div>
        </button>
        {genreStations.map((station) => (
          <button
            key={station.name}
            className="station-card"
            style={{ width: cardWidth, background: station.gradient, borderRadius: 16, padding: 16, minHeight: 160, overflow: 'hidden', position: 'relative', flexShrink: 0 }}
            onClick={() => {
              void getStationTracks(station).then((list) => playTracks(list, 0, station.name));
            }}
          >
            <div style={{ position: 'absolute', inset: 0, zIndex: 0, opacity: 0.15, background: station.gradient }} />
            <div style={{ position: 'relative', zIndex: 1, display: 'flex', flexDirection: 'column', height: '100%' }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between' }}>
                <span style={{ fontSize: 11, color: 'rgba(255,255,255,0.7)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Station</span>
                {station.icon}
              </div>
              <h4 style={{ fontSize: 16, fontWeight: 700, color: '#fff', margin: '8px 0 0' }}>{station.name}</h4>
              <p style={{ fontSize: 12, color: 'rgba(255,255,255,0.7)', margin: '4px 0 0' }}>Non-stop music</p>
              <div style={{ flex: 1 }} />
              <span className="pill-btn primary" style={{ alignSelf: 'flex-start', padding: '8px 16px', fontSize: 13, cursor: 'pointer' }} onClick={(e) => {
                e.stopPropagation();
                void getStationTracks(station).then((list) => playTracks(list, 0, station.name));
              }}>
                <PlayIcon size={14} /> Play
              </span>
            </div>
          </button>
        ))}
      </div>
    </div>
  );
}

// Mood / Genre Chips
export function MoodGenreChips(): JSX.Element | null {
  const tracks = useLibrary((s) => s.tracks);
  const navigate = useUI((s) => s.navigate);
  const [moodCounts, setMoodCounts] = useState<Record<string, number>>({});

  // Compute mood matches once per tracks change
  useEffect(() => {
    if (tracks.length === 0) { setMoodCounts({}); return; }
    let cancelled = false;
    void (async () => {
      const { getMoodTracks } = await import('../lib/moodMatcher');
      if (cancelled) return;
      const counts: Record<string, number> = {};
      for (const key of ['chill', 'focus', 'workout', 'party', 'commute', 'sleep', 'sad']) {
        counts[key] = getMoodTracks(tracks, key, 50).length;
      }
      if (!cancelled) setMoodCounts(counts);
    })();
    return () => { cancelled = true; };
  }, [tracks]);

  if (tracks.length === 0) return null;

  const moods = [
    { key: 'chill', name: 'Chill', icon: <MoodIcon size={16} />, gradient: 'linear-gradient(135deg, #30d158, #63e284)' },
    { key: 'focus', name: 'Focus', icon: <StarIcon size={16} />, gradient: 'linear-gradient(135deg, #0a84ff, #409cff)' },
    { key: 'workout', name: 'Workout', icon: <WaveformIcon size={16} />, gradient: 'linear-gradient(135deg, #ff9f0a, #ffb84d)' },
    { key: 'party', name: 'Party', icon: <SparklesIcon size={16} />, gradient: 'linear-gradient(135deg, #fa233b, #fb5c74)' },
    { key: 'sad', name: 'Sad', icon: <MoodIcon size={16} />, gradient: 'linear-gradient(135deg, #64748b, #94a3b8)' },
    { key: 'commute', name: 'Commute', icon: <RadioIcon size={16} />, gradient: 'linear-gradient(135deg, #bf5af2, #d18cf5)' },
    { key: 'sleep', name: 'Sleep', icon: <MoodIcon size={16} />, gradient: 'linear-gradient(135deg, #5856d6, #7a77e8)' },
  ];

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <h2 className="section-header">By Mood</h2>
      <div className="hscroll" style={{ gap: 10 }}>
        {moods.map((mood) => {
          const count = moodCounts[mood.key] ?? 0;
          return (
            <button
              key={mood.key}
              className="mood-chip"
              style={{
                padding: '14px 22px',
                background: mood.gradient,
                borderRadius: '999px',
                fontSize: 15,
                fontWeight: 600,
                color: '#fff',
                display: 'flex',
                alignItems: 'center',
                gap: 8,
                boxShadow: '0 4px 16px rgba(0,0,0,0.15)',
                border: 'none',
                whiteSpace: 'nowrap',
                opacity: count === 0 ? 0.45 : 1,
              }}
              onClick={async () => {
                const { getMoodTracks } = await import('../lib/moodMatcher');
                const moodTracks = getMoodTracks(tracks, mood.key, 50);
                if (moodTracks.length === 0) return;
                navigate({
                  type: 'mix-detail', id: `mood-${mood.key}`, title: mood.name,
                  subtitle: `${moodTracks.length} songs`, icon: mood.icon, gradient: mood.gradient,
                  tracks: moodTracks,
                });
              }}
            >
              {mood.icon}
              {mood.name}
            </button>
          );
        })}
      </div>
    </div>
  );
}

// Jump Back In - Enhanced with Playlists and Artists
export function EnhancedJumpBackInSection(): JSX.Element | null {
  const albums = useLibrary((s) => s.albums);
  const playlists = useLibrary((s) => s.playlists);
  const artists = useLibrary((s) => s.artists);
  const byId = useLibrary((s) => s.byId);
  const cardWidth = useResponsiveCardWidth();

  if (albums.length === 0 && playlists.length === 0 && artists.length === 0) return null;

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <SectionRow
        title="Jump Back In"
        onSeeAll={() => useUI.getState().navigate({ type: 'library', section: 'albums' })}
      />
      <div className="hscroll" style={{ gap: 14 }}>
        {albums.slice(0, 12).map((a) => (
          <EnhancedAlbumCard key={a.key} album={a} size={cardWidth} type="album" />
        ))}
        {playlists.slice(0, 6).map((p) => (
          <EnhancedAlbumCard key={p.id} album={{ ...p, key: p.id, title: p.name, artist: '', artwork: p.trackIds[0] ? byId[p.trackIds[0]]?.artwork : undefined }} size={cardWidth} type="playlist" trackIds={p.trackIds} />
        ))}
        {artists.slice(0, 6).map((a) => (
          <EnhancedAlbumCard key={a.name} album={{ key: a.name, title: a.name, artist: '', artwork: a.artwork }} size={cardWidth} type="artist" />
        ))}
      </div>
    </div>
  );
}

interface EnhancedAlbumCardProps {
  album: { key: string; title: string; artist?: string; artwork?: string; trackIds?: string[] };
  size?: number;
  type: 'album' | 'playlist' | 'artist';
  trackIds?: string[];
}

function EnhancedAlbumCard({ album, size = 180, type, trackIds }: EnhancedAlbumCardProps): JSX.Element {
  const navigate = useUI((s) => s.navigate);
  const playTracks = usePlayer((s) => s.playTracks);
  const tracks = useLibrary((s) => s.tracks);
  const [pressed, setPressed] = useState(false);

  const handlePlay = () => {
    if (type === 'album' && trackIds) {
      const albumTracks = trackIds.map((id) => tracks.find((t) => t.id === id)).filter(Boolean) as Track[];
      if (albumTracks.length > 0) playTracks(albumTracks, 0, album.title);
    } else if (type === 'playlist' && trackIds) {
      const playlistTracks = trackIds.map((id) => tracks.find((t) => t.id === id)).filter(Boolean) as Track[];
      if (playlistTracks.length > 0) playTracks(playlistTracks, 0, album.title);
    } else {
      navigate({ type: type === 'artist' ? 'artist' : 'album', key: album.key, name: album.title });
    }
  };

  return (
    <button
      className={`enhanced-album-card${pressed ? ' pressed' : ''}`}
      style={{ width: size, background: 'none' }}
      onClick={() => handlePlay()}
      onMouseDown={() => setPressed(true)}
      onMouseUp={() => setPressed(false)}
      onMouseLeave={() => setPressed(false)}
      onTouchStart={() => setPressed(true)}
      onTouchEnd={() => setPressed(false)}
      onTouchCancel={() => setPressed(false)}
    >
      <Artwork src={album.artwork} className="enhanced-album-art" placeholderSize={30} alt={album.title} style={{ width: size, height: size, borderRadius: 12 } as React.CSSProperties} />
      <div className="card-title" style={{ marginTop: 10 }}>{album.title}</div>
      <div className="card-subtitle">
        {type === 'album' ? 'Album' : type === 'playlist' ? 'Playlist' : 'Artist'}
        {album.artist && ` · ${album.artist}`}
      </div>
      <span
        className="play-overlay-btn"
        style={{ cursor: 'pointer' }}
        onClick={(e) => { e.stopPropagation(); handlePlay(); }}
      >
        <PlayIcon size={18} />
      </span>
    </button>
  );
}

// Recently Added Enhanced
export function EnhancedRecentlyAddedSection(): JSX.Element | null {
  const tracks = useLibrary((s) => s.tracks);
  const recentlyAdded = useMemo(() => [...tracks].sort((a, b) => b.addedAt - a.addedAt).slice(0, 20), [tracks]);

  if (recentlyAdded.length === 0) return null;

  return (
    <div style={{ padding: '0 16px 16px' }}>
      <SectionRow
        title="Recently Added"
        onSeeAll={() => useUI.getState().navigate({ type: 'library', section: 'recent' })}
      />
      <div className="hscroll" style={{ gap: 14 }}>
        {recentlyAdded.map((t) => (
          <EnhancedRecentCard key={t.id} track={t} playedAt={t.addedAt} />
        ))}
      </div>
    </div>
  );
}
