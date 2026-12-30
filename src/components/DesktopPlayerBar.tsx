import type { JSX } from 'react';
import { BorderBeam } from 'border-beam';
import { usePlayer } from '../store/player';
import { useSettings } from '../store/settings';
import { useUI } from '../store/ui';
import { Artwork } from './Artwork';
import { SeekBar } from './SeekBar';
import { formatArtist } from '../types';
import { PlayerModeControl, formatClock } from './PlayerModeControl';
import {
  PlayIcon,
  PauseIcon,
  NextIcon,
  PrevIcon,
  ShuffleIcon,
  RepeatIcon,
  RepeatOneIcon,
  Back5Icon,
  Forward5Icon,
  QueueIcon,
  VolumeHighIcon,
  VolumeLowIcon,
  EllipsisIcon,
} from './Icons';
import { LiquidGlass } from './ui/liquid-glass';

/**
 * Desktop player bar. Keeps a familiar top transport while adopting the V2
 * design system, playback-mode cycle, queue and error states.
 */
export function DesktopPlayerBar(): JSX.Element | null {
  const track = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const currentTime = usePlayer((s) => s.currentTime);
  const duration = usePlayer((s) => s.duration);
  const volume = usePlayer((s) => s.volume);
  const shuffle = usePlayer((s) => s.shuffle);
  const repeat = usePlayer((s) => s.repeat);
  const playbackError = usePlayer((s) => s.playbackError);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const seek = usePlayer((s) => s.seek);
  const skipForward = usePlayer((s) => s.skipForward);
  const skipBackward = usePlayer((s) => s.skipBackward);
  const toggleShuffle = usePlayer((s) => s.toggleShuffle);
  const cycleRepeat = usePlayer((s) => s.cycleRepeat);
  const setVolume = usePlayer((s) => s.setVolume);
  const toggleQueue = useUI((s) => s.toggleQueue);
  const openNowPlaying = useUI((s) => s.openNowPlaying);
  const setActionSheet = useUI((s) => s.setActionSheet);
  const theme = useSettings((s) => s.theme);

  if (!track) return null;

  return (
    <BorderBeam
      className="desktop-playerbar-beam"
      size="md"
      colorVariant="colorful"
      strength={0.8}
      active={isPlaying}
      theme={theme === 'system' ? 'auto' : theme}
      borderRadius={0}
    >
      <div className="desktop-playerbar dp-v2">
        <LiquidGlass
          aria-hidden="true"
          className="playerbar-glass lg-app-glass"
          radius={0}
          bevelDepth={14}
          scale={32}
          aberration={12}
          frost={0.14}
          backdropBlur={8}
          tint={0.32}
        />
        <div className="playerbar-left dp-v2-track-wrap">
          <button
            type="button"
            className="dp-v2-track"
            onClick={openNowPlaying}
            aria-label={`Open Now Playing for ${track.title} by ${formatArtist(track)}`}
            title="Open Now Playing"
          >
            <Artwork src={track.artwork} className="dp-v2-art" placeholderSize={18} alt="" />
            <span className="dp-v2-texts">
              <span className="dp-v2-title">{track.title}</span>
              <span className="dp-v2-artist">
                {playbackError ? 'Playback issue' : track.youtubeId ? `${formatArtist(track)} · YouTube` : formatArtist(track)}
              </span>
            </span>
          </button>
          <button
            type="button"
            className="ds-icon-btn"
            onClick={() => setActionSheet(track.id)}
            aria-label={`More actions for ${track.title}`}
            title="More actions"
          >
            <EllipsisIcon size={18} />
          </button>
        </div>

        <div className="playerbar-center">
          {playbackError && (
            <div className="ds-inline-alert dp-v2-alert" role="alert">
              <span>{playbackError}</span>
            </div>
          )}
          <div className="dp-v2-transport" role="group" aria-label="Playback transport">
            <button
              type="button"
              className={`ds-icon-btn ${shuffle ? 'is-on' : ''}`}
              onClick={toggleShuffle}
              aria-pressed={shuffle}
              aria-label={shuffle ? 'Shuffle on' : 'Shuffle off'}
              title="Shuffle"
            >
              <ShuffleIcon size={18} />
            </button>
            <button
              type="button"
              className="ds-icon-btn"
              onClick={() => previous()}
              aria-label="Previous track"
              title="Previous"
            >
              <PrevIcon size={22} />
            </button>
            <button
              type="button"
              className="ds-icon-btn"
              onClick={() => skipBackward(5)}
              aria-label="Back 5 seconds"
              title="Back 5 seconds"
            >
              <Back5Icon size={22} />
            </button>
            <button
              type="button"
              className="dp-v2-play"
              onClick={togglePlay}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <PauseIcon size={26} /> : <PlayIcon size={26} />}
            </button>
            <button
              type="button"
              className="ds-icon-btn"
              onClick={() => skipForward(5)}
              aria-label="Forward 5 seconds"
              title="Forward 5 seconds"
            >
              <Forward5Icon size={22} />
            </button>
            <button
              type="button"
              className="ds-icon-btn"
              onClick={() => next(false)}
              aria-label="Next track"
              title="Next"
            >
              <NextIcon size={22} />
            </button>
            <button
              type="button"
              className={`ds-icon-btn ${repeat !== 'off' ? 'is-on' : ''}`}
              onClick={cycleRepeat}
              aria-pressed={repeat !== 'off'}
              aria-label={repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
              title={repeat === 'off' ? 'Repeat off' : repeat === 'all' ? 'Repeat all' : 'Repeat one'}
            >
              {repeat === 'one' ? <RepeatOneIcon size={18} /> : <RepeatIcon size={18} />}
            </button>
          </div>
          <div className="pb-seek-row dp-v2-seek">
            <span>{formatClock(currentTime)}</span>
            <SeekBar current={currentTime} duration={duration} onSeek={seek} />
            <span>{duration > 0 ? `-${formatClock(Math.max(0, duration - currentTime))}` : '--:--'}</span>
          </div>
        </div>

        <div className="playerbar-right dp-v2-right">
          <PlayerModeControl trackId={track.id} compact />
          <button
            type="button"
            className="ds-icon-btn"
            onClick={() => setVolume(volume > 0.5 ? 0 : Math.min(1, volume + 0.25))}
            aria-label={volume > 0.5 ? 'Mute volume' : 'Raise volume'}
            title="Volume"
          >
            {volume > 0.5 ? <VolumeHighIcon size={18} /> : <VolumeLowIcon size={18} />}
          </button>
          <input
            type="range"
            className="slider dp-v2-volume"
            min={0}
            max={1}
            step={0.01}
            value={volume}
            onChange={(e) => setVolume(parseFloat(e.target.value))}
            style={
              {
                '--range-pct': `${volume * 100}%`,
                '--range-fill': 'var(--label-secondary)',
                '--range-track': 'var(--fill-1)',
              } as React.CSSProperties
            }
            aria-label={`Volume ${Math.round(volume * 100)}%`}
          />
          <button
            type="button"
            className="ds-icon-btn"
            onClick={() => toggleQueue()}
            aria-label="Open queue"
            title="Queue"
          >
            <QueueIcon size={20} />
          </button>
        </div>
      </div>
    </BorderBeam>
  );
}
