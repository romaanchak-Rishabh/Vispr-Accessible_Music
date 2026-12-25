// E2E server: build the app with a placeholder PostHog key so analytics is
// configured during tests, then serve the production bundle with `vite preview`.
// Playwright mocks /ingest/**, /api/** and external hosts in the browser.
import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const PORT = process.env.E2E_PORT || '4173';
const HOST = '127.0.0.1';

const env = {
  ...process.env,
  VITE_POSTHOG_KEY: 'phc_e2e_placeholder',
  VITE_POSTHOG_HOST: 'https://us.i.posthog.com',
};

const build = spawnSync(process.execPath, [viteBin, 'build'], { cwd: root, env, stdio: 'inherit' });
if (build.error) {
  console.error('[e2e-server] build failed to start:', build.error.message);
  process.exit(1);
}
if (build.status !== 0) {
  console.error(`[e2e-server] build exited with code ${build.status}`);
  process.exit(build.status ?? 1);
}

const preview = spawn(
  process.execPath,
  [viteBin, 'preview', '--host', HOST, '--port', PORT, '--strictPort'],
  { cwd: root, env, stdio: 'inherit' }
);

const shutdown = (signal) => {
  if (!preview.killed) preview.kill(signal);
};
process.on('SIGINT', () => {
  shutdown('SIGINT');
  process.exit(0);
});
process.on('SIGTERM', () => {
  shutdown('SIGTERM');
  process.exit(0);
});
preview.on('error', (err) => {
  console.error('[e2e-server] preview failed:', err.message);
  process.exit(1);
});
preview.on('exit', (code) => process.exit(code ?? 0));
