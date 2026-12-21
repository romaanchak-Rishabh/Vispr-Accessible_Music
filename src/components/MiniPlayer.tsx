import type { JSX } from 'react';
import { BorderBeam } from 'border-beam';
import { usePlayer } from '../store/player';
import { useSettings } from '../store/settings';
import { useUI } from '../store/ui';
import { Artwork } from './Artwork';
import { SeekBar } from './SeekBar';
import { PlayIcon, PauseIcon, NextIcon, PrevIcon } from './Icons';
import { formatArtist } from '../types';

export function MiniPlayer(): JSX.Element | null {
  const track = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const seek = usePlayer((s) => s.seek);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const theme = useSettings((s) => s.theme);

  if (!track) return null;

  return (
    <BorderBeam
      className="mini-player-beam"
      size="md"
      colorVariant="colorful"
      strength={0.7}
      active={isPlaying}
      theme={theme === 'system' ? 'auto' : theme}
      borderRadius={16}
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        width: 'calc(100% - 16px)',
        maxWidth: 624,
        bottom: 'calc(env(safe-area-inset-bottom) + 58px)',
        zIndex: 46,
        borderRadius: 16
      }}
    >
      <div className="mini-player">
        <button className="mini-player-main" onClick={openNowPlaying}>
          <Artwork src={track.artwork} className="mini-art" placeholderSize={18} alt="" />
          <span className="mini-texts">
            <span className="mini-title" style={{ display: 'block' }}>
              {track.title}
            </span>
            <span className="mini-artist" style={{ display: 'block' }}>
              {formatArtist(track)}
            </span>
          </span>
          <span
            className="mini-controls"
            onClick={(e) => {
              e.stopPropagation();
              previous();
            }}
          >
            <PrevIcon size={24} />
          </span>
          <span
            className="mini-controls"
            onClick={(e) => {
              e.stopPropagation();
              togglePlay();
            }}
          >
            {isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
          </span>
          <span
            className="mini-controls"
            onClick={(e) => {
              e.stopPropagation();
              next(false);
            }}
          >
            <NextIcon size={24} />
          </span>
        </button>
        <div className="mini-timeline">
          <span className="mini-time">{fmtTime(currentTime)}</span>
          <div className="mini-seek">
            <SeekBar current={currentTime} duration={duration} onSeek={seek} compact />
          </div>
          <span className="mini-time">{duration > 0 ? fmtTime(duration) : '--:--'}</span>
        </div>
      </div>
    </BorderBeam>
  );
}

function fmtTime(s: number): string {
  if (!isFinite(s) || s <= 0) return '0:00';
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${sec.toString().padStart(2, '0')}`;
}
