import { useEffect, useRef, useState } from 'react';
import type { JSX } from 'react';
import { YouTubeEmbed } from './YouTubeEmbed';
import { usePlayer } from '../store/player';
import { useUI } from '../store/ui';
import { registerYouTubeHost } from '../lib/youtubeHost';
import { registerMediaSession } from '../hooks/useAudioEngine';
import { resolvePlaySource, track as trackEvent, trackInfo } from '../lib/analytics';

function formatYtError(code: number): string {
  if (code === 2) return 'This YouTube video could not be played (invalid request).';
  if (code === 5) return 'This YouTube video could not be played in the embedded player.';
  if (code === 100) return 'This YouTube video is unavailable or was removed.';
  if (code === 101 || code === 150) return 'This YouTube video cannot be played in an embedded player.';
  return 'This YouTube video could not be played right now.';
}

export function YouTubePlayerHost(): JSX.Element | null {
  const track = usePlayer((s) => s.queue[s.index]);
  const isPlaying = usePlayer((s) => s.isPlaying);
  const volume = usePlayer((s) => s.volume);
  const seekTo = usePlayer((s) => s.seekTo);
  const showNowPlaying = useUI((s) => s.showNowPlaying);

  const [anchorRect, setAnchorRect] = useState<DOMRect | null>(null);
  const [ready, setReady] = useState(false);
  const gesturePlayRef = useRef<(() => boolean) | null>(null);
  const loadAndPlayRef = useRef<((videoId: string, startSec?: number) => boolean) | null>(null);
  const seekRef = useRef<((sec: number) => void) | null>(null);
  const timeRef = useRef(0);
  const lastSeekNonceRef = useRef<number | null>(null);
  const endedIdRef = useRef<string | null>(null);
  const lastTrackIdRef = useRef<string | null>(null);
  const listenTrackIdRef = useRef<string | null>(null);
  const listenTrackRef = useRef<typeof track | null>(null);
  const lastListenTimeRef = useRef(0);
  const listenAccumRef = useRef(0);
  const progressAccumRef = useRef(0);

  const youtubeId = track?.youtubeId?.trim() || '';
  const isYouTube = Boolean(youtubeId);
  const activeTrackId = track?.id ?? null;

  // Register gesture/seek bridge for store actions.
  useEffect(() => {
    registerYouTubeHost({
      gesturePlay: () => gesturePlayRef.current?.() ?? false,
      loadAndPlay: (videoId: string, startSec = 0) => loadAndPlayRef.current?.(videoId, startSec) ?? false,
      seek: (sec: number) => seekRef.current?.(sec),
      pause: () => { /* host follows store state */ },
      isActiveVideo: (id: string) => id === youtubeId,
    });
    return () => registerYouTubeHost(null);
  }, [youtubeId]);

  // Track anchor position when Now Playing sheet is open.
  useEffect(() => {
    if (!showNowPlaying || !isYouTube) {
      setAnchorRect(null);
      return;
    }
    const update = (): void => {
      const el = document.getElementById('yt-now-playing-anchor');
      if (!el) { setAnchorRect(null); return; }
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) setAnchorRect(r);
      else setAnchorRect(null);
    };
    update();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => update()) : null;
    const el = document.getElementById('yt-now-playing-anchor');
    if (obs && el) obs.observe(el);
    window.addEventListener('resize', update);
    window.addEventListener('scroll', update, true);
    const raf = window.requestAnimationFrame(update);
    const t = window.setTimeout(update, 60);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(t);
      obs?.disconnect();
      window.removeEventListener('resize', update);
      window.removeEventListener('scroll', update, true);
    };
  }, [showNowPlaying, isYouTube, activeTrackId]);

  // Apply seek requests from store for YT tracks.
  useEffect(() => {
    if (!isYouTube || !seekTo) return;
    if (lastSeekNonceRef.current === seekTo.nonce) return;
    lastSeekNonceRef.current = seekTo.nonce;
    seekRef.current?.(seekTo.time);
    usePlayer.setState({ currentTime: seekTo.time, seekTo: null });
  }, [isYouTube, seekTo]);

  // When switching tracks, reset local counters/state.
  useEffect(() => {
    if (lastTrackIdRef.current === activeTrackId) return;
    // flush previous listen time
    flushListenTime();
    lastTrackIdRef.current = activeTrackId;
    endedIdRef.current = null;
    lastListenTimeRef.current = 0;
    listenAccumRef.current = 0;
    progressAccumRef.current = 0;
    timeRef.current = 0;
    if (isYouTube && track) {
      usePlayer.getState().setCurrentTime(0);
      usePlayer.getState().setDuration(track.duration || 0);
      usePlayer.getState().setPlaybackError(null);
      registerMediaSession(track);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTrackId, isYouTube]);

  const flushListenTime = (): void => {
    const id = listenTrackIdRef.current;
    const tr = listenTrackRef.current;
    if (!id || listenAccumRef.current <= 0) return;
    const secs = Math.round(listenAccumRef.current);
    if (secs <= 0) { listenAccumRef.current = 0; return; }
    usePlayer.getState().addListenSeconds(id, secs);
    const st = usePlayer.getState();
    const idx = st.recentlyPlayed.findIndex((e) => e.track.id === id);
    if (idx !== -1) {
      const updated = [...st.recentlyPlayed];
      updated[idx] = { ...updated[idx], listenedSeconds: (updated[idx].listenedSeconds ?? 0) + secs };
      usePlayer.setState({ recentlyPlayed: updated });
    }
    progressAccumRef.current += secs;
    if (progressAccumRef.current >= 30 && tr) {
      trackEvent('listen_progress', {
        ...trackInfo(tr),
        listened_seconds: progressAccumRef.current,
        position_seconds: Math.round(lastListenTimeRef.current),
        duration_seconds: Math.round(usePlayer.getState().duration || tr.duration || 0),
        context_name: st.contextName ?? undefined,
        context_type: resolvePlaySource(undefined, st.contextName),
      });
      progressAccumRef.current = 0;
    }
    listenAccumRef.current = 0;
  };

  // Sync time from YT player to store + accumulate listen time.
  useEffect(() => {
    if (!isYouTube) return;
    let raf = 0;
    let lastStore = 0;
    const tick = (): void => {
      const t = timeRef.current;
      if (Number.isFinite(t)) {
        const st = usePlayer.getState();
        const current = st.queue[st.index];
        if (current?.youtubeId) {
          // Throttle store updates.
          if (Math.abs(t - lastStore) >= 0.25 || !st.isPlaying) {
            lastStore = t;
            st.setCurrentTime(t);
            if (current.duration && current.duration > 0) {
              // keep duration aligned with known metadata
              if (st.duration !== current.duration) st.setDuration(current.duration);
            }
          }
          // Listen-time accumulation.
          if (st.isPlaying) {
            if (listenTrackIdRef.current !== current.id) {
              flushListenTime();
              listenTrackIdRef.current = current.id;
              listenTrackRef.current = current;
              lastListenTimeRef.current = t;
              listenAccumRef.current = 0;
              progressAccumRef.current = 0;
            } else if (t > lastListenTimeRef.current && t - lastListenTimeRef.current < 3) {
              listenAccumRef.current += t - lastListenTimeRef.current;
            }
            lastListenTimeRef.current = t;
          }
        }
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    const flushInterval = window.setInterval(flushListenTime, 5000);
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearInterval(flushInterval);
      flushListenTime();
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isYouTube, activeTrackId]);

  if (!isYouTube || !track) return null;

  const style: React.CSSProperties = anchorRect
    ? {
        position: 'fixed',
        left: anchorRect.left,
        top: anchorRect.top,
        width: anchorRect.width,
        height: anchorRect.height,
        zIndex: 120,
        borderRadius: 16,
        overflow: 'hidden',
        boxShadow: '0 18px 50px rgba(0,0,0,0.35)',
        background: '#000',
      }
    : {
        position: 'fixed',
        right: 16,
        bottom: 'calc(env(safe-area-inset-bottom) + var(--yt-pip-offset, 92px))',
        width: 'min(320px, calc(100vw - 24px))',
        aspectRatio: '16 / 9',
        zIndex: 120,
        borderRadius: 14,
        overflow: 'hidden',
        boxShadow: '0 18px 50px rgba(0,0,0,0.35)',
        background: '#000',
      };

  return (
    <div
      className={`yt-host ${anchorRect ? 'yt-host--anchored' : 'yt-host--pip'} ${showNowPlaying ? 'yt-host--sheet-open' : ''}`}
      style={style}
      data-testid="youtube-host"
      aria-label={`YouTube player: ${track.title}`}
    >
      <YouTubeEmbed
        videoId={youtubeId}
        playing={isPlaying}
        volume={volume}
        controls={1}
        className="yt-host-embed"
        timeRef={timeRef}
        seekRef={seekRef}
        gesturePlayRef={gesturePlayRef}
        loadAndPlayRef={loadAndPlayRef}
        onReady={() => {
          setReady(true);
          // Ensure metadata is registered once ready.
          registerMediaSession(track);
          if (track.duration) usePlayer.getState().setDuration(track.duration);
        }}
        onPlayingChange={(playing) => {
          if (!ready) return;
          const st = usePlayer.getState();
          const cur = st.queue[st.index];
          if (cur?.id !== track.id) return;
          // Do not force-play from here; follow YouTube events for pause/end.
          if (!playing && st.isPlaying && endedIdRef.current !== track.id) {
            // A pause from YT (user tapped YT controls) should pause app state.
            usePlayer.getState().pause();
          } else if (playing && !st.isPlaying) {
            // If YT started (e.g. user tapped YT surface), resume app state.
            usePlayer.setState({ isPlaying: true, playbackError: null });
          }
        }}
        onEnded={() => {
          if (endedIdRef.current === track.id) return;
          endedIdRef.current = track.id;
          flushListenTime();
          const st = usePlayer.getState();
          const dur = track.duration || timeRef.current || 0;
          trackEvent('track_complete', {
            ...trackInfo(track),
            trigger: 'ended',
            position_seconds: Math.round(dur),
            duration_seconds: Math.round(dur),
            percent_played: 100,
            context_name: st.contextName ?? undefined,
            context_type: resolvePlaySource(undefined, st.contextName),
          });
          st.next(true);
        }}
        onError={(code) => {
          flushListenTime();
          usePlayer.getState().setPlaybackError(formatYtError(code));
          usePlayer.getState().pause();
        }}
      />
      {!anchorRect && (
        <div className="yt-host-badge" aria-hidden="true">
          <span className="yt-host-badge-dot" />
          Playing via YouTube
        </div>
      )}
    </div>
  );
}
