import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import './index.css';
import './v2.css';
import { registerSW } from 'virtual:pwa-register';
import { initAnalytics, trackPageView } from './lib/analytics';
import { useUI } from './store/ui';

initAnalytics();
trackPageView(useUI.getState().tab, { page_type: 'tab', navigation: 'initial' });

if (import.meta.env.DEV) {
  if ('serviceWorker' in navigator) {
    void (async () => {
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
    })();
  }
} else {
  registerSW({ immediate: true });
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
);
