import type { JSX } from 'react';
import { BorderBeam } from 'border-beam';
import { usePlayer } from '../store/player';
import { useSettings } from '../store/settings';
import { useUI } from '../store/ui';
import { Artwork } from './Artwork';
import { SeekBar } from './SeekBar';
import { PlayIcon, PauseIcon, NextIcon, PrevIcon } from './Icons';
import { formatArtist } from '../types';
import { formatClock } from './PlayerModeControl';
import { LiquidGlass } from './ui/liquid-glass';

/**
 * Floating mobile player. Clear transport targets, a separate Open Now Playing
 * tap area and a slim timeline with readable times.
 */
export function MiniPlayer(): JSX.Element | null {
  const track = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const playbackError = usePlayer((s) => s.playbackError);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const seek = usePlayer((s) => s.seek);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const showNowPlaying = useUI((s) => s.showNowPlaying);
  const theme = useSettings((s) => s.theme);

  if (!track || showNowPlaying) return null;

  return (
    <BorderBeam
      className="mini-player-beam"
      size="md"
      colorVariant="colorful"
      strength={0.7}
      active={isPlaying}
      theme={theme === 'system' ? 'auto' : theme}
      borderRadius={28}
      style={{
        position: 'fixed',
        left: 0,
        right: 0,
        marginLeft: 'auto',
        marginRight: 'auto',
        width: 'calc(100% - 20px)',
        maxWidth: 608,
        bottom: 'calc(env(safe-area-inset-bottom) + 64px)',
        zIndex: 46,
        borderRadius: 28,
      }}
    >
      <div className="mini-player mp-v2">
        <LiquidGlass
          className="mp-v2-glass lg-app-glass"
          contentClassName="mp-v2-content"
          radius={28}
          bevelDepth={26}
          scale={24}
          aberration={6}
          frost={0.1}
          backdropBlur={0}
          tint={0.16}
        >
          <div className="mp-v2-row">
            <button
              type="button"
              className="mp-v2-track"
              onClick={openNowPlaying}
              aria-label={`Open Now Playing for ${track.title} by ${formatArtist(track)}`}
            >
              <Artwork src={track.artwork} className="mp-v2-art" placeholderSize={18} alt="" />
              <span className="mp-v2-texts">
                <span className="mp-v2-title">{track.title}</span>
                <span className="mp-v2-artist">
                  {playbackError ? 'Playback issue — open player' : track.youtubeId ? `${formatArtist(track)} · YouTube` : formatArtist(track)}
                </span>
              </span>
            </button>
            <div className="mp-v2-controls" role="group" aria-label="Mini player controls">
              <button
                type="button"
                className="mp-v2-btn"
                onClick={() => previous()}
                aria-label="Previous track"
                title="Previous"
              >
                <PrevIcon size={21} />
              </button>
              <button
                type="button"
                className="mp-v2-play"
                onClick={togglePlay}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}
              </button>
              <button
                type="button"
                className="mp-v2-btn"
                onClick={() => next(false)}
                aria-label="Next track"
                title="Next"
              >
                <NextIcon size={21} />
              </button>
            </div>
          </div>
          <div className="mp-v2-timeline">
            <span className="mp-v2-time">{formatClock(currentTime)}</span>
            <div className="mp-v2-seek">
              <SeekBar current={currentTime} duration={duration} onSeek={seek} compact />
            </div>
            <span className="mp-v2-time">{duration > 0 ? formatClock(duration) : '--:--'}</span>
          </div>
        </LiquidGlass>
      </div>
    </BorderBeam>
  );
}
