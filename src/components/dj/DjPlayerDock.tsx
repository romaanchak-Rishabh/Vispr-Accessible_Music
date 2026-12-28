import type { JSX } from 'react';
import { Artwork } from '../Artwork';
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from '../Icons';
import { usePlayer } from '../../store/player';
import { useUI } from '../../store/ui';
import { formatArtist } from '../../types';

/** Bottom dock for local-library DJ sets, showing the main player's transport. */
export function DjPlayerDock(): JSX.Element {
  const playerTrack = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const togglePlay = usePlayer((s) => s.togglePlay);
  const next = usePlayer((s) => s.next);
  const previous = usePlayer((s) => s.previous);
  const closeDj = useUI((s) => s.closeDj);
  const openNowPlaying = useUI((s) => s.openNowPlaying);

  return (
    <footer className="dj-player-dock" aria-label="Now playing">
      {playerTrack ? (
        <>
          <button type="button" className="dj-dock-track" onClick={() => { closeDj(); openNowPlaying(); }} aria-label={`Open Now Playing for ${playerTrack.title}`}>
            <Artwork src={playerTrack.artwork} className="dj-dock-art" placeholderSize={18} alt="" />
            <span className="dj-dock-text"><strong>{playerTrack.title}</strong><small>{formatArtist(playerTrack)}</small></span>
          </button>
          <div className="dj-dock-controls">
            <button type="button" className="dj-icon-btn" onClick={() => previous()} aria-label="Previous track"><PrevIcon size={23} /></button>
            <button type="button" className="dj-dock-play" onClick={togglePlay} aria-label={isPlaying ? 'Pause' : 'Play'}>{isPlaying ? <PauseIcon size={22} /> : <PlayIcon size={22} />}</button>
            <button type="button" className="dj-icon-btn" onClick={() => next(false)} aria-label="Next track"><NextIcon size={23} /></button>
          </div>
        </>
      ) : (
        <span className="dj-dock-idle">Nothing playing yet - start a set above.</span>
      )}
    </footer>
  );
}
