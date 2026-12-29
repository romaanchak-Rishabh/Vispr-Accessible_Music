import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './v2.css';
import { registerSW } from 'virtual:pwa-register';
import { initAnalytics, trackPageView } from './lib/analytics';
import { useUI } from './store/ui';
import { ErrorBoundary, StartupErrorScreen } from './components/ErrorBoundary';

const isLiquidGlassDemo = window.location.pathname.replace(/\/+$/, '') === '/liquid-glass';
const LiquidGlassDemo = lazy(() => import('./components/liquid-glass-demo'));

if (isLiquidGlassDemo) {
  document.title = 'Liquid Glass — Vispr';
}

// Pre-render setup must never be able to prevent the React root from mounting.
if (!isLiquidGlassDemo) {
  try {
    initAnalytics();
    trackPageView(useUI.getState().tab, { page_type: 'tab', navigation: 'initial' });
  } catch {
    /* analytics is best-effort */
  }
}

if (import.meta.env.DEV) {
  if ('serviceWorker' in navigator) {
    void (async () => {
      try {
        const regs = await navigator.serviceWorker.getRegistrations();
        if (regs.length === 0) return;
        await Promise.all(regs.map((r) => r.unregister()));
        if ('caches' in window) {
          const keys = await caches.keys();
          await Promise.all(keys.map((k) => caches.delete(k)));
        }
        if (!sessionStorage.getItem('dev-sw-cleared')) {
          sessionStorage.setItem('dev-sw-cleared', '1');
          window.location.reload();
        }
      } catch {
        /* dev SW cleanup is best-effort */
      }
    })();
  }
} else {
  try {
    registerSW({ immediate: true });
  } catch {
    /* offline support is best-effort; never block startup */
  }
}

const container = document.getElementById('root');
if (container) {
  createRoot(container).render(
    <StrictMode>
      <ErrorBoundary>
        {isLiquidGlassDemo ? (
          <Suspense fallback={null}>
            <LiquidGlassDemo />
          </Suspense>
        ) : (
          <App />
        )}
      </ErrorBoundary>
    </StrictMode>
  );
} else {
  // Should be impossible with our index.html, but never leave a blank page.
  const fallback = document.createElement('div');
  fallback.id = 'root-fallback';
  fallback.appendChild(document.createElement('div'));
  document.body.appendChild(fallback);
  createRoot(fallback).render(<StartupErrorScreen />);
}
