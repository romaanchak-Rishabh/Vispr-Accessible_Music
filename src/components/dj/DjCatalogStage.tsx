import type { JSX, RefObject } from 'react';
import type { CuratedCatalogTrack, CuratedSet } from '../../lib/curatedCatalog';
import { clearHookOverride, setHookOverride } from '../../lib/djHookPrefs';
import { YouTubeEmbed } from '../YouTubeEmbed';
import { DjWaveform } from '../DjWaveform';
import { MusicNoteIcon, NextIcon, PauseIcon, PlayIcon, PrevIcon, ShuffleIcon, SparklesIcon } from '../Icons';
import type { DjPlayback } from './useDjPlayback';
import type { DjTrackRange } from './djHelpers';

interface DjCatalogStageProps {
  playback: DjPlayback;
  catalogSets: CuratedSet[];
  activeCatalogSet: CuratedSet | null;
  plannedSetLabel: string | null;
  selectedSetIds: string[];
  categoryLabel: string;
  catalogLoading: boolean;
  listRef: RefObject<HTMLOListElement>;
  onBack: () => void;
  onStart: () => void;
  onSelectSet: (id: string) => void;
}

export function DjCatalogStage({
  playback,
  catalogSets,
  activeCatalogSet,
  plannedSetLabel,
  selectedSetIds,
  categoryLabel,
  catalogLoading,
  listRef,
  onBack,
  onStart,
  onSelectSet,
}: DjCatalogStageProps): JSX.Element {
  const {
    catalogSet,
    catalogIndex,
    catalogEpoch,
    catalogPlaying,
    catalogActuallyPlaying,
    playHookOnly,
    crossfadeOn,
    shuffleFlash,
    activeTimeRef,
    activeSeekRef,
    activeTrack,
    activeHookRange,
    activeUsesHook,
    hookFor,
    playRefFor,
    setActuallyPlaying,
    playPrevious,
    playNext,
    playIndex,
    playFromActiveSetTrack,
    removeTrackAt,
    moveTrack,
    shuffleAndPlay,
    togglePlayPause,
    toggleHookMode,
    toggleCrossfade,
    onTrackEnded,
  } = playback;

  const heading = plannedSetLabel ?? (
    selectedSetIds.length > 1
      ? `${selectedSetIds.length} sets mixed`
      : ((catalogSets.find((x) => selectedSetIds.includes(x.id))?.label) || categoryLabel)
  );

  return (
    <div className="dj-catalog-player">
      <div className="dj-stage-head dj-stage-head-compact">
        <div>
          <span className="dj-kicker">Your set</span>
          <h1>{heading}</h1>
          <p className="dj-stage-meta">{catalogSet.length || 0} tracks · {playHookOnly ? 'hook mode' : 'full songs'}</p>
        </div>
        <button type="button" className="ds-btn ds-btn-glass dj-back-top" onClick={onBack}>Back</button>
      </div>

      <div className="dj-now-card dj-now-card-v2">
        <div className="dj-now-media-col">
          <div className="dj-now-media-vinyl">
            {catalogSet[catalogIndex] ? (
              <>
                {[-3, -2, -1, 0, 1, 2, 3].map((offset) => {
                  const idx = catalogIndex + offset;
                  const t = catalogSet[idx];
                  if (!t) return null;
                  const isActive = idx === catalogIndex;
                  const useHook = playHookOnly && !t.playFull;
                  const range = hookFor(t);
                  const hookStart = useHook && range.entrySec > 0 ? range.entrySec : undefined;
                  const hookEnd = isActive && useHook && range.exitSec > 0 ? range.exitSec : undefined;
                  return (
                    <YouTubeEmbed
                      key={`${catalogEpoch}-${t.songId}-${useHook ? 'hook' : 'full'}`}
                      videoId={t.youtubeId}
                      playing={isActive ? catalogPlaying : false}
                      startSec={hookStart}
                      endSec={hookEnd}
                      hidden
                      standby={!isActive}
                      muted={!isActive}
                      crossfade={crossfadeOn}
                      timeRef={isActive ? activeTimeRef : undefined}
                      seekRef={isActive ? activeSeekRef : undefined}
                      gesturePlayRef={playRefFor(t.songId)}
                      onEnded={isActive ? onTrackEnded : undefined}
                      onPlayingChange={isActive ? (p) => { setActuallyPlaying(p); } : undefined}
                    />
                  );
                })}
                <div className={`dj-now-vinyl ${catalogActuallyPlaying ? 'is-spinning' : ''} ${catalogPlaying && !catalogActuallyPlaying ? 'is-starting' : ''}`} aria-hidden="true">
                  <div className="dj-now-vinyl-disc">
                    <div className="dj-now-vinyl-label">{catalogSet[catalogIndex].title}</div>
                    <div className="dj-now-vinyl-hole" />
                  </div>
                </div>
              </>
            ) : (
              <div className="dj-now-empty">Pick a set and press Play</div>
            )}
          </div>
          <div className="dj-vinyl-actions" aria-label="Playback options">
            <button type="button" className={`dj-vinyl-action-btn ${shuffleFlash ? 'is-active' : ''}`} onClick={shuffleAndPlay} disabled={catalogSet.length === 0} aria-label="Shuffle and play" title="Shuffle">
              <ShuffleIcon size={18} />
              <span>Shuffle</span>
            </button>
            <button type="button" className={`dj-vinyl-action-btn ${crossfadeOn ? 'is-active' : ''}`} onClick={toggleCrossfade} aria-pressed={crossfadeOn} aria-label="Toggle crossfade" title={crossfadeOn ? 'Crossfade on' : 'Crossfade off'}>
              <SparklesIcon size={18} />
              <span>Crossfade</span>
            </button>
            <button type="button" className={`dj-vinyl-action-btn ${!playHookOnly ? 'is-active' : ''}`} onClick={toggleHookMode} aria-pressed={!playHookOnly} aria-label={playHookOnly ? 'Switch to full songs' : 'Switch to hook mode'} title={playHookOnly ? 'Hook mode' : 'Full songs'}>
              <MusicNoteIcon size={18} />
              <span>{playHookOnly ? 'Hook' : 'Full'}</span>
            </button>
          </div>
        </div>
        <div className="dj-now-meta-wrap">
          <div className="dj-now-kicker">{catalogActuallyPlaying ? 'Now playing' : catalogPlaying ? 'Starting…' : 'Ready'}</div>
          <div className="dj-now-title">{catalogSet[catalogIndex]?.title ?? (activeCatalogSet?.label ?? 'Pick a set')}</div>
          <div className="dj-now-artist">{catalogSet[catalogIndex]?.artist ?? 'Choose a curated set, then press Play.'}</div>
          <div className="dj-now-meta">
            {activeTrack && activeHookRange
              ? `${activeTrack.language || 'mix'}${activeTrack.subtype ? ` · ${activeTrack.subtype}` : ''} · ${activeUsesHook ? `hook ${activeHookRange.entrySec}s–${activeHookRange.exitSec}s${activeHookRange.custom ? ' · custom' : ''}` : 'full track'}`
              : (catalogLoading ? 'Loading catalog…' : 'Handpicked by Vispr')}
          </div>
          {catalogPlaying && !catalogActuallyPlaying && catalogSet[catalogIndex] && (
            <div className="dj-now-meta" aria-live="polite">Loading track…</div>
          )}
          <div className="dj-now-controls">
            <button type="button" className="dj-transport-btn" onClick={playPrevious} aria-label="Previous track"><PrevIcon size={24} /></button>
            <button type="button" className="dj-transport-btn primary dj-play-btn" onClick={() => {
              if (catalogSet.length === 0) { onStart(); return; }
              togglePlayPause();
            }} aria-label={catalogPlaying ? 'Pause' : 'Play'}>
              {catalogPlaying ? <PauseIcon size={28} /> : <PlayIcon size={28} />}
            </button>
            <button type="button" className="dj-transport-btn" onClick={playNext} aria-label="Next track"><NextIcon size={24} /></button>
          </div>
        </div>
      </div>

      {activeTrack && activeTrack.durationSec >= 2 && activeHookRange && (
        <DjWaveform
          key={`${activeTrack.songId}-${activeUsesHook ? 'hook' : 'full'}`}
          songId={activeTrack.songId}
          title={activeTrack.title}
          durationSec={activeTrack.durationSec}
          entrySec={activeUsesHook ? activeHookRange.entrySec : 0}
          exitSec={activeUsesHook ? activeHookRange.exitSec : Math.round(activeTrack.durationSec)}
          hookMode={activeUsesHook}
          editable={activeUsesHook}
          isCustom={activeUsesHook && activeHookRange.custom}
          timeRef={activeTimeRef}
          onCommit={(entrySec, exitSec) => {
            const baseEntry = Math.max(0, Math.round(activeTrack.entrySec));
            const baseExit = Math.max(baseEntry + 1, Math.round(activeTrack.exitSec > 0 ? activeTrack.exitSec : activeTrack.durationSec));
            if (entrySec === baseEntry && exitSec === baseExit) clearHookOverride(activeTrack.songId);
            else setHookOverride(activeTrack.songId, entrySec, exitSec);
          }}
          onReset={() => clearHookOverride(activeTrack.songId)}
          onSeek={(seconds) => {
            if (!activeTrack) return;
            const duration = Math.max(0, activeTrack.durationSec || 0);
            let target = Math.max(0, Math.min(duration || seconds, seconds));
            if (activeUsesHook && activeHookRange) {
              target = Math.max(activeHookRange.entrySec, Math.min(activeHookRange.exitSec, target));
            }
            activeSeekRef.current?.(target);
          }}
        />
      )}

      <div className="dj-section-head">
        <div>
          <h2 className="dj-section-title">Up next</h2>
          <p className="dj-section-sub">{playHookOnly ? 'Handpicked by Vispr · each song plays its hook (in/out)' : 'Handpicked by Vispr · playing full songs'}</p>
        </div>
      </div>
      {catalogSet.length > 0 ? (
        <ol ref={listRef} className="dj-track-list dj-track-list-reorder">
          {catalogSet.map((t, i) => (
            <UpNextRow
              key={t.songId}
              track={t}
              index={i}
              isCurrent={i === catalogIndex}
              playing={catalogPlaying || catalogActuallyPlaying}
              hookMode={playHookOnly}
              range={hookFor(t)}
              onPlay={() => playIndex(i, { notifyIfBlocked: true })}
              onRemove={() => removeTrackAt(i)}
              onMove={(delta) => moveTrack(i, delta)}
            />
          ))}
        </ol>
      ) : (
        <ol className="dj-track-list">
          {(activeCatalogSet?.tracks ?? []).slice(0, 12).map((t, i) => (
            <li key={`${t.songId}-${i}`} className="dj-track-card">
              <button type="button" className="dj-track-main" onClick={() => {
                if (activeCatalogSet) onSelectSet(activeCatalogSet.id);
                playFromActiveSetTrack(activeCatalogSet, t, i);
              }} aria-label={`Play ${t.title}`}>
                <span className="dj-track-index">{i + 1}</span>
                <span className="dj-track-art-wrap"><img className="dj-track-art" src={`https://i.ytimg.com/vi/${t.youtubeId}/hqdefault.jpg`} alt="" loading="lazy" /></span>
                <span className="dj-track-text">
                  <span className="dj-track-title">{t.title}</span>
                  <span className="dj-track-artist">{t.artist}</span>
                  <span className="dj-track-reason">{t.language}{t.subtype ? ` · ${t.subtype}` : ''} · {(!playHookOnly || t.playFull) ? 'full' : (() => { const r = hookFor(t); return `${r.entrySec}s–${r.exitSec}s${r.custom ? ' · custom' : ''}`; })()}</span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
      <p className="dj-footnote">Handpicked by Vispr and played via YouTube (hidden). Hook mode uses each track's in/out times for DJ-style transitions.</p>
    </div>
  );
}

interface UpNextRowProps {
  track: CuratedCatalogTrack;
  index: number;
  isCurrent: boolean;
  playing: boolean;
  hookMode: boolean;
  range: DjTrackRange;
  onPlay: () => void;
  onRemove: () => void;
  onMove: (delta: number) => void;
}

function UpNextRow({
  track,
  index,
  isCurrent,
  playing,
  hookMode,
  range,
  onPlay,
  onRemove,
  onMove,
}: UpNextRowProps): JSX.Element {
  const showHook = hookMode && !track.playFull;
  const rangeLabel = showHook
    ? `${range.entrySec}s–${range.exitSec}s${range.custom ? ' · custom' : ''}`
    : 'full';

  return (
    <li data-song-id={track.songId} className={`dj-track-card dj-upnext-item ${isCurrent ? 'is-current' : ''}`}>
      <button type="button" className="dj-track-main" onClick={onPlay} aria-label={`Play ${track.title}`}>
        <span className="dj-track-index">{isCurrent && playing ? '▶' : index + 1}</span>
        <span className="dj-track-art-wrap"><img className="dj-track-art" src={`https://i.ytimg.com/vi/${track.youtubeId}/hqdefault.jpg`} alt="" loading="lazy" /></span>
        <span className="dj-track-text">
          <span className="dj-track-title">{track.title}</span>
          <span className="dj-track-artist">{track.artist}</span>
          <span className="dj-track-reason">{track.language}{track.subtype ? ` · ${track.subtype}` : ''} · {rangeLabel}</span>
        </span>
      </button>
      <div className="dj-track-actions" aria-label={`Actions for ${track.title}`}>
        <span
          className="dj-drag-handle"
          role="button"
          tabIndex={0}
          aria-label={`Reorder ${track.title}. Drag, or press arrow up or arrow down.`}
          title="Drag to reorder"
          onKeyDown={(e) => {
            if (e.key === 'ArrowUp') { e.preventDefault(); onMove(-1); }
            else if (e.key === 'ArrowDown') { e.preventDefault(); onMove(1); }
          }}
        >
          <span className="dj-drag-grip" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
        </span>
        <button type="button" className="dj-track-action-btn danger" aria-label="Remove from queue" onClick={(e) => { e.stopPropagation(); onRemove(); }}>✕</button>
      </div>
    </li>
  );
}
