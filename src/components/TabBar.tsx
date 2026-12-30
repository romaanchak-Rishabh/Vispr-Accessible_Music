import { useEffect, useRef, type CSSProperties, type JSX } from 'react';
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
  const lensRef = useRef<HTMLDivElement>(null);
  const previousTab = useRef(tab);
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === tab));
  const style = { '--tab-index': activeIndex } as CSSProperties;

  // Jelly wobble when the lens changes slots: stretch toward the destination,
  // then settle with a couple of damped counter-stretches.
  useEffect(() => {
    if (previousTab.current === tab) return;
    const from = tabs.findIndex((t) => t.id === previousTab.current);
    const to = tabs.findIndex((t) => t.id === tab);
    previousTab.current = tab;
    const lens = lensRef.current;
    if (!lens || from < 0 || to < 0) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const direction = to > from ? 1 : -1;

    lens.getAnimations().forEach((animation) => {
      if (animation.id === 'tab-lens-jiggle') animation.cancel();
    });
    const wobble = lens.animate(
      [
        { scale: '1 1', rotate: '0deg', offset: 0 },
        { scale: '1.17 0.89', rotate: `${direction * 1.6}deg`, offset: 0.2 },
        { scale: '0.955 1.045', rotate: `${direction * -0.8}deg`, offset: 0.52 },
        { scale: '1.035 0.982', rotate: `${direction * 0.35}deg`, offset: 0.76 },
        { scale: '0.99 1.006', rotate: '0deg', offset: 0.9 },
        { scale: '1 1', rotate: '0deg', offset: 1 },
      ],
      { duration: 680, easing: 'cubic-bezier(0.22, 0.9, 0.3, 1)' },
    );
    wobble.id = 'tab-lens-jiggle';
  }, [tab]);

  return (
    <nav className="tabbar" aria-label="Primary" style={style}>
      <LiquidGlass
        aria-hidden="true"
        className="tabbar-glass lg-app-glass"
        radius={32}
        bevelDepth={18}
        scale={40}
        aberration={12}
        frost={0.18}
        backdropBlur={4}
        tint={0.26}
      />
      <div className="tab-lens-track" aria-hidden="true">
        <LiquidGlass
          ref={lensRef}
          className="tab-lens lg-app-glass"
          radius={27}
          bevelDepth={16}
          scale={30}
          aberration={16}
          frost={0.08}
          backdropBlur={1}
          tint={0.1}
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
