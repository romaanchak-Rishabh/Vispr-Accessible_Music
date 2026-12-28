import { useEffect, useMemo } from 'react';
import type { JSX } from 'react';
import { usePlayer } from '../store/player';
import { useLibrary } from '../store/library';
import {
  ensureAnalysis,
  getPlaybackWindow,
  getTrackAnalysis,
  isAnalysisPending,
  PLAYBACK_MODE_INFO,
  PLAYBACK_MODE_ORDER,
  type PlaybackMode,
} from '../lib/audioAnalysis';
import { MusicNoteIcon, SparklesIcon, WaveformIcon } from './Icons';

function modeIcon(mode: PlaybackMode, size: number): JSX.Element {
  if (mode === 'full') return <MusicNoteIcon size={size} />;
  if (mode === 'skip-silence') return <WaveformIcon size={size} />;
  return <SparklesIcon size={size} />;
}

export function formatClock(seconds: number): string {
  if (!isFinite(seconds) || seconds < 0) return '0:00';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

interface Props {
  trackId: string;
  light?: boolean;
  compact?: boolean;
  className?: string;
}

/**
 * Reversible playback-mode cycle: Full track → Skip silence → Hook → Full track.
 * Selecting a non-full mode starts local, non-destructive analysis if needed.
 * If analysis is unavailable, playback stays on Full track and the hint says so.
 */
export function PlayerModeControl({ trackId, light = false, compact = false, className = '' }: Props): JSX.Element {
  const mode = usePlayer((s) => s.playbackModes[trackId] ?? 'full');
  const cyclePlaybackMode = usePlayer((s) => s.cyclePlaybackMode);
  // Subscribe so the control refreshes when background analysis finishes.
  usePlayer((s) => s.analysisVersion);
  const track = useLibrary((s) => s.byId[trackId] ?? s.tracks.find((t) => t.id === trackId));
  const isYouTube = Boolean(track?.youtubeId);
  const info = PLAYBACK_MODE_INFO[mode];
  const nextMode = PLAYBACK_MODE_ORDER[(PLAYBACK_MODE_ORDER.indexOf(mode) + 1) % PLAYBACK_MODE_ORDER.length];
  const nextInfo = PLAYBACK_MODE_INFO[nextMode];

  useEffect(() => {
    if (!isYouTube && mode !== 'full' && track) void ensureAnalysis(track);
  }, [mode, track, isYouTube]);

  const hint = usePlaybackModeHint(trackId, mode);

  if (isYouTube) {
    return (
      <div className={`mode-control-wrap ${compact ? 'compact' : ''} ${light ? 'on-artwork' : ''} ${className}`}>
        <button
          type="button"
          className="mode-control mode-full"
          disabled
          aria-label="Playback modes unavailable for YouTube-backed tracks"
          title="Playback modes are available for local audio files only."
        >
          {modeIcon('full', compact ? 15 : 18)}
          <span className="mode-control-label">Full track</span>
        </button>
        {!compact && (
          <span className="mode-hint" role="status" aria-live="polite">
            Playback modes are available for local audio files only.
          </span>
        )}
      </div>
    );
  }

  return (
    <div className={`mode-control-wrap ${compact ? 'compact' : ''} ${light ? 'on-artwork' : ''} ${className}`}>
      <button
        type="button"
        className={`mode-control mode-${mode}`}
        onClick={() => cyclePlaybackMode(trackId)}
        aria-label={`Playback mode: ${info.label}. Activate to switch to ${nextInfo.label}.`}
        title={`${info.label} — ${info.description} Click to switch to ${nextInfo.label}.`}
      >
        {modeIcon(mode, compact ? 15 : 18)}
        <span className="mode-control-label">{info.label}</span>
        {!compact && <span className="mode-cycle-dots" aria-hidden="true">Cycle</span>}
      </button>
      {!compact && (
        <span className="mode-hint" role="status" aria-live="polite">
          {hint}
        </span>
      )}
    </div>
  );
}

/** Human-readable, honest explanation of what the selected mode will actually do. */
export function usePlaybackModeHint(trackId: string, mode: PlaybackMode): string {
  usePlayer((s) => s.analysisVersion);
  // Re-read cache when analysis or library changes; the hook is intentionally cheap.
  const revision = usePlayer((s) => s.analysisVersion);
  return useMemo(() => {
    void revision;
    if (mode === 'full') return PLAYBACK_MODE_INFO.full.description;
    const analysis = getTrackAnalysis(trackId);
    const pending = isAnalysisPending(trackId);
    if (pending || !analysis) {
      return mode === 'skip-silence'
        ? 'Checking this file locally for silent gaps… Full track plays meanwhile.'
        : 'Estimating a hook section on-device… Full track plays meanwhile.';
    }
    const win = getPlaybackWindow(trackId, mode);
    if (mode === 'skip-silence') {
      if (analysis.note && analysis.silences.length === 0 && analysis.duration === 0) return analysis.note;
      if (analysis.silences.length === 0) return 'No long silent gaps found — playing the full track.';
      const total = analysis.silences.reduce((n, r) => n + (r.end - r.start), 0);
      return `Local analysis: skips ${analysis.silences.length} silent gap${analysis.silences.length === 1 ? '' : 's'} (~${Math.round(total)}s). Original file is untouched.`;
    }
    if (win.fallback || !analysis.hook) {
      return analysis.note ?? 'No confident hook estimate — using Full track.';
    }
    return `Experimental on-device estimate: plays ~${Math.round(analysis.hook.end - analysis.hook.start)}s from ${formatClock(analysis.hook.start)} to ${formatClock(analysis.hook.end)} (${Math.round(analysis.hook.confidence * 100)}% heuristic confidence). Full track is restored when you cycle back.`;
  }, [trackId, mode, revision]);
}
