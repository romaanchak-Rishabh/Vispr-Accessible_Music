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
  onEnded,
  onPlayingChange,
  onReady,
}: {
  videoId: string;
  playing: boolean;
  startSec?: number;
  endSec?: number;
  muted?: boolean;
  /** Visually hide the iframe (audio still plays) to avoid showing the YouTube banner. */
  hidden?: boolean;
  onEnded?: () => void;
  onPlayingChange?: (playing: boolean) => void;
  onReady?: () => void;
}): JSX.Element {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<any>(null);
  const readyRef = useRef(false);
  const disposedRef = useRef(false);
  const endedGuardRef = useRef(false);
  const endSecRef = useRef(endSec);
  const onEndedRef = useRef(onEnded);
  const onPlayingChangeRef = useRef(onPlayingChange);
  endSecRef.current = endSec;
  onEndedRef.current = onEnded;
  onPlayingChangeRef.current = onPlayingChange;

  useEffect(() => {
    // Effects remount in dev (React StrictMode); clear the previous cleanup's flag.
    disposedRef.current = false;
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
      playerRef.current = new window.YT.Player(div, {
        videoId,
        host: 'https://www.youtube-nocookie.com',
        playerVars: {
          autoplay: playing ? 1 : 0,
          controls: 0,
          rel: 0,
          modestbranding: 1,
          playsinline: 1,
          disablekb: 1,
          fs: 0,
          iv_load_policy: 3,
          start: startSec ? Math.floor(startSec) : undefined,
          origin: window.location.origin,
        },
        events: {
          onReady: () => {
            if (cancelled) return;
            readyRef.current = true;
            try {
              if (muted) { playerRef.current?.mute?.(); playerRef.current?.setVolume?.(0); }
              else { playerRef.current?.unMute?.(); playerRef.current?.setVolume?.(100); }
            } catch {}
            if (startSec && startSec > 0) {
              try { playerRef.current?.seekTo?.(Math.floor(startSec), true); } catch {}
            }
            if (playing) {
              try { playerRef.current?.playVideo(); } catch {}
            } else {
              try { playerRef.current?.pauseVideo?.(); } catch {}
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
        },
      });
    })();
    return () => {
      cancelled = true;
      disposedRef.current = true;
      readyRef.current = false;
      if (playerRef.current?.destroy) {
        try { playerRef.current.destroy(); } catch {}
        playerRef.current = null;
      }
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoId]);

  // play/pause (+ gentle fade-in to avoid abrupt starts)
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    let fade: number | undefined;
    try {
      if (playing) {
        if (!muted) {
          try { p.setVolume?.(0); } catch {}
          let v = 0;
          fade = window.setInterval(() => {
            v = Math.min(100, v + 10);
            try { playerRef.current?.setVolume?.(v); } catch {}
            if (v >= 100 && fade) { window.clearInterval(fade); fade = undefined; }
          }, 120);
        }
        p.playVideo?.();
      } else {
        p.pauseVideo?.();
      }
    } catch {}
    return () => { if (fade) window.clearInterval(fade); };
  }, [playing, muted]);

  // mute/unmute
  useEffect(() => {
    const p = playerRef.current;
    if (!p || !readyRef.current) return;
    try { if (muted) p.mute?.(); else p.unMute?.(); } catch {}
  }, [muted]);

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
        // Fade out in the last 4 seconds
        if (remaining <= 4 && remaining > 0 && !endedGuardRef.current) {
          const vol = Math.max(0, Math.min(100, Math.round((remaining / 4) * 100)));
          try { p.setVolume?.(vol); } catch {}
        }
        if (cur >= limit && !endedGuardRef.current) {
          endedGuardRef.current = true;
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
      className={hidden ? 'dj-yt-embed dj-yt-embed-hidden' : 'dj-yt-embed'}
      ref={containerRef}
      aria-label="YouTube player"
      aria-hidden={hidden ? 'true' : undefined}
    />
  );
}
