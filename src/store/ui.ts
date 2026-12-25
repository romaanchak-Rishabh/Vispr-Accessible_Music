import { create } from 'zustand';
import type { Track } from '../types';
import { track as trackEvent, trackPageView } from '../lib/analytics';

export type Page =
  | { type: 'listen' }
  | { type: 'forYou' }
  | { type: 'browse' }
  | { type: 'library'; section?: 'playlists' | 'artists' | 'albums' | 'songs' | 'recent' | 'downloads' }
  | { type: 'search' }
  | { type: 'album'; key: string }
  | { type: 'artist'; name: string }
  | { type: 'playlist'; id: string }
  | { type: 'mix-detail'; id: string; title: string; subtitle: string; icon: React.ReactNode; gradient: string; tracks: Track[] }
  | { type: 'settings' }
  | { type: 'wrapped' }
  | { type: 'stats' }
  | { type: 'monthly-recap' };

interface UIState {
  tab: 'listen' | 'forYou' | 'browse' | 'library' | 'search' | 'settings';
  pageStack: Page[];
  showNowPlaying: boolean;
  showQueue: boolean;
  djOpen: boolean;
  actionSheetTrackId: string | null;
  installBannerDismissed: boolean;
  toast: { msg: string; nonce: number } | null;
  receiveFiles: File[] | null;
  multiSelectIds: string[];
  isMultiSelect: boolean;

  setTab: (tab: UIState['tab']) => void;
  navigate: (page: Page) => void;
  goBack: () => void;
  openNowPlaying: () => void;
  closeNowPlaying: () => void;
  openDj: () => void;
  closeDj: () => void;
  toggleQueue: () => void;
  setActionSheet: (trackId: string | null) => void;
  dismissInstall: () => void;
  showToast: (msg: string) => void;
  setReceiveFiles: (files: File[] | null) => void;
  toggleMultiSelect: (trackId?: string) => void;
  clearMultiSelect: () => void;
}

function pageMeta(page: Page): { page: string; page_type: string; page_id?: string } {
  switch (page.type) {
    case 'album':
      return { page: 'album', page_type: 'album', page_id: page.key };
    case 'artist':
      return { page: 'artist', page_type: 'artist', page_id: page.name };
    case 'playlist':
      return { page: 'playlist', page_type: 'playlist', page_id: page.id };
    case 'mix-detail':
      return { page: 'mix_detail', page_type: 'mix', page_id: page.id };
    case 'library':
      return { page: `library_${page.section ?? 'songs'}`, page_type: 'library', page_id: page.section ?? 'songs' };
    default:
      return { page: page.type, page_type: page.type };
  }
}

export const useUI = create<UIState>((set, get) => ({
  tab: 'listen',
  pageStack: [{ type: 'listen' }],
  showNowPlaying: false,
  showQueue: false,
  djOpen: false,
  actionSheetTrackId: null,
  installBannerDismissed: false,
  toast: null,
  receiveFiles: null,
  multiSelectIds: [],
  isMultiSelect: false,

  setTab: (tab) => {
    set({
      tab,
      pageStack: [
        tab === 'listen'
          ? { type: 'listen' }
          : tab === 'forYou'
            ? { type: 'forYou' }
            : tab === 'browse'
              ? { type: 'browse' }
              : tab === 'library'
                ? { type: 'library' }
                : tab === 'settings'
                  ? { type: 'settings' }
                  : { type: 'search' }
      ]
    });
    trackPageView(tab, { page_type: 'tab', navigation: 'tab_bar' });
  },

  navigate: (page) => {
    const stack = get().pageStack;
    if (stack.length > 0) {
      const top = stack[stack.length - 1];
      if (top.type === page.type) {
        // For library pages, compare section since they lack key/id/name.
        // Switching sections is a replace, not a new history entry.
        if (top.type === 'library' && page.type === 'library') {
          if ((top.section ?? 'songs') === (page.section ?? 'songs')) return;
          set({ pageStack: [...stack.slice(0, -1), page] });
          window.scrollTo(0, 0);
          trackPageView(`library_${page.section ?? 'songs'}`, { page_type: 'library', page_id: page.section ?? 'songs', navigation: 'library_tab' });
          return;
        }
        const aKey = 'key' in top ? top.key : 'id' in top ? top.id : 'name' in top ? top.name : null;
        const bKey = 'key' in page ? page.key : 'id' in page ? page.id : 'name' in page ? page.name : null;
        if (aKey === bKey) return;
      }
    }
    set({ pageStack: [...stack, page] });
    window.scrollTo(0, 0);
    trackPageView(pageMeta(page).page, { ...pageMeta(page), navigation: 'navigate' });
  },

  goBack: () => {
    const stack = get().pageStack;
    if (stack.length > 1) {
      const nextStack = stack.slice(0, -1);
      set({ pageStack: nextStack });
      const top = nextStack[nextStack.length - 1];
      if (top) trackPageView(pageMeta(top).page, { ...pageMeta(top), navigation: 'back' });
    }
  },

  openNowPlaying: () => {
    set({ showNowPlaying: true });
    trackEvent('now_playing_opened');
  },
  closeNowPlaying: () => set({ showNowPlaying: false }),
  openDj: () => {
    set({ djOpen: true, showNowPlaying: false });
    trackEvent('dj_opened');
  },
  closeDj: () => set({ djOpen: false }),
  toggleQueue: () => {
    const next = !get().showQueue;
    set({ showQueue: next });
    trackEvent(next ? 'queue_opened' : 'queue_closed');
  },
  setActionSheet: (trackId) => set({ actionSheetTrackId: trackId }),
  dismissInstall: () => {
    set({ installBannerDismissed: true });
    trackEvent('install_banner_dismissed');
  },

  showToast: (msg) => {
    const nonce = Date.now();
    set({ toast: { msg, nonce } });
    window.setTimeout(() => {
      const t = get().toast;
      if (t && t.nonce === nonce) set({ toast: null });
    }, 2200);
  },

  setReceiveFiles: (files) => set({ receiveFiles: files }),

  toggleMultiSelect: (trackId) => {
    const { isMultiSelect, multiSelectIds } = get();
    if (trackId === undefined) {
      // Toggle multi-select mode on/off
      if (isMultiSelect) {
        set({ isMultiSelect: false, multiSelectIds: [] });
      } else {
        set({ isMultiSelect: true });
      }
      return;
    }
    // Toggle a specific track
    const next = multiSelectIds.includes(trackId)
      ? multiSelectIds.filter((id) => id !== trackId)
      : [...multiSelectIds, trackId];
    set({ multiSelectIds: next, isMultiSelect: next.length > 0 || isMultiSelect });
  },

  clearMultiSelect: () => set({ isMultiSelect: false, multiSelectIds: [] }),
}));
