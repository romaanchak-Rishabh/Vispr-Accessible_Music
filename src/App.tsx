import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { useAudioEngine } from './hooks/useAudioEngine';
import { useMediaQuery } from './hooks/useMediaQuery';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { startTunnelSync } from './lib/tunnelSync';
import { registerForPush } from './lib/pushRegistration';
import { track as trackEvent } from './lib/analytics';
import { useLibrary } from './store/library';
import { usePlayer } from './store/player';
import { applyAppearance, useSettings } from './store/settings';
import { useUI } from './store/ui';
import type { Track } from './types';
import { TabBar } from './components/TabBar';
import { MiniPlayer } from './components/MiniPlayer';
import { NowPlayingSheet } from './components/NowPlayingSheet';
import { lazy, Suspense } from 'react';
const DjMode = lazy(() => import('./components/DjMode').then((m) => ({ default: m.DjMode })));
import { QueueSheet } from './components/QueueSheet';
import { ActionSheet } from './components/ActionSheet';
import { Sidebar } from './components/Sidebar';
import { DesktopPlayerBar } from './components/DesktopPlayerBar';
import { InstallBanner } from './components/InstallBanner';
import { Toast } from './components/Toast';
import { PageRouter } from './components/PageRouter';
import { ReceiveSheet } from './components/ReceiveSheet';
import { BatchBar } from './components/BatchBar';
import { ChevronLeftIcon } from './components/Icons';
import { ErrorBoundary } from './components/ErrorBoundary';
import { YouTubePlayerHost } from './components/YouTubePlayerHost';

function requestNotificationPermission(): void {
  try {
    if ('Notification' in window && Notification.permission === 'default') {
      // Older Safari returns undefined instead of a Promise; never throw from an effect.
      const result = Notification.requestPermission();
      if (result && typeof result.catch === 'function') result.catch(() => {});
    }
  } catch {
    /* permission prompt is optional */
  }
}

function DjLoadingFallback(): JSX.Element {
  return (
    <div
      role="status"
      aria-live="polite"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 200,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        background: 'var(--bg-grouped, #000)',
        color: 'var(--label-secondary, #98989f)',
        fontSize: 15,
      }}
    >
      Loading DJ…
    </div>
  );
}

function DjBoundary({ children }: { children: React.ReactNode }): JSX.Element {
  return (
    <ErrorBoundary
      title="DJ couldn't load"
      message="The DJ screen failed to load. Close DJ to keep listening, or reload Vispr to try again."
      extraAction={
        <button type="button" className="ds-btn ds-btn-glass" onClick={() => useUI.getState().closeDj()}>
          Close DJ
        </button>
      }
    >
      {children}
    </ErrorBoundary>
  );
}

async function sendServerUpNotification(): Promise<void> {
  if (!('Notification' in window) || Notification.permission !== 'granted') return;
  const opts: NotificationOptions = {
    body: 'Open the app to resume downloading your music.',
    icon: '/icons/icon-192.png',
    tag: 'server-up',
  };
  try {
    // new Notification() works reliably on mobile PWAs (confirmed by test button)
    new Notification('Server is back online', opts);
    return;
  } catch { /* fall through to SW */ }
  try {
    const reg = await navigator.serviceWorker?.ready;
    if (reg?.showNotification) {
      await reg.showNotification('Server is back online', { ...opts, badge: '/icons/icon-192.png' });
    }
  } catch (e) {
    console.warn('[notification] failed', e);
  }
}

async function pingServer(server: string): Promise<boolean> {
  if (!server) return false;
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 3000);
    const r = await fetch(`${server.replace(/\/+$/, '')}/api/ping`, { signal: ctrl.signal, cache: 'no-store' });
    clearTimeout(t);
    return r.ok;
  } catch {
    return false;
  }
}

function pageTitle(): string {
  const page = useUI.getState().pageStack[useUI.getState().pageStack.length - 1];
  const lib = useLibrary.getState();
  switch (page.type) {
    case 'listen':
      return 'Listen Now';
    case 'forYou':
      return 'For You';
    case 'browse':
      return 'Browse';
    case 'library':
      return 'Library';
    case 'search':
      return 'Search';
    case 'album': {
      const album = lib.albums.find((a) => a.key === page.key);
      return album?.title ?? 'Album';
    }
    case 'artist':
      return page.name;
    case 'playlist': {
      const pl = lib.playlists.find((p) => p.id === page.id);
      return pl?.name ?? 'Playlist';
    }
    case 'settings':
      return 'Settings';
    case 'mix-detail':
      return page.title;
    case 'wrapped':
      return 'Wrapped';
    case 'stats':
      return 'Listening Stats';
    case 'monthly-recap':
      return 'Monthly Recap';
    default:
      return 'Vispr';
  }
}

export default function App(): JSX.Element {
  const isDesktop = useMediaQuery('(min-width: 900px)');
  const init = useLibrary((s) => s.init);
  const pageStack = useUI((s) => s.pageStack);
  const goBack = useUI((s) => s.goBack);
  const hasQueue = usePlayer((s) => s.queue.length > 0);
  const theme = useSettings((s) => s.theme);
  const accent = useSettings((s) => s.accent);
  void useAudioEngine();
  void useKeyboardShortcuts();

  // apply persisted appearance on startup and on every change
  useEffect(() => {
    applyAppearance(theme, accent);
  }, [theme, accent]);

  // keep the backend server URL in sync with the published (auto-healed) tunnel
  useEffect(() => startTunnelSync(), []);

  // Register for push notifications (so server can notify when it comes back online)
  // Must wait for ytdlpServer to be set by tunnel sync first
  useEffect(() => {
    const tryRegister = (): void => {
      const server = useSettings.getState().ytdlpServer;
      if (server) {
        void registerForPush();
        return;
      }
      // Server URL not ready yet — retry in 3s
      setTimeout(tryRegister, 3000);
    };
    // Delay first attempt to let tunnel sync populate ytdlpServer
    const id = setTimeout(tryRegister, 5000);
    return () => clearTimeout(id);
  }, []);

  // Request notification permission on mount + on first click (PWAs need user gesture)
  useEffect(() => {
    requestNotificationPermission();
    const handleClick = (): void => { requestNotificationPermission(); };
    document.addEventListener('click', handleClick, { once: true });
    return () => document.removeEventListener('click', handleClick);
  }, []);

  // Periodic server health check — toast + notification on status change (up ↔ down)
  const showToast = useUI((s) => s.showToast);
  const serverRef = useRef<boolean | null>(null); // null = unknown, true = up, false = down
  useEffect(() => {
    let active = true;
    const check = async () => {
      const server = useSettings.getState().ytdlpServer;
      if (!server) { serverRef.current = null; return; }
      const up = await pingServer(server);
      if (!active) return;
      const prev = serverRef.current;
      serverRef.current = up;
      if (prev !== null && prev !== up) {
        trackEvent('backend_status_changed', { online: up });
      }
      if (prev === null) {
        if (!up) showToast('Server offline');
        // Don't notify on first load — user just opened the app
      } else if (prev === false && up) {
        showToast('Server is up');
        sendServerUpNotification();
      } else if (prev === true && !up) {
        showToast('Server offline');
      }
    };
    void check();
    const id = setInterval(check, 10_000);

    // Also check immediately when app comes back to foreground (mobile throttles background intervals)
    const onVisible = (): void => {
      if (document.visibilityState === 'visible') void check();
    };
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      active = false;
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [showToast]);

  // Handle share_target (Android/Chrome PWA share target)
  const shareTargetFiles = useUI((s) => s.receiveFiles);
  const setShareTargetFiles = useUI((s) => s.setReceiveFiles);
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('share-target') !== null) {
      trackEvent('share_target_received', { source: 'url_share_target', has_files_param: params.has('files') });
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Handle file_handlers — .vpr file opened from OS file manager / WhatsApp / etc.
  useEffect(() => {
    // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
    if (typeof window !== 'undefined' && 'launchQueue' in window) {
      // launchQueue API: https://developer.chrome.com/docs/web-platform/launch-handler
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const lq = (window as any).launchQueue;
      if (lq && typeof lq.setConsumer === 'function') {
        lq.setConsumer(async (params: { files: Array<{ getFile: () => Promise<File> }> }) => {
          if (!params.files || params.files.length === 0) return;
          const files = await Promise.all(params.files.map((entry) => entry.getFile()));
          trackEvent('share_target_received', { source: 'file_handler', file_count: files.length });
          useUI.getState().setReceiveFiles(files);
        });
      }
    }
  }, []);

  useEffect(() => {
    let cancelled = false;
    // If IndexedDB is unavailable or stalled (private mode, blocked storage, slow
    // first open), fall back to the empty-library demo entry instead of leaving
    // the first-run screen stuck on a spinner.
    const loadingFallback = window.setTimeout(() => {
      if (!cancelled && useLibrary.getState().status === 'loading') {
        useLibrary.setState({ status: 'empty' });
      }
    }, 4000);
    void init()
      .catch(() => {
        if (!cancelled) useLibrary.setState({ status: 'empty' });
      })
      .then(() => {
        if (cancelled) return;
        window.clearTimeout(loadingFallback);
        // Re-attach live track data (artwork, durations) to the restored player session
        const { byId } = useLibrary.getState();
        const p = usePlayer.getState();
        const fix = (t: Track): Track => byId[t.id] ?? t;
        if (p.queue.length > 0) {
          usePlayer.setState({
            queue: p.queue.map(fix),
            originalQueue: p.originalQueue.map(fix),
            recentlyPlayed: p.recentlyPlayed.map((e) => ({ ...e, track: byId[e.track.id] ?? e.track }))
          });
        }
      });
    return () => {
      cancelled = true;
      window.clearTimeout(loadingFallback);
    };
  }, [init]);

  const title = pageTitle();
  const canGoBack = pageStack.length > 1;
  const currentPage = pageStack[pageStack.length - 1];
  const isImmersive = currentPage?.type === 'wrapped' || currentPage?.type === 'monthly-recap';
  const djOpen = useUI((s) => s.djOpen);

  if (isDesktop) {
    return (
      <div className="app-desktop">
        {!djOpen && (
          <>
            <Sidebar />
            <div className="desktop-main">
              <DesktopPlayerBar />
              <div className="desktop-scroll">
                {canGoBack && (
                  <button
                    className="navbar-btn"
                    style={{ padding: '10px 0' }}
                    onClick={goBack}
                    aria-label="Back"
                  >
                    <ChevronLeftIcon size={22} />
                  </button>
                )}
                <div className="desktop-content-max">
                  <PageRouter />
                </div>
              </div>
            </div>
          </>
        )}
        {!djOpen && <QueueSheet />}
        {!djOpen && <NowPlayingSheet />}
        {!djOpen && <YouTubePlayerHost />}
        {djOpen && (
          <DjBoundary>
            <Suspense fallback={<DjLoadingFallback />}><DjMode /></Suspense>
          </DjBoundary>
        )}
        <ActionSheet />
        <BatchBar />
        <Toast />
        {shareTargetFiles && <ReceiveSheet files={shareTargetFiles} onClose={() => setShareTargetFiles(null)} />}
      </div>
    );
  }

  return (
    <div className="app-mobile">
      {!djOpen && (
        <>
          {isImmersive ? (
            <PageRouter />
          ) : (
            <>
              <div className="content-scroll" style={{ paddingBottom: hasQueue ? 180 : 80 }}>
                <header className="navbar">
                  <div className="navbar-inner">
                    {canGoBack ? (
                      <button className="navbar-btn" onClick={goBack} aria-label="Back">
                        <ChevronLeftIcon size={24} />
                      </button>
                    ) : (
                      <span style={{ width: 44 }} />
                    )}
                    <span className="navbar-title">{title}</span>
                    <span style={{ width: 44 }} />
                  </div>
                </header>
                <PageRouter />
              </div>

              <MiniPlayer />
              <TabBar />
            </>
          )}
        </>
      )}

      {!djOpen && <NowPlayingSheet />}
      {!djOpen && <YouTubePlayerHost />}
      {djOpen && (
        <DjBoundary>
          <Suspense fallback={<DjLoadingFallback />}><DjMode /></Suspense>
        </DjBoundary>
      )}
      {!djOpen && <QueueSheet />}
      <ActionSheet />
      <BatchBar />
      <InstallBanner />
      <Toast />
      {shareTargetFiles && <ReceiveSheet files={shareTargetFiles} onClose={() => setShareTargetFiles(null)} />}
    </div>
  );
}
