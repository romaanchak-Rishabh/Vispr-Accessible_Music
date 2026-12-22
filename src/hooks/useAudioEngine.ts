import { useEffect } from 'react';
import { usePlayer } from '../store/player';
import { useLibrary } from '../store/library';
import type { Track } from '../types';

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

    // Play with background-safe retry. Browsers may reject play() when the
    // tab is hidden; setTimeout still fires in background so we retry there.
    const pendingRetries: ReturnType<typeof setTimeout>[] = [];
    const safePlay = (a: HTMLAudioElement): void => {
      const attempt = (n: number): void => {
        if (!a.src) return;
        if (!usePlayer.getState().isPlaying) return;
        if (a !== els[cur] && !(fading && a === els[cur === 0 ? 1 : 0])) return;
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
    let lastListenTime = 0;
    let listenAccumulator = 0;
    const FLUSH_INTERVAL_MS = 5000;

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
      els[cur].volume = Math.max(0, Math.min(1, v));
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
      if ((e.currentTarget as HTMLAudioElement) !== els[cur]) return;
      usePlayer.getState().setDuration(durationFor(els[cur]));
      syncPositionState();
      // Clear the duration fallback timeout for this element
      const tid = durationFallbackTimeouts.get(e.currentTarget as HTMLAudioElement);
      if (tid !== undefined) { clearTimeout(tid); durationFallbackTimeouts.delete(e.currentTarget as HTMLAudioElement); }
    };

    const onLoaded = (e: Event): void => {
      if ((e.currentTarget as HTMLAudioElement) !== els[cur]) return;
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
        lastListenTrackId = st.queue[st.index]?.id ?? null;
        lastListenTime = a.currentTime;
        listenAccumulator = 0;
        return;
      }

      // Track listen seconds (forward progress only, ignore seeks)
      const currentTrackId = st.queue[st.index]?.id ?? null;
      if (currentTrackId && st.isPlaying) {
        if (lastListenTrackId !== currentTrackId) {
          flushListenTime();
          lastListenTrackId = currentTrackId;
          lastListenTime = a.currentTime;
        } else if (a.currentTime > lastListenTime && a.currentTime - lastListenTime < 3) {
          listenAccumulator += a.currentTime - lastListenTime;
        }
        lastListenTime = a.currentTime;
      }

      if (!st.seekTo) {
        const dur = durationFor(a);
        if (dur > 0) {
          if (a.currentTime >= dur - 0.15 && a.currentTime < dur) {
            a.currentTime = dur;
          } else if (a.currentTime >= dur && !fading) {
            const currentId = st.queue[st.index]?.id ?? null;
            const atEnd = currentId && loadedFor[cur] === currentId;
            if (handleTrackEnd(a, false)) {
              st.setCurrentTime(dur);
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
      setTimeout(() => {
        const st = usePlayer.getState();
        if (!st.isPlaying) return;
        if ((st.queue[st.index]?.id ?? null) !== failedId) return;
        st.next(false);
      }, 300);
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
        other.volume = 0;
        loadedFor[slot] = nextTrack.id;
        registerMediaSession(nextTrack);
        usePlayer.getState().setDuration(nextTrack.duration || 0);
        other.load();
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
        other.volume = Math.max(0, Math.min(1, v * k));
        els[cur].volume = Math.max(0, Math.min(1, v * (1 - k)));
        if (k < 1) {
          fadeRaf = requestAnimationFrame(step);
          return;
        }
        // swap roles
        const oldEl = els[cur];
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
      const remaining = dur - a.currentTime;
      if (remaining > FADE_MS / 1000 + 0.15 || dur < (FADE_MS * 2.5) / 1000) return;
      const hasNext = st.index < st.queue.length - 1 || st.repeat === 'all';
      if (!hasNext) return;
      const nextIndex = st.index < st.queue.length - 1 ? st.index + 1 : 0;
      const nextTrack = st.queue[nextIndex];
      if (!nextTrack) return;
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

        if (trackId !== loadedFor[cur] && track) {
          const file = await useLibrary.getState().resolveFile(track.id);
          // Re-read state — track may have changed during await
          const freshSt = usePlayer.getState();
          if (freshSt.queue[freshSt.index]?.id !== trackId) return;
          if (file && !fading) {
            revokeSlot(cur);
            urls[cur] = URL.createObjectURL(file);
            els[cur].src = urls[cur]!;
            loadedFor[cur] = trackId;
            endHandledFor = null;
            resolveRetries.delete(track.id);
            registerMediaSession(track);
            usePlayer.getState().setDuration(track.duration || 0);
            els[cur].load();
          } else if (!file) {
            console.warn('[audio] could not resolve file for track:', track.id, track.title);
            const attempts = (resolveRetries.get(track.id) ?? 0) + 1;
            resolveRetries.set(track.id, attempts);
            if (attempts <= 3) {
              setTimeout(() => { void check(); }, 800 * attempts);
            }
          }
        }

        const nowSt = usePlayer.getState();
        const nowTrack = nowSt.queue[nowSt.index];
        const nowId = nowTrack?.id ?? null;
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
        state.seekTo?.nonce !== prev.seekTo?.nonce;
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
