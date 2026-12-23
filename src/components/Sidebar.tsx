import type { JSX } from 'react';
import { useUI, type Page } from '../store/ui';
import { useLibrary } from '../store/library';
import { AUTO_PLAYLISTS } from '../store/library';
import { ListenIcon, SparklesIcon, BrowseIcon, SearchIcon, MusicNoteIcon, PlusCircleIcon, SettingsIcon } from './Icons';

export function Sidebar(): JSX.Element {
  const tab = useUI((s) => s.tab);
  const setTab = useUI((s) => s.setTab);
  const navigate = useUI((s) => s.navigate);
  const openDj = useUI((s) => s.openDj);
  const pageStack = useUI((s) => s.pageStack);
  const page = pageStack[pageStack.length - 1];
  const playlists = useLibrary((s) => s.playlists);
  const status = useLibrary((s) => s.status);

  const isPage = (p: Page): boolean => {
    if (!page || page.type !== p.type) return false;
    // Library sub-pages have no key/id/name — compare their section instead.
    if (page.type === 'library' && p.type === 'library') {
      return (page.section ?? 'songs') === (p.section ?? 'songs');
    }
    const aKey = 'key' in page ? page.key : 'id' in page ? page.id : 'name' in page ? page.name : null;
    const bKey = 'key' in p ? p.key : 'id' in p ? p.id : 'name' in p ? p.name : null;
    return aKey === bKey;
  };

  const ariaCurrent = (active: boolean): 'page' | undefined => (active ? 'page' : undefined);

  const sectionItem = (section: 'songs' | 'albums' | 'artists' | 'recent', label: string, iconSize: number): JSX.Element => {
    const active = isPage({ type: 'library', section });
    return (
      <button
        type="button"
        className={`sidebar-item ${active ? 'active' : ''}`}
        aria-current={ariaCurrent(active)}
        onClick={() => {
          setTab('library');
          navigate({ type: 'library', section });
        }}
      >
        <MusicNoteIcon size={iconSize} /> {label}
      </button>
    );
  };

  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <div className="sidebar-brand">
        <img src="/favicon.svg" alt="" width={30} height={30} draggable={false} />
        <span>Vispr</span>
      </div>

      <button
        type="button"
        className="sidebar-dj-btn"
        onClick={openDj}
        aria-label="Open AI DJ to build a set from your library"
      >
        <span className="sidebar-dj-icon" aria-hidden="true"><SparklesIcon size={18} /></span>
        <span>
          <strong>AI DJ</strong>
          <small>Build a set from your library</small>
        </span>
      </button>

      <button
        type="button"
        className={`sidebar-item ${tab === 'listen' ? 'active' : ''}`}
        aria-current={ariaCurrent(tab === 'listen')}
        onClick={() => setTab('listen')}
      >
        <ListenIcon size={20} /> Listen Now
      </button>
      <button
        type="button"
        className={`sidebar-item ${tab === 'forYou' ? 'active' : ''}`}
        aria-current={ariaCurrent(tab === 'forYou')}
        onClick={() => setTab('forYou')}
      >
        <SparklesIcon size={20} /> For You
      </button>
      <button
        type="button"
        className={`sidebar-item ${tab === 'browse' ? 'active' : ''}`}
        aria-current={ariaCurrent(tab === 'browse')}
        onClick={() => setTab('browse')}
      >
        <BrowseIcon size={20} /> Browse
      </button>
      <button
        type="button"
        className={`sidebar-item ${tab === 'search' ? 'active' : ''}`}
        aria-current={ariaCurrent(tab === 'search')}
        onClick={() => setTab('search')}
      >
        <SearchIcon size={20} /> Search
      </button>

      <div className="sidebar-section-label">Library</div>
      {sectionItem('songs', 'Songs', 20)}
      {sectionItem('albums', 'Albums', 18)}
      {sectionItem('artists', 'Artists', 18)}
      {sectionItem('recent', 'Recently Added', 18)}

      <div className="sidebar-section-label">Playlists</div>
      {AUTO_PLAYLISTS.map((pl) => {
        const active = isPage({ type: 'playlist', id: pl.id });
        return (
          <button
            key={pl.id}
            type="button"
            className={`sidebar-item ${active ? 'active' : ''}`}
            aria-current={ariaCurrent(active)}
            onClick={() => navigate({ type: 'playlist', id: pl.id })}
          >
            <MusicNoteIcon size={16} /> {pl.name}
          </button>
        );
      })}
      {playlists.map((p) => {
        const active = isPage({ type: 'playlist', id: p.id });
        return (
          <button
            key={p.id}
            type="button"
            className={`sidebar-item ${active ? 'active' : ''}`}
            aria-current={ariaCurrent(active)}
            onClick={() => navigate({ type: 'playlist', id: p.id })}
          >
            <MusicNoteIcon size={16} /> {p.name}
          </button>
        );
      })}
      <button
        type="button"
        className={`sidebar-item ${isPage({ type: 'library', section: 'playlists' }) ? 'active' : ''}`}
        aria-current={ariaCurrent(isPage({ type: 'library', section: 'playlists' }))}
        disabled={status !== 'ready'}
        onClick={() => {
          setTab('library');
          navigate({ type: 'library', section: 'playlists' });
        }}
      >
        <PlusCircleIcon size={18} /> New Playlist
      </button>

      <button
        type="button"
        className={`sidebar-item sidebar-settings ${isPage({ type: 'settings' }) ? 'active' : ''}`}
        aria-current={ariaCurrent(isPage({ type: 'settings' }))}
        onClick={() => setTab('settings')}
      >
        <SettingsIcon size={20} /> Settings
      </button>
    </aside>
  );
}
