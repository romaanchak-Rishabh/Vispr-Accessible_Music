import { useEffect, useRef, useState } from 'react';
import type { JSX, PointerEvent as ReactPointerEvent } from 'react';
import { usePlayer } from '../store/player';
import { useLibrary } from '../store/library';
import { useUI } from '../store/ui';
import { Artwork } from './Artwork';
import { SeekBar } from './SeekBar';
import { PlayerModeControl, formatClock } from './PlayerModeControl';
import { formatArtist } from '../types';
import { shareTracks } from '../lib/share';
import {
  ChevronLeftIcon,
  EllipsisIcon,
  QueueIcon,
  PlayIcon,
  PauseIcon,
  NextIcon,
  PrevIcon,
  ShuffleIcon,
  RepeatIcon,
  RepeatOneIcon,
  Back5Icon,
  Forward5Icon,
  ShareIcon,
  HeartIcon,
  HeartFillIcon,
  SpinnerIcon,
  SparklesIcon,
  VolumeHighIcon,
} from './Icons';

function artworkBackground(artwork?: string): React.CSSProperties {
  if (artwork) {
    return { backgroundImage: `url(${artwork})` };
  }
  return { background: 'linear-gradient(140deg, #47335c 0%, #1b1b2a 58%, #12121a 100%)' };
}

export function NowPlayingSheet(): JSX.Element | null {
  const showNowPlaying = useUI((s) => s.showNowPlaying);
  const closeNowPlaying = useUI((s) => s.closeNowPlaying);
  const toggleQueue = useUI((s) => s.toggleQueue);
  const setActionSheet = useUI((s) => s.setActionSheet);
  const openDj = useUI((s) => s.openDj);

  const track = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const crossfade = usePlayer((s) => s.crossfade);
  const contextName = usePlayer((s) => s.contextName);
  const queueLen = usePlayer((s) => s.queue.length);
  const index = usePlayer((s) => s.index);
  const playbackError = usePlayer((s) => s.playbackError);

  const togglePlay = usePlayer((s) => s.togglePlay);
  const resume = usePlayer((s) => s.resume);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const seek = usePlayer((s) => s.seek);
  const skipForward = usePlayer((s) => s.skipForward);
  const skipBackward = usePlayer((s) => s.skipBackward);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const toggleCrossfade = usePlayer((s) => s.toggleCrossfade);
  const setVolume = usePlayer((s) => s.setVolume);

  const libraryTrack = useLibrary((s) => (track ? s.byId[track.id] : undefined));
  const toggleFavourite = useLibrary((s) => s.toggleFavourite);

  // Escape closes the full-screen player.
  useEffect(() => {
    if (!showNowPlaying) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') closeNowPlaying();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showNowPlaying, closeNowPlaying]);

  if (!showNowPlaying) return null;

  if (!track) {
    return (
      <div className="np-v2 nowplaying-overlay" role="dialog" aria-modal="true" aria-label="Now Playing">
        <div className="np-v2-bg" aria-hidden="true" />
        <div className="np-v2-empty">
          <button className="np-v2-icon-btn" onClick={closeNowPlaying} aria-label="Close Now Playing">
            <ChevronLeftIcon size={26} />
          </button>
          <div className="np-v2-empty-card">
            <QueueIcon size={38} />
            <h2>Nothing in the queue</h2>
            <p>Pick a song from your library, or let DJ build a set for the moment.</p>
            <div className="np-v2-empty-actions">
              <button
                className="ds-btn ds-btn-primary"
                onClick={() => {
                  closeNowPlaying();
                  openDj();
                }}
              >
                <SparklesIcon size={17} /> Open DJ
              </button>
              <button className="ds-btn ds-btn-glass" onClick={closeNowPlaying}>
                Back to library
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isFavourite = Boolean(libraryTrack?.favouritedAt);
  const loading = isPlaying && duration <= 0 && !playbackError;
  const endLabel = duration > 0 ? formatClock(duration) : '--:--';

  return (
    <div className="np-v2 nowplaying-overlay" role="dialog" aria-modal="true" aria-label={`Now Playing: ${track.title}`}>
      <div className="np-v2-bg" style={artworkBackground(track.artwork)} aria-hidden="true" />
      <div className="np-v2-scrim" aria-hidden="true" />

      <div className="np-v2-shell">
        <header className="np-v2-header">
          <button className="np-v2-icon-btn" onClick={closeNowPlaying} aria-label="Close Now Playing">
            <ChevronLeftIcon size={26} />
          </button>
          <div className="np-v2-context">
            <span className="np-v2-context-kicker">Now Playing</span>
            <span className="np-v2-context-name">{contextName ?? 'Your queue'}</span>
          </div>
          <div className="np-v2-header-actions">
            <button
              className="np-v2-icon-btn"
              onClick={() => void shareTracks([track])}
              aria-label={`Share ${track.title}`}
              title="Share"
            >
              <ShareIcon size={21} />
            </button>
            <button
              className="np-v2-icon-btn"
              onClick={() => setActionSheet(track.id)}
              aria-label={`More actions for ${track.title}`}
              title="More"
            >
              <EllipsisIcon size={23} />
            </button>
          </div>
        </header>

        <div className="np-v2-body">
          <section className="np-v2-art-column" aria-label="Album artwork">
            {track.youtubeId ? (
              <div className={`np-v2-art-wrap np-v2-art-wrap--youtube ${isPlaying ? 'is-playing' : ''}`}>
                <div id="yt-now-playing-anchor" className="yt-now-playing-anchor" aria-label="YouTube player area">
                  {/* Persistent YouTube host snaps here while Now Playing is open. */}
                </div>
              </div>
            ) : (
              <button
                type="button"
                className={`np-v2-art-wrap ${isPlaying ? 'is-playing' : ''}`}
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
              >
                <Artwork
                  src={track.artwork}
                  className="np-v2-art"
                  placeholderSize={72}
                  alt={`${track.album || track.title} artwork`}
                />
                {loading && (
                  <span className="np-v2-art-loading" aria-hidden="true">
                    <SpinnerIcon size={30} />
                  </span>
                )}
              </button>
            )}
          </section>

          <section className="np-v2-main" aria-label="Playback controls">
            <div className="np-v2-titles">
              <div className="np-v2-title-row">
                <div style={{ minWidth: 0 }}>
                  <h1 className="np-v2-title">{track.title}</h1>
                  <p className="np-v2-artist">
                    {formatArtist(track)}
                    {track.album ? ` · ${track.album}` : ''}
                  </p>
                </div>
                <button
                  type="button"
                  className={`np-v2-fav ${isFavourite ? 'active' : ''}`}
                  onClick={() => void toggleFavourite(track.id)}
                  aria-pressed={isFavourite}
                  aria-label={isFavourite ? `Remove ${track.title} from favourites` : `Add ${track.title} to favourites`}
                >
                  {isFavourite ? <HeartFillIcon size={24} /> : <HeartIcon size={24} />}
                </button>
              </div>
              <div className="np-v2-meta-row">
                {track.year && <span className="ds-badge">{track.year}</span>}
                {track.genre1 && <span className="ds-badge">{track.genre1}</span>}
                {track.mood && <span className="ds-badge">{track.mood}</span>}
                {track.songType && <span className="ds-badge">{track.songType}</span>}
                {track.youtubeId && <span className="ds-badge ds-badge-quiet">Played via YouTube</span>}
                {queueLen > 0 && (
                  <span className="ds-badge ds-badge-quiet">
                    {index + 1} of {queueLen}
                  </span>
                )}
              </div>
            </div>

            {playbackError && (
              <div className="ds-inline-alert" role="alert">
                <span>{playbackError}</span>
                <button className="ds-btn ds-btn-sm ds-btn-glass" onClick={() => resume()}>
                  Retry
                </button>
                {queueLen > 1 && (
                  <button className="ds-btn ds-btn-sm ds-btn-glass" onClick={() => next(false)}>
                    Next track
                  </button>
                )}
              </div>
            )}
            {track.youtubeId && (
              <div className="ds-inline-status yt-playback-note" role="status">
                Official YouTube playback. An internet connection is required.
              </div>
            )}
            {loading && !track.youtubeId && (
              <div className="ds-inline-status" role="status">
                <SpinnerIcon size={14} /> Loading audio…
              </div>
            )}

            <div className="np-v2-seek">
              <SeekBar current={currentTime} duration={duration} onSeek={seek} light />
              <div className="np-v2-times">
                <span>{formatClock(currentTime)}</span>
                <span className="np-v2-remaining">
                  {duration > 0 ? `-${formatClock(Math.max(0, duration - currentTime))}` : '--:--'}
                </span>
                <span>{endLabel}</span>
              </div>
            </div>

            <PlayerModeControl trackId={track.id} light />

            <div className="np-v2-transport" role="group" aria-label="Playback transport">
              <button
                type="button"
                className={`np-v2-transport-btn subtle ${shuffle ? 'is-on' : ''}`}
                onClick={toggleShuffle}
                aria-pressed={shuffle}
                aria-label={shuffle ? 'Shuffle on' : 'Shuffle off'}
                title="Shuffle"
              >
                <ShuffleIcon size={21} />
              </button>
              <button type="button" className="np-v2-transport-btn" onClick={previous} aria-label="Previous track" title="Previous">
                <PrevIcon size={32} />
              </button>
              <button
                type="button"
                className="np-v2-transport-btn np-v2-skip5"
                onClick={() => skipBackward(5)}
                aria-label="Back 5 seconds"
                title="Back 5 seconds"
              >
                <Back5Icon size={34} />
              </button>
              <button
                type="button"
                className="np-v2-play"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <PauseIcon size={40} /> : <PlayIcon size={40} />}
              </button>
              <button
                type="button"
                className="np-v2-transport-btn np-v2-skip5"
                onClick={() => skipForward(5)}
                aria-label="Forward 5 seconds"
                title="Forward 5 seconds"
              >
                <Forward5Icon size={34} />
              </button>
              <button
                type="button"
                className="np-v2-transport-btn"
                onClick={() => next(false)}
                aria-label="Next track"
                title="Next"
              >
                <NextIcon size={32} />
              </button>
              <button
                type="button"
                className={`np-v2-transport-btn subtle ${repeat !== 'off' ? 'is-on' : ''}`}
                onClick={cycleRepeat}
                aria-pressed={repeat !== 'off'}
                aria-label={repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
                title={repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
              >
                {repeat === 'one' ? <RepeatOneIcon size={21} /> : <RepeatIcon size={21} />}
              </button>
            </div>

            <div className="np-v2-secondary">
              <div className="np-v2-toggles">
                <button
                  type="button"
                  className={`ds-toggle-chip ${crossfade ? 'is-on' : ''}`}
                  onClick={toggleCrossfade}
                  role="switch"
                  aria-checked={crossfade}
                  aria-label="Crossfade"
                  title="Fade the last 2 seconds into the next track. Respects both tracks' playback modes."
                >
                  <span className="ds-switch-dot" aria-hidden="true" />
                  Crossfade
                </button>
                <button type="button" className="ds-toggle-chip" onClick={() => toggleQueue()} aria-label="Open queue">
                  <QueueIcon size={17} /> Queue
                </button>
              </div>
              <div className="np-v2-volume">
                <VolumeHighIcon size={18} />
                <VolumeSlider volume={volume} setVolume={setVolume} />
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}

function VolumeSlider({ volume, setVolume }: { volume: number; setVolume: (v: number) => void }): JSX.Element {
  const [local, setLocal] = useState(volume);
  useEffect(() => setLocal(volume), [volume]);
  const ref = useRef<HTMLInputElement>(null);

  const handle = (e: ReactPointerEvent<HTMLInputElement>): void => {
    void e;
    const el = ref.current;
    if (!el) return;
    setVolume(parseFloat(el.value));
  };

  return (
    <input
      ref={ref}
      type="range"
      className="slider np-v2-volume-slider"
      min={0}
      max={1}
      step={0.01}
      value={local}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        setLocal(v);
        setVolume(v);
      }}
      onPointerUp={handle}
      aria-label={`Volume ${Math.round(local * 100)}%`}
      style={
        {
          '--range-pct': `${local * 100}%`,
          '--range-fill': 'rgba(255,255,255,0.92)',
          '--range-track': 'rgba(255,255,255,0.28)',
        } as React.CSSProperties
      }
    />
  );
}
