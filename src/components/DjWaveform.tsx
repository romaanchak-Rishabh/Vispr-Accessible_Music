import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX, KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from 'react';
import { haptic } from '../lib/haptics';

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function hashString(text: string): number {
  let hash = 2166136261;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic, song-specific visual waveform (same song always looks the same). */
function buildWaveHeights(songId: string, count = 88): number[] {
  const rnd = mulberry32(hashString(songId));
  const heights: number[] = [];
  let energy = 0.45 + rnd() * 0.3;
  const phaseOffset = rnd() * Math.PI * 2;
  for (let i = 0; i < count; i++) {
    const p = i / count;
    energy = energy * 0.62 + rnd() * 0.38;
    const arc = 0.68 + 0.32 * Math.sin(Math.PI * p);
    const pulse = 0.86 + 0.14 * Math.sin(p * Math.PI * 7 + phaseOffset);
    const burst = rnd() > 0.88 ? 0.18 : 0;
    const h = (0.2 + energy * 0.55 + rnd() * 0.24 + burst) * arc * pulse;
    heights.push(clamp(h, 0.14, 1));
  }
  return heights;
}

function fmtTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

export interface DjWaveformProps {
  songId: string;
  title: string;
  durationSec: number;
  entrySec: number;
  exitSec: number;
  hookMode: boolean;
  editable: boolean;
  isCustom: boolean;
  timeRef: { current: number };
  onCommit: (entrySec: number, exitSec: number) => void;
  onReset: () => void;
  /** Seek playback to a position in seconds (used by playhead drag / waveform click). */
  onSeek?: (sec: number) => void;
}

export function DjWaveform({
  songId,
  title,
  durationSec,
  entrySec,
  exitSec,
  hookMode,
  editable,
  isCustom,
  timeRef,
  onCommit,
  onReset,
  onSeek,
}: DjWaveformProps): JSX.Element {
  const duration = Math.max(2, Math.round(durationSec || 0));
  const minGap = Math.min(5, Math.max(1, Math.floor(duration / 3)));
  const heights = useMemo(() => buildWaveHeights(songId), [songId]);

  const initial = (): { entry: number; exit: number } => {
    const en = clamp(Math.round(entrySec), 0, duration - 1);
    return { entry: en, exit: clamp(Math.round(exitSec), en + 1, duration) };
  };
  const [draft, setDraft] = useState(initial);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const [dragging, setDragging] = useState<'in' | 'out' | 'seek' | null>(null);
  const dragRef = useRef<'in' | 'out' | 'seek' | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const playheadRef = useRef<HTMLDivElement | null>(null);
  const timeLabelRef = useRef<HTMLSpanElement | null>(null);
  const seekDraggingRef = useRef(false);

  // Follow prop values (mode changes, reset, or saved hook loading).
  useEffect(() => {
    const en = clamp(Math.round(entrySec), 0, duration - 1);
    const next = { entry: en, exit: clamp(Math.round(exitSec), en + 1, duration) };
    draftRef.current = next;
    setDraft(next);
  }, [entrySec, exitSec, duration, songId]);

  // Move the playhead smoothly without re-rendering the queue.
  useEffect(() => {
    let raf = 0;
    let lastLabel = '';
    const loop = (): void => {
      raf = window.requestAnimationFrame(loop);
      if (seekDraggingRef.current) return; // don't fight manual seek drag
      const current = clamp(Number(timeRef.current) || 0, 0, duration);
      const displayTime = hookMode ? Math.max(current, draftRef.current.entry) : current;
      const pct = clamp((displayTime / duration) * 100, 0, 100);
      if (playheadRef.current) playheadRef.current.style.left = `${pct}%`;
      const label = `${fmtTime(current)} / ${fmtTime(duration)}`;
      if (lastLabel !== label && timeLabelRef.current) {
        timeLabelRef.current.textContent = label;
        lastLabel = label;
      }
    };
    raf = window.requestAnimationFrame(loop);
    return () => window.cancelAnimationFrame(raf);
  }, [duration, hookMode, timeRef]);

  const inPct = hookMode ? clamp((draft.entry / duration) * 100, 0, 100) : 0;
  const outPct = hookMode ? clamp((draft.exit / duration) * 100, 0, 100) : 100;
  const rangeWidth = Math.max(0, outPct - inPct);

  const secFromClientX = (clientX: number): number => {
    const el = stageRef.current;
    if (!el) return draftRef.current.entry;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return 0;
    return Math.round(clamp((clientX - rect.left) / rect.width, 0, 1) * duration);
  };

  const seekToClientX = (clientX: number): void => {
    if (!onSeek) return;
    const el = stageRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0) return;
    const sec = clamp(((clientX - rect.left) / rect.width) * duration, 0, duration);
    const pct = clamp((sec / duration) * 100, 0, 100);
    if (playheadRef.current) playheadRef.current.style.left = `${pct}%`;
    if (timeLabelRef.current) timeLabelRef.current.textContent = `${fmtTime(sec)} / ${fmtTime(duration)}`;
    timeRef.current = sec;
    onSeek(sec);
  };

  const nextRange = (which: 'in' | 'out', sec: number): { entry: number; exit: number } => {
    const base = draftRef.current;
    if (which === 'in') {
      return { entry: clamp(sec, 0, Math.max(0, base.exit - minGap)), exit: base.exit };
    }
    return { entry: base.entry, exit: clamp(sec, Math.min(duration, base.entry + minGap), duration) };
  };

  const applyDraft = (next: { entry: number; exit: number }): void => {
    const current = draftRef.current;
    if (next.entry === current.entry && next.exit === current.exit) return;
    draftRef.current = next;
    setDraft(next);
  };

  const commitIfChanged = (): void => {
    const final = draftRef.current;
    if (Math.round(entrySec) !== final.entry || Math.round(exitSec) !== final.exit) {
      onCommit(final.entry, final.exit);
    }
  };

  const beginDrag = (which: 'in' | 'out', e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!editable) return;
    e.preventDefault();
    e.stopPropagation();
    dragRef.current = which;
    setDragging(which);
    haptic('light');
    try { e.currentTarget.focus?.(); } catch {}
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch {}
  };

  const beginSeek = (e: ReactPointerEvent<HTMLDivElement>): void => {
    if (!onSeek) return;
    if (dragRef.current === 'in' || dragRef.current === 'out') return;
    e.preventDefault();
    dragRef.current = 'seek';
    setDragging('seek');
    seekDraggingRef.current = true;
    haptic('light');
    try { e.currentTarget.setPointerCapture?.(e.pointerId); } catch {}
    seekToClientX(e.clientX);
  };

  const moveDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const which = dragRef.current;
    if (!which) return;
    if (which === 'seek') {
      seekToClientX(e.clientX);
      return;
    }
    applyDraft(nextRange(which, secFromClientX(e.clientX)));
  };

  const endDrag = (e: ReactPointerEvent<HTMLDivElement>): void => {
    const which = dragRef.current;
    if (!which) return;
    dragRef.current = null;
    setDragging(null);
    try { e.currentTarget.releasePointerCapture?.(e.pointerId); } catch {}
    if (which === 'seek') {
      seekDraggingRef.current = false;
      // final seek at release position
      seekToClientX(e.clientX);
      haptic('light');
      return;
    }
    commitIfChanged();
    haptic('medium');
  };

  const cancelDrag = (): void => {
    const which = dragRef.current;
    if (!which) return;
    dragRef.current = null;
    setDragging(null);
    if (which === 'seek') {
      seekDraggingRef.current = false;
      return;
    }
    const reset = initial();
    draftRef.current = reset;
    setDraft(reset);
  };

  const keyDown = (which: 'in' | 'out') => (e: ReactKeyboardEvent<HTMLDivElement>): void => {
    if (!editable) return;
    const current = draftRef.current;
    const step = e.shiftKey ? 5 : 1;
    let sec = which === 'in' ? current.entry : current.exit;
    if (e.key === 'ArrowLeft') sec -= step;
    else if (e.key === 'ArrowRight') sec += step;
    else if (e.key === 'Home') sec = which === 'in' ? 0 : Math.min(duration, current.entry + minGap);
    else if (e.key === 'End') sec = which === 'in' ? Math.max(0, current.exit - minGap) : duration;
    else return;
    e.preventDefault();
    applyDraft(nextRange(which, sec));
    commitIfChanged();
    haptic('light');
  };

  const renderBars = (active: boolean): JSX.Element[] =>
    heights.map((h, i) => (
      <span
        key={i}
        className={active ? 'dj-wave-bar is-active' : 'dj-wave-bar'}
        style={{ height: `${Math.round(h * 100)}%` }}
      />
    ));

  return (
    <section className="dj-wave-panel" aria-label={`${title} waveform`}>
      <div className="dj-wave-head">
        <div className="dj-wave-range">
          {hookMode ? (
            <>
              <span className="dj-wave-tag">IN</span> <strong>{fmtTime(draft.entry)}</strong>
              <span className="dj-wave-sep">·</span>
              <span className="dj-wave-tag">OUT</span> <strong>{fmtTime(draft.exit)}</strong>
            </>
          ) : (
            <>
              <span className="dj-wave-tag">FULL SONG</span> <strong>{fmtTime(duration)}</strong>
            </>
          )}
          {editable && isCustom && (
            <>
              <span className="dj-wave-saved">Custom</span>
              <button type="button" className="dj-wave-reset" onClick={() => { haptic('medium'); onReset(); }} aria-label={`Reset hook for ${title}`}>
                Reset
              </button>
            </>
          )}
        </div>
        <span className="dj-wave-time" ref={timeLabelRef}>0:00 / {fmtTime(duration)}</span>
      </div>

      <div
        className={`dj-wave-stage ${onSeek ? 'is-seekable' : ''}`}
        ref={stageRef}
        onPointerDown={beginSeek}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={cancelDrag}
        onLostPointerCapture={endDrag}
      >
        <div className="dj-wave-bars" aria-hidden="true">{renderBars(false)}</div>
        <div
          className="dj-wave-hook-fill"
          style={{ left: `${inPct}%`, width: `${rangeWidth}%` }}
          aria-hidden="true"
        />
        <div
          className="dj-wave-bars dj-wave-bars-active"
          style={{ clipPath: `inset(0 ${Math.max(0, 100 - outPct)}% 0 ${Math.max(0, inPct)}%)` }}
          aria-hidden="true"
        >
          {renderBars(true)}
        </div>
        <div className="dj-wave-playhead" ref={playheadRef} aria-hidden="true">
          <span className="dj-wave-playhead-line" />
        </div>
        {editable && (
          <>
            <div
              className={`dj-wave-handle dj-wave-handle-in ${dragging === 'in' ? 'is-dragging' : ''}`}
              style={{ left: `${inPct}%` }}
              role="slider"
              tabIndex={0}
              aria-label="Hook in point"
              aria-orientation="horizontal"
              aria-valuemin={0}
              aria-valuemax={Math.max(0, Math.floor(draft.exit - minGap))}
              aria-valuenow={Math.round(draft.entry)}
              aria-valuetext={fmtTime(draft.entry)}
              title="Drag to adjust hook in"
              onPointerDown={(e) => beginDrag('in', e)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
              onLostPointerCapture={endDrag}
              onKeyDown={keyDown('in')}
            />
            <div
              className={`dj-wave-handle dj-wave-handle-out ${dragging === 'out' ? 'is-dragging' : ''}`}
              style={{ left: `${outPct}%` }}
              role="slider"
              tabIndex={0}
              aria-label="Hook out point"
              aria-orientation="horizontal"
              aria-valuemin={Math.min(duration, Math.ceil(draft.entry + minGap))}
              aria-valuemax={duration}
              aria-valuenow={Math.round(draft.exit)}
              aria-valuetext={fmtTime(draft.exit)}
              title="Drag to adjust hook out"
              onPointerDown={(e) => beginDrag('out', e)}
              onPointerMove={moveDrag}
              onPointerUp={endDrag}
              onPointerCancel={cancelDrag}
              onLostPointerCapture={endDrag}
              onKeyDown={keyDown('out')}
            />
            <div
              className="dj-wave-playhead-drag-preview"
              style={{
                left: `${inPct}%`,
                width: `${rangeWidth}%`,
              }}
              aria-hidden="true"
            />
          </>
        )}
      </div>

      {(editable || onSeek) && (
        <p className="dj-wave-hint">
          {editable
            ? 'Drag the white bar or tap anywhere on the waveform to seek. Drag IN/OUT to edit the hook (saved automatically).'
            : 'Drag the white bar or tap anywhere on the waveform to seek.'}
        </p>
      )}
    </section>
  );
}
