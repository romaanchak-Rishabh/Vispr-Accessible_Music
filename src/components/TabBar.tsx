import type { CSSProperties, JSX } from 'react';
import { useUI } from '../store/ui';
import { ListenIcon, BrowseIcon, LibraryIcon, SearchIcon, SettingsIcon } from './Icons';
import { LiquidGlass } from './ui/liquid-glass';

const tabs = [
  { id: 'listen', label: 'Listen Now', icon: ListenIcon },
  // { id: 'forYou', label: 'For You', icon: SparklesIcon }, // Temporarily disabled
  { id: 'browse', label: 'Browse', icon: BrowseIcon },
  { id: 'library', label: 'Library', icon: LibraryIcon },
  { id: 'search', label: 'Search', icon: SearchIcon },
  { id: 'settings', label: 'Settings', icon: SettingsIcon }
] as const;

export function TabBar(): JSX.Element {
  const tab = useUI((s) => s.tab);
  const setTab = useUI((s) => s.setTab);
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === tab));
  const style = { '--tab-index': activeIndex } as CSSProperties;

  return (
    <nav className="tabbar" aria-label="Primary" style={style}>
      <LiquidGlass
        aria-hidden="true"
        className="tabbar-glass lg-app-glass"
        radius={32}
        bevelDepth={18}
        scale={34}
        aberration={4}
        frost={0.34}
        backdropBlur={18}
        tint={0.42}
      />
      <div className="tab-lens-track" aria-hidden="true">
        <LiquidGlass
          className="tab-lens lg-app-glass"
          radius={27}
          bevelDepth={14}
          scale={28}
          aberration={8}
          frost={0.22}
          backdropBlur={7}
          tint={0.16}
        />
      </div>
      <div className="tab-items">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className={`tab-item ${tab === t.id ? 'active' : ''}`}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => setTab(t.id)}
          >
            <span className="tab-icon-wrap">
              <t.icon size={25} />
            </span>
            <span className="tab-label">{t.label}</span>
          </button>
        ))}
      </div>
    </nav>
  );
}
