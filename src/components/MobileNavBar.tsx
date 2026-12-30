import { useEffect, useRef } from 'react';
import type { JSX } from 'react';
import { ChevronLeftIcon } from './Icons';
import { LiquidGlass } from './ui/liquid-glass';

interface MobileNavBarProps {
  title: string;
  canGoBack: boolean;
  onBack: () => void;
}

/**
 * Sticky mobile header with an Apple Music-style scroll edge: transparent at
 * rest, then a refractive liquid-glass surface fades in as content scrolls
 * underneath it.
 */
export function MobileNavBar({ title, canGoBack, onBack }: MobileNavBarProps): JSX.Element {
  const ref = useRef<HTMLElement>(null);

  useEffect(() => {
    const el = ref.current;
    const scroller = el?.closest('.content-scroll');
    if (!el || !(scroller instanceof HTMLElement)) return;

    let raf = 0;
    const update = (): void => {
      raf = 0;
      el.classList.toggle('is-scrolled', scroller.scrollTop > 6);
    };
    const onScroll = (): void => {
      if (!raf) raf = window.requestAnimationFrame(update);
    };

    update();
    scroller.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', onScroll);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, []);

  return (
    <header ref={ref} className="navbar">
      <LiquidGlass
        aria-hidden="true"
        className="navbar-glass lg-app-glass"
        radius={0}
        bevelDepth={20}
        scale={18}
        aberration={4.5}
        frost={0.08}
        backdropBlur={0}
        tint={0.16}
      />
      <div className="navbar-inner">
        {canGoBack ? (
          <button type="button" className="navbar-btn navbar-back" onClick={onBack} aria-label="Back">
            <ChevronLeftIcon size={24} />
          </button>
        ) : (
          <span style={{ width: 44 }} />
        )}
        <span className="navbar-title">{title}</span>
        <span style={{ width: 44 }} />
      </div>
    </header>
  );
}
