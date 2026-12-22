import { useEffect, useRef, useState } from 'react';
import type { JSX, PointerEvent as ReactPointerEvent } from 'react';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import type { Track } from '../types';
import { formatArtist } from '../types';
import { Artwork } from './Artwork';
import { EllipsisIcon, CloseIcon, SparklesIcon, QueueIcon } from './Icons';

const ROW_H = 58;

/** Bottom-sheet queue with history, current track, reorderable up-next and safe removal. */
export function QueueSheet(): JSX.Element | null {
  const showQueue = useUI((s) => s.showQueue);
  const toggleQueue = useUI((s) => s.toggleQueue);
  const openDj = useUI((s) => s.openDj);
  const setActionSheet = useUI((s) => s.setActionSheet);
  const queue = usePlayer((s) => s.queue);
  const index = usePlayer((s) => s.index);
  const contextName = usePlayer((s) => s.contextName);

  useEffect(() => {
    if (!showQueue) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') toggleQueue();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showQueue, toggleQueue]);

  if (!showQueue) return null;

  const history = queue.slice(0, index);
  const upNext = queue.slice(index + 1);
  const current = queue[index];

  return (
    <div className="sheet-overlay q-overlay" onClick={toggleQueue} role="presentation">
      <div
        className="sheet q-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="Play queue"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sheet-handle" />
        <div className="sheet-header q-sheet-head">
          <div className="q-sheet-titles">
            <span className="sheet-title">Queue</span>
            <span className="q-sheet-sub">
              {queue.length} {queue.length === 1 ? 'track' : 'tracks'}
              {contextName ? ` · ${contextName}` : ''}
            </span>
          </div>
          <button type="button" className="ds-btn ds-btn-sm ds-btn-glass" onClick={toggleQueue}>
            Done
          </button>
        </div>

        <div className="sheet-list q-list">
          {queue.length === 0 ? (
            <div className="q-empty">
              <span className="q-empty-icon" aria-hidden="true">
                <QueueIcon size={30} />
              </span>
              <h3>Your queue is empty</h3>
              <p>Pick a song from your library, or ask AI DJ to build a set from music you already own.</p>
              <div className="q-empty-actions">
                <button
                  type="button"
                  className="ds-btn ds-btn-primary"
                  onClick={() => {
                    toggleQueue();
                    openDj();
                  }}
                >
                  <SparklesIcon size={16} /> Open AI DJ
                </button>
                <button type="button" className="ds-btn ds-btn-glass" onClick={toggleQueue}>
                  Back
                </button>
              </div>
            </div>
          ) : (
            <>
              {history.length > 0 && (
                <>
                  <div className="q-section-label">History{contextName ? ` · ${contextName}` : ''}</div>
                  {history.map((track, i) => (
                    <QueueRow
                      key={`h-${track.id}-${i}`}
                      track={track}
                      queueIndex={i}
                      history
                      onMore={() => setActionSheet(track.id)}
                    />
                  ))}
                </>
              )}
              {current && (
                <>
                  <div className="q-section-label">Now playing</div>
                  <QueueRow
                    track={current}
                    queueIndex={index}
                    current
                    onMore={() => setActionSheet(current.id)}
                  />
                </>
              )}
              {upNext.length > 0 && (
                <>
                  <div className="q-section-label">Up next</div>
                  {upNext.map((track, i) => (
                    <QueueRow
                      key={`${track.id}-${index + 1 + i}`}
                      track={track}
                      queueIndex={index + 1 + i}
                      onMore={() => setActionSheet(track.id)}
                    />
                  ))}
                </>
              )}
              {upNext.length === 0 && (
                <p className="q-end-note">Nothing else queued after this track.</p>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}

interface QueueRowProps {
  track: Track;
  queueIndex: number;
  current?: boolean;
  history?: boolean;
  onMore: () => void;
}

function QueueRow({ track, queueIndex, current = false, history = false, onMore }: QueueRowProps): JSX.Element {
  const playTracks = usePlayer((s) => s.playTracks);
  const removeFromQueue = usePlayer((s) => s.removeFromQueue);
  const moveInQueue = usePlayer((s) => s.moveInQueue);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const index = usePlayer((s) => s.index);
  const queueLen = usePlayer((s) => s.queue.length);
  const dragRef = useRef<{ startY: number } | null>(null);
  const [dragOffset, setDragOffset] = useState(0);
  const [dragging, setDragging] = useState(false);

  const handlePlay = (): void => {
    if (current) {
      usePlayer.getState().togglePlay();
    } else {
      playTracks(usePlayer.getState().queue, queueIndex, usePlayer.getState().contextName ?? undefined);
    }
  };

  const onPointerDown = (e: ReactPointerEvent<HTMLSpanElement>): void => {
    try {
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    dragRef.current = { startY: e.clientY };
    setDragging(true);
  };

  const onPointerMove = (e: ReactPointerEvent<HTMLSpanElement>): void => {
    if (!dragRef.current) return;
    setDragOffset(e.clientY - dragRef.current.startY);
  };

  const onPointerUp = (e: ReactPointerEvent<HTMLSpanElement>): void => {
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (dragRef.current) {
      const delta = Math.round((e.clientY - dragRef.current.startY) / ROW_H);
      if (delta !== 0 && !current) {
        const to = Math.max(index + 1, Math.min(queueLen - 1, queueIndex + delta));
        if (to !== queueIndex) moveInQueue(queueIndex, to);
      }
    }
    dragRef.current = null;
    setDragging(false);
    setDragOffset(0);
  };

  return (
    <div
      className={`q-row ${current ? 'is-current' : ''} ${history ? 'is-history' : ''} ${dragging ? 'is-dragging' : ''}`}
      style={dragging ? { transform: `translateY(${dragOffset}px)` } : undefined}
    >
      {!history && !current ? (
        <span
          className="q-drag"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerUp}
          onPointerCancel={onPointerUp}
          role="img"
          aria-label={`Drag to reorder ${track.title}`}
          title="Drag to reorder"
        >
          <svg width="14" height="20" viewBox="0 0 14 20" aria-hidden="true">
            <circle cx="4" cy="5" r="1.6" fill="currentColor" />
            <circle cx="10" cy="5" r="1.6" fill="currentColor" />
            <circle cx="4" cy="10" r="1.6" fill="currentColor" />
            <circle cx="10" cy="10" r="1.6" fill="currentColor" />
            <circle cx="4" cy="15" r="1.6" fill="currentColor" />
            <circle cx="10" cy="15" r="1.6" fill="currentColor" />
          </svg>
        </span>
      ) : (
        <span className="q-drag-spacer" aria-hidden="true" />
      )}
      <button
        type="button"
        className="q-row-main"
        onClick={handlePlay}
        aria-label={
          current
            ? `${isPlaying ? 'Pause' : 'Resume'} ${track.title}`
            : `Play ${track.title} by ${formatArtist(track)} and continue queue`
        }
      >
        <span className="q-row-art-wrap">
          <Artwork src={track.artwork} className="q-row-art" placeholderSize={18} alt="" />
          {current && isPlaying && (
            <span className="q-row-playing" aria-hidden="true">
              <i />
              <i />
              <i />
            </span>
          )}
        </span>
        <span className="q-row-texts">
          <span className="q-row-title">{track.title}</span>
          <span className="q-row-artist">{formatArtist(track)}</span>
        </span>
      </button>
      {!current && !history && (
        <button
          type="button"
          className="ds-icon-btn q-row-remove"
          onClick={() => removeFromQueue(queueIndex)}
          aria-label={`Remove ${track.title} from queue`}
          title="Remove from queue"
        >
          <CloseIcon size={16} />
        </button>
      )}
      <button
        type="button"
        className="ds-icon-btn q-row-more"
        onClick={onMore}
        aria-label={`More actions for ${track.title}`}
        title="More actions"
      >
        <EllipsisIcon size={18} />
      </button>
    </div>
  );
}
