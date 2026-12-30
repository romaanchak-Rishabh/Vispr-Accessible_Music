import type { JSX, ReactNode } from 'react';
import { useUI, type Page } from '../store/ui';
import { useLibrary } from '../store/library';
import { AUTO_PLAYLISTS } from '../store/library';
import { ListenIcon, SparklesIcon, BrowseIcon, SearchIcon, MusicNoteIcon, PlusCircleIcon, SettingsIcon } from './Icons';
import { LiquidGlass } from './ui/liquid-glass';

function ActiveGlass(): JSX.Element {
  return (
    <LiquidGlass
      aria-hidden="true"
      className="sidebar-active-glass lg-app-glass"
      radius={10}
      bevelDepth={12}
      scale={26}
      aberration={12}
      frost={0.08}
      backdropBlur={2}
      tint={0.08}
    />
  );
}

function ItemContent({ icon, children }: { icon: ReactNode; children: ReactNode }): JSX.Element {
  return (
    <span className="sidebar-item-inner">
      {icon}
      <span>{children}</span>
    </span>
  );
}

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
    // Library sub-pages have no key/id/name - compare their section instead.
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
        {active && <ActiveGlass />}
        <ItemContent icon={<MusicNoteIcon size={iconSize} />}>{label}</ItemContent>
      </button>
    );
  };

  const navItem = (id: 'listen' | 'forYou' | 'browse' | 'search', label: string, icon: ReactNode): JSX.Element => {
    const active = tab === id;
    return (
      <button
        type="button"
        className={`sidebar-item ${active ? 'active' : ''}`}
        aria-current={ariaCurrent(active)}
        onClick={() => setTab(id)}
      >
        {active && <ActiveGlass />}
        <ItemContent icon={icon}>{label}</ItemContent>
      </button>
    );
  };

  return (
    <aside className="sidebar" aria-label="Primary navigation">
      <div className="sidebar-glass" aria-hidden="true" />
      <div className="sidebar-scroll">
        <div className="sidebar-brand">
          <img src="/favicon.svg" alt="" width={30} height={30} draggable={false} />
          <span>Vispr</span>
        </div>

        <button
          type="button"
          className="sidebar-dj-btn"
          onClick={openDj}
          aria-label="Open DJ to build a set"
        >
          <span className="sidebar-dj-icon" aria-hidden="true"><SparklesIcon size={16} /></span>
          <span>
            DJ
          </span>
        </button>

        {navItem('listen', 'Listen Now', <ListenIcon size={20} />)}
        {navItem('forYou', 'For You', <SparklesIcon size={20} />)}
        {navItem('browse', 'Browse', <BrowseIcon size={20} />)}
        {navItem('search', 'Search', <SearchIcon size={20} />)}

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
              {active && <ActiveGlass />}
              <ItemContent icon={<MusicNoteIcon size={16} />}>{pl.name}</ItemContent>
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
              {active && <ActiveGlass />}
              <ItemContent icon={<MusicNoteIcon size={16} />}>{p.name}</ItemContent>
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
          {isPage({ type: 'library', section: 'playlists' }) && <ActiveGlass />}
          <ItemContent icon={<PlusCircleIcon size={18} />}>New Playlist</ItemContent>
        </button>

        <button
          type="button"
          className={`sidebar-item sidebar-settings ${isPage({ type: 'settings' }) ? 'active' : ''}`}
          aria-current={ariaCurrent(isPage({ type: 'settings' }))}
          onClick={() => setTab('settings')}
        >
          {isPage({ type: 'settings' }) && <ActiveGlass />}
          <ItemContent icon={<SettingsIcon size={20} />}>Settings</ItemContent>
        </button>
      </div>
    </aside>
  );
}
