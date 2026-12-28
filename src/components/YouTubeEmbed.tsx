import { useEffect, useRef } from 'react';
import type { JSX } from 'react';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
    __ytApiPromise?: Promise<void>;
  }
}

function loadYouTubeApi(): Promise<void> {
  if (window.YT?.Player) return Promise.resolve();
  if (window.__ytApiPromise) return window.__ytApiPromise;
  window.__ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(s);
    }
  });
  return window.__ytApiPromise;
}

export function YouTubeEmbed({
  videoId,
  playing,
  startSec,
  endSec,
  muted = false,
  hidden = false,
  standby = false,
  crossfade = true,
  controls = 0,
  volume,
  className,
  timeRef,
  seekRef,
  gesturePlayRef,
  loadAndPlayRef,
  onEnded,
  onPlayingChange,
  onReady,
  onError,
}: {
  videoId: string;
  playing: boolean;
  startSec?: number;
  endSec?: number;
  muted?: boolean;
  /** Visually hide the iframe (audio still plays) to avoid showing the YouTube banner. */
  hidden?: boolean;
  /** Inactive neighbour track: buffer muted from its start position, then pause at standby. */
  standby?: boolean;
  /** Fade out over the last seconds before endSec. On by default. */
  crossfade?: boolean;
  /** Show YouTube player controls (0/1). Default 0. */
  controls?: 0 | 1;
  /** External volume 0..1. When provided, overrides the default 100/fade-in behavior. */
  volume?: number;
  className?: string;
  /** When provided, receives the live playback position each animation frame. */
  timeRef?: { current: number };
  /** When provided, populated with a function that seeks the active player. */
  seekRef?: { current: ((sec: number) => void) | null };
  /** When provided, populated with a synchronous start/unmute function for user gestures. Returns false until ready. */
  gesturePlayRef?: { current: (() => boolean) | null };
  /** When provided, loads a new video and starts playback synchronously (gesture-safe). */
  loadAndPlayRef?: { current: ((videoId: string, startSec?: number) => boolean) | null };
  onEnded?: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onReady?: () => void;
  onError?: (code: number) => void;
}): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<any>(null);
  const readyRef = useRef(false);
  const disposedRef = useRef(false);
  const endedGuardRef = useRef(false);
  const endSecRef = useRef(endSec);
  const onEndedRef = useRef(onEnded);
  const onPlayingChangeRef = useRef(onPlayingChange);
  const onErrorRef = useRef(onError);
  const playingRef = useRef(playing);
  const mutedRef = useRef(muted);
  const standbyRef = useRef(standby);
  const startSecRef = useRef(startSec);
  const volumeRef = useRef(volume);
  const prebufferTimerRef = useRef<number | undefined>(undefined);
  const prebufferStartedRef = useRef(false);
  const hasPlayedRef = useRef(false);
  const fadingOutRef = useRef(false);
  const wasStandbyRef = useRef(false);
  const crossfadeRef = useRef(crossfade);
  const currentVideoIdRef = useRef(videoId);

  endSecRef.current = endSec;
  onEndedRef.current = onEnded;
  onPlayingChangeRef.current = onPlayingChange;
  onErrorRef.current = onError;
  playingRef.current = playing;
  mutedRef.current = muted;
  standbyRef.current = standby;
  startSecRef.current = startSec;
  volumeRef.current = volume;
  crossfadeRef.current = crossfade;

  const desiredVolume = (): number => {
    if (mutedRef.current || standbyRef.current) return 0;
    if (typeof volumeRef.current === 'number' && Number.isFinite(volumeRef.current)) {
      return Math.max(0, Math.min(100, Math.round(volumeRef.current * 100)));
    }
    return 100;
  };

  const applyDesiredVolume = (p: any): void => {
    const v = desiredVolume();
    try {
      if (v <= 0) p?.mute?.();
      else p?.unMute?.();
      p?.setVolume?.(v);
    } catch {}
  };

  const clearPrebufferTimer = (): void => {
    if (prebufferTimerRef.current !== undefined) {
      window.clearInterval(prebufferTimerRef.current);
      prebufferTimerRef.current = undefined;
    }
  };

  // Play a standby track muted just long enough to fill its buffer, then pause
  // back at its start so activating it later begins without a network pause.
  const startStandbyPrebuffer = (isCancelled?: () => boolean): void => {
    const p = playerRef.current;
    if (!p || !readyRef.current || disposedRef.current || isCancelled?.()) return;
    if (hasPlayedRef.current || prebufferStartedRef.current) return;
    prebufferStartedRef.current = true;
    clearPrebufferTimer();
    const startAt = Math.max(0, Math.floor(startSecRef.current || 0));
    try {
      p.mute?.();
      p.setVolume?.(0);
      p.seekTo?.(startAt, true);
      p.playVideo?.();
    } catch {
      prebufferStartedRef.current = false;
      return;
    }
    let ticks = 0;
    prebufferTimerRef.current = window.setInterval(() => {
      if (disposedRef.current || isCancelled?.()) {
        clearPrebufferTimer();
        return;
      }
      if (!standbyRef.current || playingRef.current) {
        clearPrebufferTimer();
        return;
      }
      ticks += 1;
      let state = -1;
      let cur = 0;
      try {
        state = p.getPlayerState?.() ?? -1;
        cur = p.getCurrentTime?.() ?? 0;
      } catch {}
      const buffered = state === 1 && cur > 0.15;
      if (buffered || ticks >= 50) {
        clearPrebufferTimer();
        if (!disposedRef.current && standbyRef.current && !playingRef.current) {
          try {
            p.pauseVideo?.();
            p.seekTo?.(Math.max(0, Math.floor(startSecRef.current || 0)), true);
            p.mute?.();
            p.setVolume?.(0);
          } catch {}
        }
      }
    }, 100);
  };

  useEffect(() => {
    // Effects remount in dev (React StrictMode); clear the previous cleanup's flag.
    disposedRef.current = false;
    prebufferStartedRef.current = false;
    hasPlayedRef.current = false;
    clearPrebufferTimer();
    let cancelled = false;
    (async () => {
      await loadYouTubeApi();
      if (cancelled || !containerRef.current || !window.YT?.Player) return;
      if (playerRef.current?.destroy) {
        try { playerRef.current.destroy(); } catch {}
        playerRef.current = null;
      }
      readyRef.current = false;
      endedGuardRef.current = false;
      containerRef.current.innerHTML = '';
      const div = document.createElement('div');
      containerRef.current.appendChild(div);
      currentVideoIdRef.current = videoId;
      playerRef.current = new window.YT.Player(div, {
        videoId,
        host: 'https://www.youtube-nocookie.com',
        playerVars: {
          autoplay: 0,
          controls,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          start: startSecRef.current ? Math.floor(startSecRef.current) : undefined,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            if (cancelled || disposedRef.current) return;
            readyRef.current = true;
            endedGuardRef.current = false;
            const p = playerRef.current;
            const startAt = Math.max(0, Math.floor(startSecRef.current || 0));
            try {
              applyDesiredVolume(p);
              if (startAt > 0) p?.seekTo?.(startAt, true);
            } catch {}
            if (playingRef.current) {
              hasPlayedRef.current = true;
              try { p?.playVideo?.(); } catch {}
            } else if (standbyRef.current) {
              startStandbyPrebuffer(() => cancelled);
            } else {
              try { p?.pauseVideo?.(); } catch {}
            }
            onReady?.();
          },
          onStateChange: (e: any) => {
            if (disposedRef.current || cancelled) return;
            const state = e?.data;
            // 1 = playing, 2 = paused, 0 = ended
            if (state === 1) {
              endedGuardRef.current = false;
              onPlayingChangeRef.current?.(true);
            }
            if (state === 2) onPlayingChangeRef.current?.(false);
            if (state === 0) {
              onPlayingChangeRef.current?.(false);
              if (!endedGuardRef.current) {
                endedGuardRef.current = true;
                onEndedRef.current?.();
              }
            }
          },
          onError: (e: any) => {
            if (disposedRef.current || cancelled) return;
            const code = Number(e?.data);
            if (Number.isFinite(code)) onErrorRef.current?.(code);
          },
        },
      });
    })();
    return () => {
      cancelled = true;
      disposedRef.current = true;
      readyRef.current = false;
      clearPrebufferTimer();
      if (playerRef.current?.destroy) {
        try { playerRef.current.destroy(); } catch {}
        playerRef.current = null;
      }
    };
  // Mount once; video changes are handled imperatively below to preserve the iframe/gesture context.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Load a new video without destroying the iframe (keeps mobile gesture context).
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    if (currentVideoIdRef.current === videoId) return;
    currentVideoIdRef.current = videoId;
    endedGuardRef.current = false;
    fadingOutRef.current = false;
    hasPlayedRef.current = false;
    prebufferStartedRef.current = false;
    clearPrebufferTimer();
    const startAt = Math.max(0, Math.floor(startSecRef.current || 0));
    try {
      if (playingRef.current) {
        hasPlayedRef.current = true;
        applyDesiredVolume(p);
        p.loadVideoById?.({ videoId, startSeconds: startAt });
      } else {
        p.cueVideoById?.({ videoId, startSeconds: startAt });
        if (standbyRef.current) startStandbyPrebuffer();
        else p.pauseVideo?.();
      }
    } catch {}
  }, [videoId]);

  // play/pause (+ gentle fade-in to avoid abrupt starts)
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    let fade: number | undefined;
    clearPrebufferTimer();
    const startAt = Math.max(0, Math.floor(startSecRef.current || 0));
    try {
      if (playing) {
        const restart = endedGuardRef.current || !hasPlayedRef.current;
        hasPlayedRef.current = true;
        fadingOutRef.current = false;
        if (restart) {
          endedGuardRef.current = false;
          try { p.seekTo?.(startAt, true); } catch {}
        }
        if (!muted) {
          try { p.unMute?.(); } catch {}
          const externalVolume = typeof volumeRef.current === 'number' && Number.isFinite(volumeRef.current);
          // Mobile browsers only honour unmuted playback started inside a direct
          // user gesture; skip the low-volume fade-in there so audio is audible
          // immediately (and never sticks at volume 0).
          const touch = (() => {
            try {
              return window.matchMedia?.('(pointer: coarse)').matches || (navigator.maxTouchPoints ?? 0) > 0;
            } catch { return false; }
          })();
          if (touch || externalVolume) {
            try { p.setVolume?.(desiredVolume()); } catch {}
          } else {
            try { p.setVolume?.(0); } catch {}
            let v = 0;
            fade = window.setInterval(() => {
              v = Math.min(100, v + 10);
              try { playerRef.current?.setVolume?.(v); } catch {}
              if (v >= 100 && fade) { window.clearInterval(fade); fade = undefined; }
            }, 120);
          }
        } else {
          try { p.mute?.(); p.setVolume?.(0); } catch {}
        }
        p.playVideo?.();
        // If a prebuffer was still playing when this track became active, no new
        // state event may arrive; reflect the already-playing state now.
        try {
          if (p.getPlayerState?.() === 1) onPlayingChangeRef.current?.(true);
        } catch {}
      } else {
        p.pauseVideo?.();
        if (standby) {
          // Demoted to standby: cue back to its start and pre-buffer muted so
          // returning to it later starts instantly.
          endedGuardRef.current = false;
          hasPlayedRef.current = false;
          fadingOutRef.current = false;
          try {
            p.mute?.();
            p.setVolume?.(0);
            p.seekTo?.(startAt, true);
          } catch {}
          prebufferStartedRef.current = false;
          startStandbyPrebuffer();
        } else if (muted) {
          try { p.mute?.(); p.setVolume?.(0); } catch {}
        }
      }
    } catch {}
    return () => { if (fade) window.clearInterval(fade); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, muted, standby]);

  // External volume changes (main player volume slider).
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    if (typeof volume !== 'number') return;
    applyDesiredVolume(p);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [volume, muted, standby]);

  // Re-buffer a standby track when its start point changes (hook edit / Hook-Full toggle)
  // while it stays in standby. Initial standby buffering and active->standby demotion
  // are handled by onReady and the play/pause effect above.
  useEffect(() => {
    const wasStandby = wasStandbyRef.current;
    wasStandbyRef.current = standby;
    if (!standby || !wasStandby) return;
    if (!readyRef.current || playingRef.current || !playerRef.current) return;
    clearPrebufferTimer();
    prebufferStartedRef.current = false;
    startStandbyPrebuffer();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [standby, startSec]);

  // Keep the active track inside its (possibly just edited) hook bounds: seek back
  // to the new start if the playhead fell before IN or past OUT.
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current || standbyRef.current) return;
    try {
      const cur = Number(p.getCurrentTime?.() ?? 0);
      const start = Math.max(0, Math.floor(startSecRef.current || 0));
      const limit = endSecRef.current && endSecRef.current > 0 ? endSecRef.current : Infinity;
      if (cur < start - 0.05 || cur >= limit - 0.05) {
        endedGuardRef.current = false;
        fadingOutRef.current = false;
        p.seekTo?.(start, true);
        if (playingRef.current) {
          p.playVideo?.();
        } else {
          p.pauseVideo?.();
        }
      }
    } catch {}
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startSec, endSec, standby]);

  // Publish the live playback position for the waveform playhead.
  useEffect(() => {
    if (!timeRef) return;
    let raf = 0;
    const tick = (): void => {
      const p = playerRef.current;
      if (p && readyRef.current) {
        try {
          const t = Number(p.getCurrentTime?.());
          if (Number.isFinite(t)) timeRef.current = t;
        } catch {}
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [timeRef]);

  // Expose a synchronous, gesture-safe start/unmute for the active player.
  // Called directly from transport/list click handlers so mobile browsers
  // treat playback as user-initiated (otherwise they start muted/silent).
  useEffect(() => {
    if (!gesturePlayRef) return;
    const fn = (): boolean => {
      const p = playerRef.current;
      if (!p || !readyRef.current || disposedRef.current) return false;
      try {
        clearPrebufferTimer();
        endedGuardRef.current = false;
        fadingOutRef.current = false;
        const startAt = Math.max(0, Math.floor(startSecRef.current || 0));
        const cur = Number(p.getCurrentTime?.() ?? startAt);
        if (!Number.isFinite(cur) || cur < startAt - 0.25) {
          try { p.seekTo?.(startAt, true); } catch {}
        }
        p.unMute?.();
        p.setVolume?.(desiredVolume() || 100);
        p.playVideo?.();
        return true;
      } catch {
        return false;
      }
    };
    gesturePlayRef.current = fn;
    return () => {
      if (gesturePlayRef.current === fn) gesturePlayRef.current = null;
    };
  }, [gesturePlayRef]);

  // Expose gesture-safe load+play for track switches (mobile).
  useEffect(() => {
    if (!loadAndPlayRef) return;
    const fn = (nextVideoId: string, startSec = 0): boolean => {
      const p = playerRef.current;
      if (!p || !readyRef.current || disposedRef.current) return false;
      try {
        clearPrebufferTimer();
        endedGuardRef.current = false;
        fadingOutRef.current = false;
        hasPlayedRef.current = true;
        prebufferStartedRef.current = false;
        p.unMute?.();
        p.setVolume?.(desiredVolume() || 100);
        if (currentVideoIdRef.current === nextVideoId) {
          p.seekTo?.(Math.max(0, Math.floor(startSec)), true);
          p.playVideo?.();
        } else {
          currentVideoIdRef.current = nextVideoId;
          p.loadVideoById?.({ videoId: nextVideoId, startSeconds: Math.max(0, Math.floor(startSec)) });
        }
        return true;
      } catch {
        return false;
      }
    };
    loadAndPlayRef.current = fn;
    return () => {
      if (loadAndPlayRef.current === fn) loadAndPlayRef.current = null;
    };
  }, [loadAndPlayRef]);

  // Expose seek for the active player (used by waveform click/drag).
  useEffect(() => {
    if (!seekRef) return;
    seekRef.current = (sec: number) => {
      const p = playerRef.current;
      if (!p || !readyRef.current) return;
      try {
        const s = Math.max(0, sec);
        endedGuardRef.current = false;
        fadingOutRef.current = false;
        p.seekTo?.(s, true);
        if (timeRef) timeRef.current = s;
        if (playingRef.current) {
          // Ensure playback continues after a seek (some states pause on seek).
          try { if (p.getPlayerState?.() !== 1) p.playVideo?.(); } catch {}
        }
      } catch {}
    };
    return () => {
      if (seekRef.current) seekRef.current = null;
    };
  }, [seekRef, timeRef]);

  // mute/unmute
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    try {
      if (muted || standby) { p.mute?.(); p.setVolume?.(0); }
      else { p.unMute?.(); p.setVolume?.(desiredVolume()); }
    } catch {}
  }, [muted, standby]);

  // stop at endSec (DJ in/out) + gentle fade-out to avoid abrupt stop
  useEffect(() => {
    const endSecVal = endSec;
    if (!endSecVal || endSecVal <= 0) return;
    const t = window.setInterval(() => {
      const p = playerRef.current;
      if (!p || !readyRef.current) return;
      try {
        const cur = p.getCurrentTime?.() ?? 0;
        const limit = endSecRef.current ?? endSecVal;
        if (limit <= 0) return;
        const remaining = limit - cur;
        // Fade out in the last 4 seconds when crossfade is enabled.
        const fadeEnabled = crossfadeRef.current;
        if ((!fadeEnabled || remaining > 4) && fadingOutRef.current) {
          // Crossfade turned off or OUT point was dragged later while the fade had started.
          fadingOutRef.current = false;
          if (playingRef.current && !mutedRef.current && !standbyRef.current) {
            try { p.setVolume?.(desiredVolume()); } catch {}
          }
        }
        if (fadeEnabled && remaining <= 4 && remaining > 0 && !endedGuardRef.current) {
          fadingOutRef.current = true;
          const base = desiredVolume() || 100;
          const vol = Math.max(0, Math.min(base, Math.round((remaining / 4) * base)));
          try { p.setVolume?.(vol); } catch {}
        }
        if (cur >= limit && !endedGuardRef.current) {
          endedGuardRef.current = true;
          fadingOutRef.current = false;
          try { p.setVolume?.(0); } catch {}
          p.pauseVideo?.();
          onPlayingChangeRef.current?.(false);
          onEndedRef.current?.();
        }
      } catch {}
    }, 250);
    return () => window.clearInterval(t);
  }, [endSec, videoId]);

  return (
    <div
      className={hidden ? `dj-yt-embed dj-yt-embed-hidden ${className ?? ''}`.trim() : `dj-yt-embed ${className ?? ''}`.trim()}
      ref={containerRef}
      aria-label="YouTube player"
      aria-hidden={hidden ? 'true' : undefined}
    />
  );
}
