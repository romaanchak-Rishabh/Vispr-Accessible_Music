import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import type { MusicProvider } from '../lib/providers';
import { track as trackEvent } from '../lib/analytics';

export type ThemeMode = 'system' | 'light' | 'dark';

// Dedupe settings telemetry so typing in a text field or re-selecting the same
// option never floods the analytics queue (and never log secret values).
const lastLoggedSetting: Record<string, string> = {};
function logSetting(setting: string, value: string | boolean | number): void {
  const key = String(value);
  if (lastLoggedSetting[setting] === key) return;
  lastLoggedSetting[setting] = key;
  trackEvent('setting_changed', { setting, value });
}

let serverLogTimer: ReturnType<typeof setTimeout> | null = null;
function scheduleServerHostLog(url: string): void {
  if (serverLogTimer) clearTimeout(serverLogTimer);
  serverLogTimer = setTimeout(() => {
    serverLogTimer = null;
    if (!url) {
      logSetting('ytdlp_server', 'none');
      return;
    }
    let host = 'custom';
    try {
      host = new URL(url).hostname;
    } catch {
      host = 'custom';
    }
    logSetting('ytdlp_server', host.endsWith('.trycloudflare.com') ? 'shared_tunnel' : host);
  }, 1500);
}

export const ACCENTS = [
  { id: 'red', label: 'Red', color: '#fa233b' },
  { id: 'blue', label: 'Blue', color: '#0a84ff' },
  { id: 'purple', label: 'Purple', color: '#bf5af2' },
  { id: 'pink', label: 'Pink', color: '#ff375f' },
  { id: 'green', label: 'Green', color: '#30d158' },
  { id: 'orange', label: 'Orange', color: '#ff9f0a' }
] as const;

export type AccentId = (typeof ACCENTS)[number]['id'];

interface SettingsState {
  ytdlpServer: string;
  ytdlpToken: string;
  /** 'auto' = follow the shared tunnel.txt published by the repo; 'manual' = user pasted their own server and auto-sync must not touch it. */
  serverMode: 'auto' | 'manual';
  confirmImport: boolean;
  youtubeApiKey: string;
  provider: MusicProvider;
  theme: ThemeMode;
  accent: AccentId;
  setProvider: (provider: MusicProvider) => void;
  setYtdlpServer: (url: string) => void;
  setServerMode: (mode: 'auto' | 'manual') => void;
  setYtdlpToken: (token: string) => void;
  setConfirmImport: (confirm: boolean) => void;
  setYoutubeApiKey: (key: string) => void;
  setTheme: (theme: ThemeMode) => void;
  setAccent: (accent: AccentId) => void;
}

export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      ytdlpServer: '',
      ytdlpToken: '',
      serverMode: 'auto',
      confirmImport: true,
      youtubeApiKey: '',
      provider: 'ytdlp',
      theme: 'system',
      accent: 'red',
      setProvider: (provider) => {
        set({ provider });
        logSetting('provider', provider);
      },
      setYtdlpServer: (ytdlpServer) => {
        const url = ytdlpServer.trim().replace(/\/+$/, '');
        set({ ytdlpServer: url });
        scheduleServerHostLog(url);
      },
      setServerMode: (serverMode) => {
        set({ serverMode });
        logSetting('server_mode', serverMode);
      },
      setYtdlpToken: (ytdlpToken) => {
        set({ ytdlpToken: ytdlpToken.trim() });
        logSetting('ytdlp_token', ytdlpToken.trim() ? 'set' : 'empty');
      },
      setConfirmImport: (confirmImport) => {
        set({ confirmImport });
        logSetting('confirm_import', confirmImport);
      },
      setYoutubeApiKey: (youtubeApiKey) => {
        set({ youtubeApiKey: youtubeApiKey.trim() });
        logSetting('youtube_api_key', youtubeApiKey.trim() ? 'set' : 'empty');
      },
      setTheme: (theme) => {
        set({ theme });
        logSetting('theme', theme);
      },
      setAccent: (accent) => {
        set({ accent });
        logSetting('accent', accent);
      }
    }),
    { name: 'app-settings', storage: createJSONStorage(() => localStorage) }
  )
);

/** Apply the persisted appearance settings to the document root. Safe to call on every change. */
export function applyAppearance(theme: ThemeMode, accent: AccentId): void {
  const root = document.documentElement;
  if (theme === 'system') root.removeAttribute('data-theme');
  else root.dataset.theme = theme;
  if (!accent || accent === 'red') root.removeAttribute('data-accent');
  else root.dataset.accent = accent;
}
