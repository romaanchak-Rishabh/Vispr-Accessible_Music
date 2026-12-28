import { useEffect } from 'react';
import { usePlayer } from '../store/player';
import { useLibrary } from '../store/library';
import type { Track } from '../types';
import { getPlaybackWindow, type PlaybackMode } from '../lib/audioAnalysis';
import { resolvePlaySource, track as trackEvent, trackInfo } from '../lib/analytics';

const FADE_MS = 2000;

/**
 * Dual-element audio engine.
 * - One element is "active" (slot cur); the other is used to pre-start the next
 *   track during a crossfade, so the two overlap smoothly with no silence gap.
 */
export function registerMediaSession(track: Track): void {
  if (!('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: track.artwork ? [{ src: track.artwork, sizes: '512x512', type: 'image/jpeg' }] : []
    });
  } catch {
    /* ignore */
  }
}

export function useAudioEngine(): void {
  useEffect(() => {
    if ('audioSession' in navigator) {
      try { (navigator as any).audioSession.type = 'playback'; } catch { /* ignore */ }
    }

    const silentEl = new Audio();
    silentEl.loop = true;
    silentEl.volume = 0;
    silentEl.src = 'data:audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEARKwAAIhYAQACABAAZGF0YQAAAAA=';

    const els: [HTMLAudioElement, HTMLAudioElement] = [new Audio(), new Audio()];
    els.forEach((a) => { a.preload = 'auto'; });

    silentEl.play().catch(() => { /* ignore */ });

    // iOS/iPadOS ignores HTMLMediaElement.volume (read-only for media playback),
    // so the on-screen volume slider has no audible effect there. When volume is
    // lowered on those platforms, route both audio elements through a Web Audio
    // gain stage. At full volume, and on other platforms, keep the direct,
    // cheaper element path (and native background playback behaviour).
    const ua = navigator.userAgent || '';
    const isIOS =
      /iP(hone|ad|od)/i.test(ua) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    let audioCtx: AudioContext | null = null;
    let slotGains: [GainNode, GainNode] | null = null;
    let gainGraphFailed = !isIOS;

    const initGainGraph = (): boolean => {
      if (slotGains) return true;
      if (gainGraphFailed) return false;
      const AudioCtxCtor =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtxCtor) {
        gainGraphFailed = true;
        return false;
      }
      try {
        const ctx = new AudioCtxCtor();
        const g0 = ctx.createGain();
        const g1 = ctx.createGain();
        const s0 = ctx.createMediaElementSource(els[0]);
        const s1 = ctx.createMediaElementSource(els[1]);
        const initial = Math.max(0, Math.min(1, usePlayer.getState().volume));
        g0.gain.value = initial;
        g1.gain.value = initial;
        s0.connect(g0);
        g0.connect(ctx.destination);
        s1.connect(g1);
        g1.connect(ctx.destination);
        // The gain nodes now own the volume; keep the elements themselves open.
        els.forEach((a) => { try { a.volume = 1; } catch { /* read-only on iOS */ } });
        audioCtx = ctx;
        slotGains = [g0, g1];
        return true;
      } catch (err) {
        console.warn('[audio] Web Audio volume graph unavailable; using element volume', err);
        gainGraphFailed = true;
        return false;
      }
    };

    const resumeAudioContext = (): void => {
      // iOS only allows an AudioContext to start/resume from a user gesture.
      if (audioCtx && audioCtx.state !== 'running' && audioCtx.state !== 'closed') {
        void audioCtx.resume().catch(() => { /* ignore */ });
      }
    };
    const onUserGesture = (): void => resumeAudioContext();
    window.addEventListener('pointerdown', onUserGesture, true);
    window.addEventListener('touchstart', onUserGesture, true);
    window.addEventListener('keydown', onUserGesture, true);
    window.addEventListener('click', onUserGesture, true);

    const applySlotVol = (slot: number, v: number): void => {
      const clamped = Math.max(0, Math.min(1, v));
      const el = els[slot];
      if (!slotGains && !gainGraphFailed && clamped < 1) {
        initGainGraph();
        resumeAudioContext();
      }
      if (slotGains) {
        try { slotGains[slot].gain.value = clamped; } catch { /* ignore */ }
        try { el.volume = 1; } catch { /* read-only on iOS */ }
      } else {
        try { el.volume = clamped; } catch { /* read-only on iOS */ }
      }
      // muted is honoured on iOS even when volume is read-only, so volume 0
      // always silences playback even if Web Audio is unavailable.
      el.muted = clamped <= 0;
    };

    // Play with background-safe retry. Browsers may reject play() when the
    // tab is hidden; setTimeout still fires in background so we retry there.
    const pendingRetries: ReturnType<typeof setTimeout>[] = [];
    const safePlay = (a: HTMLAudioElement): void => {
      const attempt = (n: number): void => {
        if (!a.src) return;
        if (!usePlayer.getState().isPlaying) return;
        if (a !== els[cur] && !(fading && a === els[cur === 0 ? 1 : 0])) return;
        resumeAudioContext();
        a.play().catch(() => {
          if (n < 5) {
            const t = setTimeout(() => attempt(n + 1), 500 * (n + 1));
            pendingRetries.push(t);
          }
        });
      };
      attempt(0);
    };
    const clearPendingRetries = (): void => {
      pendingRetries.forEach(clearTimeout);
      pendingRetries.length = 0;
    };

    const urls: (string | null)[] = [null, null];
    const loadedFor: (string | null)[] = [null, null];
    let cur = 0;
    let lastNonce = -1;
    let lastQueueId: string | null = usePlayer.getState().queue[usePlayer.getState().index]?.id ?? null;
    let lastPlaying = usePlayer.getState().isPlaying;

    // listen-time tracking
    let lastListenTrackId: string | null = null;
    let lastListenTrack: Track | null = null;
    let lastListenTime = 0;
    let listenAccumulator = 0;
    let progressAccumulator = 0;
    const FLUSH_INTERVAL_MS = 5000;

    const emitComplete = (track: Track, positionSec: number, trigger: 'ended' | 'crossfade'): void => {
      const dur = track.duration && track.duration > 0 ? track.duration : positionSec;
      const st = usePlayer.getState();
      trackEvent('track_complete', {
        ...trackInfo(track),
        trigger,
        position_seconds: Math.round(positionSec),
        duration_seconds: Math.round(dur),
        percent_played: 100,
        context_name: st.contextName ?? undefined,
        context_type: resolvePlaySource(undefined, st.contextName),
      });
    };

    const flushListenTime = (): void => {
      if (listenAccumulator > 0 && lastListenTrackId) {
        const secs = Math.round(listenAccumulator);
        usePlayer.getState().addListenSeconds(lastListenTrackId, secs);
        // Also stamp the seconds onto the matching recentlyPlayed entry so
        // stats can use real listen time even before the listenTime map has data.
        const st = usePlayer.getState();
        const idx = st.recentlyPlayed.findIndex((e) => e.track.id === lastListenTrackId);
        if (idx !== -1) {
          const updated = [...st.recentlyPlayed];
          updated[idx] = {
            ...updated[idx],
            listenedSeconds: (updated[idx].listenedSeconds ?? 0) + secs
          };
          usePlayer.setState({ recentlyPlayed: updated });
        }
        progressAccumulator += secs;
        if (progressAccumulator >= 30 && lastListenTrack) {
          trackEvent('listen_progress', {
            ...trackInfo(lastListenTrack),
            listened_seconds: progressAccumulator,
            position_seconds: Math.round(lastListenTime),
            duration_seconds: Math.round(usePlayer.getState().duration || lastListenTrack.duration || 0),
            context_name: st.contextName ?? undefined,
            context_type: resolvePlaySource(undefined, st.contextName),
          });
          progressAccumulator = 0;
        }
        listenAccumulator = 0;
      }
    };
    const listenFlushInterval = setInterval(flushListenTime, FLUSH_INTERVAL_MS);

    // crossfade state
    let fading = false;
    let fadeRaf = 0;
    let fadeTargetId: string | null = null;

    // Guard against double-advance: after a crossfade swap or track advance,
    // set this flag so onTimeUpdate/onEnded skip the end-of-track logic on
    // the element that was just made active.
    let justAdvanced = false;
    // Track id for which we already triggered end-of-track advancing, so a
    // stale/duplicate ended or timeupdate event can't skip the next track or
    // leave the player stuck. Reset when a seek or track load happens.
    let endHandledFor: string | null = null;
    // Start offsets (hook mode) waiting for the element's metadata.
    const pendingStart: (number | null)[] = [null, null];
    let lastModeSignature = '';

    const modeFor = (trackId: string): PlaybackMode => usePlayer.getState().playbackModes[trackId] ?? 'full';
    const windowFor = (trackId: string) => getPlaybackWindow(trackId, modeFor(trackId));

    const applyPendingStart = (a: HTMLAudioElement, slot: number): void => {
      const target = pendingStart[slot];
      if (target == null) return;
      if (a.readyState < 1) return;
      try {
        if (target > 0) a.currentTime = target;
      } catch { /* metadata not ready yet */ }
      pendingStart[slot] = null;
      if (slot === cur) usePlayer.getState().setCurrentTime(target);
    };

    const revokeSlot = (slot: number): void => {
      if (urls[slot]) {
        URL.revokeObjectURL(urls[slot]!);
        urls[slot] = null;
      }
    };

    const durationFor = (a: HTMLAudioElement, overrideTrack?: Track): number => {
      const d = a.duration;
      const t = overrideTrack ?? usePlayer.getState().queue[usePlayer.getState().index];
      const known = typeof t?.duration === 'number' && isFinite(t.duration) && t.duration > 0 ? t.duration : 0;
      if (known > 0) {
        const saned = isFinite(d) && d > 0 ? d : 0;
        if (!saned) return known;
        const ratio = saned / known;
        if (ratio > 0.8 && ratio < 1.25) return saned;
        return known;
      }
      const saned = isFinite(d) && d > 0 ? d : 0;
      return saned > 0 ? saned : 0;
    };

    const applyVol = (v: number): void => {
      applySlotVol(cur, v);
    };

    const syncPositionState = (): void => {
      const a = els[cur];
      const dur = durationFor(a);
      if (!('mediaSession' in navigator) || !dur) return;
      try {
        navigator.mediaSession.setPositionState({
          duration: dur,
          playbackRate: a.playbackRate,
          position: Math.max(0, Math.min(a.currentTime, dur))
        });
      } catch { /* unsupported */ }
    };

    const abortFade = (): void => {
      if (!fading) return;
      cancelAnimationFrame(fadeRaf);
      const other = els[cur === 0 ? 1 : 0];
      other.pause();
      applyVol(usePlayer.getState().volume);
      fading = false;
      fadeTargetId = null;
    };

    // -- Event handlers (registered as named references so they can be removed) --

    const onLoadedMeta = (e: Event): void => {
      const el = e.currentTarget as HTMLAudioElement;
      const slot = el === els[0] ? 0 : 1;
      applyPendingStart(el, slot);
      if (el !== els[cur]) return;
      usePlayer.getState().setDuration(durationFor(els[cur]));
      syncPositionState();
      // Clear the duration fallback timeout for this element
      const tid = durationFallbackTimeouts.get(e.currentTarget as HTMLAudioElement);
      if (tid !== undefined) { clearTimeout(tid); durationFallbackTimeouts.delete(e.currentTarget as HTMLAudioElement); }
    };

    const onLoaded = (e: Event): void => {
      const el = e.currentTarget as HTMLAudioElement;
      const slot = el === els[0] ? 0 : 1;
      applyPendingStart(el, slot);
      if (el !== els[cur]) return;
      usePlayer.getState().setDuration(durationFor(els[cur]));
      syncPositionState();
    };

    const handleTrackEnd = (a: HTMLAudioElement, fromEnded: boolean): boolean => {
      if (a !== els[cur]) return false;
      if (fading) return false;
      if (fromEnded && justAdvanced) return false;
      const st = usePlayer.getState();
      const currentId = st.queue[st.index]?.id ?? null;
      if (!currentId || !st.isPlaying) return false;
      // Ignore a late ended/timeupdate event from the track we already left.
      if (loadedFor[cur] !== currentId) return false;
      if (endHandledFor === currentId) return false;
      endHandledFor = currentId;
      a.pause();
      flushListenTime();
      const finished = st.queue[st.index];
      if (finished) emitComplete(finished, durationFor(a), 'ended');
      st.next(true);
      return true;
    };

    const onEnded = (e: Event): void => {
      const a = e.currentTarget as HTMLAudioElement;
      if (a !== els[cur]) return;
      if (!a.ended) return;
      handleTrackEnd(a, true);
    };

    const onTimeUpdate = (e: Event): void => {
      const a = e.currentTarget as HTMLAudioElement;
      if (a !== els[cur]) return;
      const st = usePlayer.getState();

      if (justAdvanced) {
        justAdvanced = false;
        const nowTrack = st.queue[st.index] ?? null;
        lastListenTrackId = nowTrack?.id ?? null;
        lastListenTrack = nowTrack;
        lastListenTime = a.currentTime;
        listenAccumulator = 0;
        progressAccumulator = 0;
        return;
      }

      // Track listen seconds (forward progress only, ignore seeks)
      const currentTrackId = st.queue[st.index]?.id ?? null;
      if (currentTrackId && st.isPlaying) {
        if (lastListenTrackId !== currentTrackId) {
          flushListenTime();
          lastListenTrackId = currentTrackId;
          lastListenTrack = st.queue[st.index] ?? null;
          lastListenTime = a.currentTime;
          listenAccumulator = 0;
          progressAccumulator = 0;
        } else if (a.currentTime > lastListenTime && a.currentTime - lastListenTime < 3) {
          listenAccumulator += a.currentTime - lastListenTime;
        }
        lastListenTime = a.currentTime;
      }

      if (!st.seekTo) {
        const dur = durationFor(a);
        const activeId = st.queue[st.index]?.id ?? null;
        const mode = activeId ? modeFor(activeId) : 'full';
        const win = activeId ? windowFor(activeId) : { start: 0, end: null, fallback: false, analysis: null };

        // Skip-silence: jump over locally detected silent gaps (non-destructive).
        if (mode === 'skip-silence' && win.analysis) {
          const region = win.analysis.silences.find((r) => a.currentTime >= r.start - 0.02 && a.currentTime < r.end - 0.08);
          if (region) {
            try { a.currentTime = region.end; } catch { /* ignore */ }
            lastListenTime = region.end;
            st.setCurrentTime(Math.min(region.end, dur || region.end));
            return;
          }
        }

        // Hook mode / skip-silence may define an earlier end boundary than the file.
        const endAt = win.end != null && win.end > 0 ? Math.min(dur > 0 ? dur : win.end, win.end) : dur;
        if (endAt > 0) {
          if (a.currentTime >= endAt - 0.15 && a.currentTime < endAt) {
            try { a.currentTime = endAt; } catch { /* ignore */ }
          } else if (a.currentTime >= endAt && !fading) {
            const currentId = st.queue[st.index]?.id ?? null;
            const atEnd = currentId && loadedFor[cur] === currentId;
            if (handleTrackEnd(a, false)) {
              st.setCurrentTime(endAt);
            }
            if (atEnd) return;
          }
        }
        const t = dur > 0 ? Math.min(a.currentTime, dur) : a.currentTime;
        st.setCurrentTime(t);
      }
      syncPositionState();
      maybeStartFade(a);
    };

    const onError = (e: Event): void => {
      const a = e.currentTarget as HTMLAudioElement;
      if (a !== els[cur]) return;
      const failedId = loadedFor[cur];
      console.warn('[audio] media error:', a.error?.code, a.error?.message);
      const st = usePlayer.getState();
      if ((st.queue[st.index]?.id ?? null) !== failedId) return;
      st.setPlaybackError('This track could not be played. The file may be missing or in an unsupported format.');
      st.pause();
    };

    const onPlaying = (): void => {
      registerMediaHandlers();
    };

    // Fallback: fetch duration after a delay if loadedmetadata doesn't fire
    const durationFallbackTimeouts: Map<HTMLAudioElement, number> = new Map();
    const scheduleDurationFallback = (a: HTMLAudioElement): void => {
      if (durationFallbackTimeouts.has(a)) return;
      const timeout = window.setTimeout(() => {
        if (a.duration && isFinite(a.duration) && a.duration > 0) {
          usePlayer.getState().setDuration(a.duration);
          syncPositionState();
        }
        durationFallbackTimeouts.delete(a);
      }, 3000);
      durationFallbackTimeouts.set(a, timeout);
    };

    els.forEach((a) => {
      a.addEventListener('loadedmetadata', onLoadedMeta);
      a.addEventListener('loadeddata', onLoaded);
      a.addEventListener('durationchange', onLoaded);
      a.addEventListener('ended', onEnded);
      a.addEventListener('timeupdate', onTimeUpdate);
      a.addEventListener('error', onError);
      a.addEventListener('playing', onPlaying);
      scheduleDurationFallback(a);
    });

    // -- Crossfade --

    const startFade = async (nextTrack: Track): Promise<void> => {
      fading = true;
      fadeTargetId = nextTrack.id;
      const slot = cur === 0 ? 1 : 0;
      const other = els[slot];
      try {
        const file = await useLibrary.getState().resolveFile(nextTrack.id);
        if (!file || !fading) {
          fading = false;
          fadeTargetId = null;
          return;
        }
        revokeSlot(slot);
        urls[slot] = URL.createObjectURL(file);
        other.src = urls[slot]!;
        applySlotVol(slot, 0);
        loadedFor[slot] = nextTrack.id;
        registerMediaSession(nextTrack);
        usePlayer.getState().setDuration(nextTrack.duration || 0);
        const nextWindow = windowFor(nextTrack.id);
        pendingStart[slot] = nextWindow.start > 0 ? nextWindow.start : null;
        other.load();
        applyPendingStart(other, slot);
        safePlay(other);
      } catch {
        console.warn('[audio] crossfade start failed');
        fading = false;
        fadeTargetId = null;
        return;
      }

      const t0 = performance.now();
      const step = (t: number): void => {
        if (!fading || fadeTargetId !== nextTrack.id) return;
        const k = Math.min(1, (t - t0) / FADE_MS);
        const v = usePlayer.getState().volume;
        applySlotVol(slot, v * k);
        applySlotVol(cur, v * (1 - k));
        if (k < 1) {
          fadeRaf = requestAnimationFrame(step);
          return;
        }
        // swap roles
        const oldEl = els[cur];
        flushListenTime();
        const finished = usePlayer.getState().queue[usePlayer.getState().index];
        oldEl.pause();
        loadedFor[cur] = null;
        revokeSlot(cur);
        cur = slot;
        loadedFor[cur] = nextTrack.id;
        lastQueueId = nextTrack.id;
        applyVol(usePlayer.getState().volume);
        fading = false;
        fadeTargetId = null;
        justAdvanced = true;
        if (finished) emitComplete(finished, Math.min(oldEl.currentTime || FADE_MS / 1000, durationFor(oldEl, finished)), 'crossfade');
        usePlayer.getState().next(true);
      };
      fadeRaf = requestAnimationFrame(step);
    };

    const maybeStartFade = (a: HTMLAudioElement): void => {
      if (fading) return;
      const st = usePlayer.getState();
      if (!st.crossfade || !st.isPlaying || st.repeat === 'one') return;
      const dur = durationFor(a);
      if (!dur) return;
      const current = st.queue[st.index];
      const currentId = current?.id;
      if (current?.youtubeId) return;
      const curWindow = currentId ? windowFor(currentId) : null;
      const endAt = curWindow?.end != null && curWindow.end > 0 ? Math.min(dur, curWindow.end) : dur;
      const remaining = endAt - a.currentTime;
      if (remaining > FADE_MS / 1000 + 0.15 || dur < (FADE_MS * 2.5) / 1000) return;
      const hasNext = st.index < st.queue.length - 1 || st.repeat === 'all';
      if (!hasNext) return;
      const nextIndex = st.index < st.queue.length - 1 ? st.index + 1 : 0;
      const nextTrack = st.queue[nextIndex];
      if (!nextTrack || nextTrack.youtubeId) return;
      void startFade(nextTrack);
    };

    // -- Playback check --

    const checking = { busy: false, rerun: false };
    const resolveRetries = new Map<string, number>();
    const check = async (): Promise<void> => {
      if (checking.busy) { checking.rerun = true; return; }
      checking.busy = true;
      try {
        await runCheck();
      } finally {
        checking.busy = false;
        if (checking.rerun) { checking.rerun = false; void check(); }
      }
    };

    const runCheck = async (): Promise<void> => {
      try {
        const st = usePlayer.getState();
        const currentTrack = st.queue[st.index];
        const isYouTube = Boolean(currentTrack?.youtubeId);

        // YouTube-backed tracks are played by the visible YouTube host, not local audio.
        if (isYouTube) {
          abortFade();
          clearPendingRetries();
          if (st.seekTo) {
            // Host consumes seek requests for YT tracks.
            lastNonce = st.seekTo.nonce;
          }
          if (loadedFor[cur] || urls[cur] || els[cur].src) {
            try { els[cur].pause(); } catch {}
            els[cur].removeAttribute('src');
            try { els[cur].load(); } catch {}
            revokeSlot(cur);
            loadedFor[cur] = null;
          }
          const other = els[cur === 0 ? 1 : 0];
          if (!other.paused) { try { other.pause(); } catch {} }
          if ('mediaSession' in navigator) {
            try { navigator.mediaSession.playbackState = st.isPlaying ? 'playing' : 'paused'; } catch { /* ignore */ }
          }
          return;
        }

        if (fading && (!st.isPlaying || st.seekTo || (st.queue[st.index]?.id ?? null) !== fadeTargetId)) {
          abortFade();
        }

        // apply pending seek
        if (st.seekTo && st.seekTo.nonce !== lastNonce) {
          lastNonce = st.seekTo.nonce;
          endHandledFor = null;
          if (isFinite(st.seekTo.time)) {
            try { els[cur].currentTime = st.seekTo.time; } catch { /* not loaded yet */ }
          }
          usePlayer.setState({ currentTime: st.seekTo?.time ?? st.currentTime, seekTo: null });
          return;
        }

        const track = st.queue[st.index];
        const trackId = track?.id ?? null;

        // When mode/analysis changes for the currently loaded track, nudge to the
        // mode start only if we're still near the start (don't fight manual seeks).
        if (track && trackId && loadedFor[cur] === trackId && !fading) {
          const mode = st.playbackModes[track.id] ?? 'full';
          const a = els[cur];
          const range = windowFor(track.id);
          if (mode !== 'full' && range.start > 0 && a.currentTime < Math.min(10, range.start) + 0.5) {
            try { if (Math.abs(a.currentTime - range.start) > 0.75) a.currentTime = range.start; } catch { /* */ }
          }
        }

        if (trackId !== loadedFor[cur] && track) {
          const file = await useLibrary.getState().resolveFile(track.id);
          // Re-read state — track may have changed during await
          const freshSt = usePlayer.getState();
          if (freshSt.queue[freshSt.index]?.id !== trackId) return;
          if (file && !fading) {
            usePlayer.getState().setPlaybackError(null);
            revokeSlot(cur);
            urls[cur] = URL.createObjectURL(file);
            els[cur].src = urls[cur]!;
            loadedFor[cur] = trackId;
            endHandledFor = null;
            resolveRetries.delete(track.id);
            registerMediaSession(track);
            usePlayer.getState().setDuration(track.duration || 0);
            const trackWindow = windowFor(trackId);
            pendingStart[cur] = trackWindow.start > 0 ? trackWindow.start : null;
            els[cur].load();
            applyPendingStart(els[cur], cur);
          } else if (!file) {
            console.warn('[audio] could not resolve file for track:', track.id, track.title);
            const attempts = (resolveRetries.get(track.id) ?? 0) + 1;
            resolveRetries.set(track.id, attempts);
            if (attempts <= 3) {
              setTimeout(() => { void check(); }, 800 * attempts);
            } else {
              usePlayer.getState().setPlaybackError('Audio file not found. Reconnect the music folder or import the track again.');
              usePlayer.getState().pause();
            }
          }
        }

        const nowSt = usePlayer.getState();
        const nowTrack = nowSt.queue[nowSt.index];
        const nowId = nowTrack?.id ?? null;

        // React to playback-mode or local-analysis updates without reloading.
        const modeSignature = nowId
          ? `${nowId}:${nowSt.playbackModes[nowId] ?? 'full'}:${nowSt.analysisVersion}`
          : '';
        if (modeSignature !== lastModeSignature) {
          lastModeSignature = modeSignature;
          if (nowId && nowTrack && loadedFor[cur] === nowId && !fading) {
            const w = windowFor(nowId);
            if (w.end != null && w.start > 0) {
              const at = els[cur].currentTime;
              if (at < w.start - 0.4 || at >= w.end - 0.25) {
                try { els[cur].currentTime = w.start; } catch { /* ignore */ }
                nowSt.setCurrentTime(w.start);
                lastListenTime = w.start;
              }
            }
          }
        }

        const playState = nowSt.isPlaying && !!nowTrack;
        if (playState !== lastPlaying || (nowId !== lastQueueId && nowTrack)) {
          lastPlaying = playState;
          lastQueueId = nowId;
          if (playState) {
            applyVol(nowSt.volume);
            clearPendingRetries();
            safePlay(els[cur]);
          } else {
            clearPendingRetries();
            els[cur].pause();
          }
        }

        // Recovery: state says playing but the active element is paused (e.g.
        // repeat-one restart, play() aborted by load(), or browser paused it).
        if (playState && !fading && loadedFor[cur] === nowId && els[cur].paused) {
          applyVol(nowSt.volume);
          clearPendingRetries();
          safePlay(els[cur]);
        }

        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = playState ? 'playing' : 'paused';
        }
      } catch (err) {
        console.warn('[audio] check error:', err);
      }
    };

    void check();

    // Watchdog: recover from missed ended events or a paused element while
    // player state still says playing (auto-advance stalls).
    let lastKick = 0;
    const watchdog = setInterval(() => {
      const st = usePlayer.getState();
      if (!st.isPlaying || fading) return;
      const track = st.queue[st.index];
      const trackId = track?.id ?? null;
      if (!track || !trackId || loadedFor[cur] !== trackId) return;
      const a = els[cur];
      if (a.ended) {
        handleTrackEnd(a, false);
        return;
      }
      if (a.paused) {
        const now = Date.now();
        if (now - lastKick < 1500) return;
        lastKick = now;
        applyVol(st.volume);
        clearPendingRetries();
        safePlay(a);
      }
    }, 1000);

    const unsub = usePlayer.subscribe((state, prev) => {
      if (state.volume !== prev.volume && !fading) applyVol(state.volume);
      const significant =
        state.queue !== prev.queue ||
        state.index !== prev.index ||
        state.isPlaying !== prev.isPlaying ||
        state.seekTo?.nonce !== prev.seekTo?.nonce ||
        state.playbackModes !== prev.playbackModes ||
        state.analysisVersion !== prev.analysisVersion;
      if (significant) void check();
    });

    // Media session action handlers (lock screen / notification controls)
    const registerMediaHandlers = (): void => {
      if (!('mediaSession' in navigator)) return;
      const ms = navigator.mediaSession;
      const setHandler = (action: MediaSessionAction, fn: MediaSessionActionHandler): void => {
        try { ms.setActionHandler(action, fn); } catch { /* unsupported */ }
      };
      setHandler('play', () => {
        silentEl.play().catch(() => { /* ignore */ });
        usePlayer.getState().resume();
      });
      setHandler('pause', () => usePlayer.getState().pause());
      setHandler('stop', () => usePlayer.getState().pause());
      setHandler('nexttrack', () => usePlayer.getState().next(false));
      setHandler('previoustrack', () => usePlayer.getState().previous());
      setHandler('seekto', (details) => {
        if (details.seekTime != null) usePlayer.getState().seek(details.seekTime);
      });
    };

    registerMediaHandlers();

    // -- Cleanup --
    return () => {
      flushListenTime();
      clearInterval(listenFlushInterval);
      clearInterval(watchdog);
      unsub();
      window.removeEventListener('pointerdown', onUserGesture, true);
      window.removeEventListener('touchstart', onUserGesture, true);
      window.removeEventListener('keydown', onUserGesture, true);
      window.removeEventListener('click', onUserGesture, true);
      if (audioCtx) {
        void audioCtx.close().catch(() => { /* ignore */ });
        audioCtx = null;
        slotGains = null;
      }
      abortFade();
      clearPendingRetries();
      durationFallbackTimeouts.forEach((t) => clearTimeout(t));
      durationFallbackTimeouts.clear();
      silentEl.pause();
      silentEl.src = '';
      els.forEach((a, i) => {
        a.removeEventListener('loadedmetadata', onLoadedMeta);
        a.removeEventListener('loadeddata', onLoaded);
        a.removeEventListener('durationchange', onLoaded);
        a.removeEventListener('ended', onEnded);
        a.removeEventListener('timeupdate', onTimeUpdate);
        a.removeEventListener('error', onError);
        a.removeEventListener('playing', onPlaying);
        a.pause();
        a.removeAttribute('src');
        revokeSlot(i);
      });
      loadedFor[0] = null;
      loadedFor[1] = null;
      cur = 0;
    };
  }, []);
}
