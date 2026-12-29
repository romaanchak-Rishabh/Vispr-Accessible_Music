import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const posthogHost = (env.VITE_POSTHOG_HOST || 'https://us.i.posthog.com').replace(/\/+$/, '');

  return {
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        includeAssets: ['favicon.svg', 'icons/icon-192.png', 'icons/icon-512.png'],
        manifest: {
          name: 'Vispr',
          short_name: 'Vispr',
          description: 'Your personal offline music library - Liquid Glass PWA',
          start_url: '/',
          scope: '/',
          display: 'standalone',
          orientation: 'portrait-primary',
          background_color: '#000000',
          theme_color: '#000000',
          categories: ['music', 'entertainment'],
          file_handlers: [
            {
              action: '/',
              accept: {
                'application/json': ['.json', '.vispr.json', '.vpr']
              }
            }
          ],
          share_target: {
            action: '/?share-target',
            method: 'GET',
            enctype: 'multipart/form-data',
            params: {
              files: [
                { name: 'files', accept: ['application/json', 'audio/*', '.json', '.vispr.json', '.vpr', '.m4a', '.mp3', '.mp4', '.aac', '.ogg', '.opus', '.flac'] }
              ]
            }
          },
          icons: [
            { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
            { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
            { src: '/icons/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
          ]
        },
        workbox: {
          globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
          // TensorFlow.js + Universal Sentence Encoder are only fetched when
          // semantic refinement is explicitly invoked; keep them out of the
          // install-time precache so the PWA shell stays small and fast.
          globIgnores: ['**/tfjs-*.js', '**/use-embeddings-*.js'],
          navigateFallback: '/index.html',
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          navigateFallbackDenylist: [/^\/api\//],
          importScripts: ['/notification-handler.js']
        }
      })
    ],
    server: {
      proxy: {
        '/api': {
          target: 'http://127.0.0.1:8080',
          changeOrigin: true,
        },
        // PostHog ingestion proxy for local dev (production uses the Vercel
        // rewrite in vercel.json). Override with VITE_POSTHOG_HOST if needed.
        '/ingest': {
          target: posthogHost,
          changeOrigin: true,
          rewrite: (path) => path.replace(/^\/ingest/, ''),
        },
      }
    },
    build: {
      target: 'es2020',
      sourcemap: false,
      rollupOptions: {
        output: {
          manualChunks(id) {
            if (id.includes('node_modules/@tensorflow-models/')) return 'use-embeddings';
            if (id.includes('node_modules/@tensorflow/')) return 'tfjs';
            return undefined;
          }
        }
      }
    }
  };
});
