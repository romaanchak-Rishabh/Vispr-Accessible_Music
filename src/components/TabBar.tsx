import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type JSX,
  type PointerEvent as ReactPointerEvent,
} from 'react';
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

type TabId = (typeof tabs)[number]['id'];

const JIGGLE_ID = 'tab-lens-jiggle';
const SNAP_ID = 'tab-lens-snap';
const DRAG_THRESHOLD = 6;
const SPRING_EASE = 'cubic-bezier(0.22, 1.28, 0.36, 1)';

type DragState = {
  pointerId: number;
  source: 'pointer' | 'touch';
  startX: number;
  startY: number;
  lastX: number;
  lastT: number;
  velocityX: number;
  moved: boolean;
  currentX: number;
  stretch: number;
  rot: number;
};

type DragMotion = {
  x: number;
  targetX: number;
  stretch: number;
  targetStretch: number;
  rot: number;
  targetRot: number;
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
}

/** A quick flick commits to the neighbouring tab even before the lens crosses the midpoint. */
function resolveDropIndex(velocityX: number, previewIndex: number): number {
  if (Math.abs(velocityX) < 0.55) return previewIndex;
  return clamp(previewIndex + (velocityX > 0 ? 1 : -1), 0, tabs.length - 1);
}

export function TabBar(): JSX.Element {
  const tab = useUI((s) => s.tab);
  const setTab = useUI((s) => s.setTab);
  const navRef = useRef<HTMLElement>(null);
  const itemsRef = useRef<HTMLDivElement>(null);
  const lensRef = useRef<HTMLDivElement>(null);
  const previousTab = useRef(tab);
  const [previewIndex, setPreviewIndex] = useState<number | null>(null);
  const previewRef = useRef<number | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const motionRef = useRef<DragMotion>({ x: 0, targetX: 0, stretch: 0, targetStretch: 0, rot: 0, targetRot: 0 });
  const rafRef = useRef<number | null>(null);
  const skipWobbleRef = useRef(false);
  const suppressClickRef = useRef(false);
  const activeIndex = Math.max(0, tabs.findIndex((t) => t.id === tab));
  const style = { '--tab-index': activeIndex } as CSSProperties;

  const cancelLensAnimations = useCallback(() => {
    navRef.current?.classList.remove('is-snapping');
    const lens = lensRef.current;
    if (!lens) return;
    lens.getAnimations().forEach((animation) => {
      if (animation.id === JIGGLE_ID || animation.id === SNAP_ID) animation.cancel();
    });
  }, []);

  const getMetrics = useCallback(() => {
    const lens = lensRef.current;
    const track = lens?.parentElement;
    if (!lens || !track) return null;
    const rect = track.getBoundingClientRect();
    return { lens, track, rect, slot: rect.width / tabs.length };
  }, []);

  // Jelly wobble when the lens changes slots: stretch toward the destination,
  // then settle with a couple of damped counter-stretches.
  useEffect(() => {
    if (previousTab.current === tab) return;
    const from = tabs.findIndex((t) => t.id === previousTab.current);
    const to = tabs.findIndex((t) => t.id === tab);
    previousTab.current = tab;
    const lens = lensRef.current;
    if (!lens || from < 0 || to < 0) return;
    if (skipWobbleRef.current) {
      skipWobbleRef.current = false;
      return;
    }
    if (prefersReducedMotion()) return;
    const direction = to > from ? 1 : -1;
    const nav = navRef.current;
    nav?.classList.remove('is-dragging', 'is-snapping');
    lens.style.transform = '';
    cancelLensAnimations();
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
    wobble.id = JIGGLE_ID;
  }, [tab, cancelLensAnimations]);

  useEffect(
    () => () => {
      if (rafRef.current !== null) window.cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  // Snap the dragged lens into its slot with a directional stretch, overshoot
  // and squash — the same liquid body language as the tab-change wobble.
  const snapLens = useCallback(
    (fromX: number, fromStretch: number, fromRot: number, targetIndex: number) => {
      const lens = lensRef.current;
      const nav = navRef.current;
      const metrics = getMetrics();
      if (!lens || !nav || !metrics) return;
      lens.style.transform = '';
      if (prefersReducedMotion()) {
        nav.classList.remove('is-dragging', 'is-snapping');
        return;
      }
      cancelLensAnimations();
      nav.classList.remove('is-dragging');
      nav.classList.add('is-snapping');
      const { slot, rect } = metrics;
      const toX = targetIndex * slot;
      const dx = toX - fromX;
      const dir = dx >= 0 ? 1 : -1;
      const distance = Math.abs(dx);
      const stretch = Math.max(fromStretch, Math.min(0.22, 0.1 + (distance / slot) * 0.045));
      const overshoot = clamp(distance * 0.075 + stretch * 14, 2, Math.min(slot * 0.16, 14));
      const frames: Keyframe[] = [
        {
          transform: `translate3d(${fromX}px, 0, 0) scale(${1 + fromStretch}, ${1 - fromStretch * 0.72}) rotate(${fromRot}deg)`,
          offset: 0,
        },
        {
          transform: `translate3d(${fromX + dx * 0.6}px, 0, 0) scale(${1 + stretch}, ${1 - stretch * 0.72}) rotate(${dir * 1.3}deg)`,
          offset: 0.3,
        },
        {
          transform: `translate3d(${clamp(toX + dir * overshoot, 0, rect.width - slot)}px, 0, 0) scale(1.045, 0.97) rotate(${dir * -0.7}deg)`,
          offset: 0.58,
        },
        {
          transform: `translate3d(${clamp(toX - dir * overshoot * 0.45, 0, rect.width - slot)}px, 0, 0) scale(0.975, 1.02) rotate(${dir * 0.25}deg)`,
          offset: 0.8,
        },
        { transform: `translate3d(${toX}px, 0, 0) scale(1, 1) rotate(0deg)`, offset: 1 },
      ];
      const animation = lens.animate(frames, { duration: 640, easing: SPRING_EASE });
      animation.id = SNAP_ID;
      animation.addEventListener('finish', () => {
        nav.classList.remove('is-snapping');
        animation.cancel();
      });
      animation.addEventListener('cancel', () => {
        if (!nav.querySelector('.tab-lens')?.getAnimations().some((a) => a.id === SNAP_ID && a.playState === 'running')) {
          nav.classList.remove('is-snapping');
        }
      });
    },
    [cancelLensAnimations, getMetrics],
  );

  const stopRaf = () => {
    if (rafRef.current !== null) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
  };

  const runRaf = () => {
    stopRaf();
    const step = () => {
      const drag = dragRef.current;
      const motion = motionRef.current;
      const metrics = getMetrics();
      if (!drag?.moved || !metrics) {
        rafRef.current = null;
        return;
      }
      motion.x += (motion.targetX - motion.x) * 0.48;
      motion.targetStretch *= 0.92;
      motion.targetRot *= 0.92;
      motion.stretch += (motion.targetStretch - motion.stretch) * 0.48;
      motion.rot += (motion.targetRot - motion.rot) * 0.34;
      const sx = 1 + motion.stretch;
      const sy = 1 - motion.stretch * 0.72;
      metrics.lens.style.transform = `translate3d(${motion.x.toFixed(2)}px, 0, 0) scale(${sx.toFixed(4)}, ${sy.toFixed(4)}) rotate(${motion.rot.toFixed(3)}deg)`;
      drag.currentX = motion.x;
      drag.stretch = motion.stretch;
      drag.rot = motion.rot;
      rafRef.current = window.requestAnimationFrame(step);
    };
    rafRef.current = window.requestAnimationFrame(step);
  };

  const beginDrag = (clientX: number, clientY: number, source: DragState['source'], id: number) => {
    const metrics = getMetrics();
    if (!metrics) return;
    suppressClickRef.current = false;
    cancelLensAnimations();
    const computed = getComputedStyle(metrics.lens);
    const matrix = new DOMMatrixReadOnly(computed.transform === 'none' ? undefined : computed.transform);
    const x = clamp(matrix.e, 0, Math.max(0, metrics.rect.width - metrics.slot));
    dragRef.current = {
      pointerId: id,
      source,
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastT: performance.now(),
      velocityX: 0,
      moved: false,
      currentX: x,
      stretch: 0,
      rot: 0,
    };
    motionRef.current = { x, targetX: x, stretch: 0, targetStretch: 0, rot: 0, targetRot: 0 };
  };

  const moveDrag = (clientX: number, clientY: number) => {
    const drag = dragRef.current;
    const metrics = getMetrics();
    if (!drag || !metrics) return;
    const now = performance.now();
    if (!drag.moved) {
      const dx = clientX - drag.startX;
      const dy = clientY - drag.startY;
      if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
      drag.moved = true;
      navRef.current?.classList.add('is-dragging');
      // Re-sync in case the lens was mid-transition when the drag crossed the threshold.
      const computed = getComputedStyle(metrics.lens);
      const matrix = new DOMMatrixReadOnly(computed.transform === 'none' ? undefined : computed.transform);
      const startX = clamp(matrix.e, 0, Math.max(0, metrics.rect.width - metrics.slot));
      drag.currentX = startX;
      drag.lastX = clientX;
      drag.lastT = now;
      motionRef.current = { x: startX, targetX: startX, stretch: 0, targetStretch: 0, rot: 0, targetRot: 0 };
      runRaf();
    }

    const rawX = clientX - metrics.rect.left - metrics.slot / 2;
    const targetX = clamp(rawX, 0, Math.max(0, metrics.rect.width - metrics.slot));
    const dt = Math.max(1, now - drag.lastT);
    const instant = (clientX - drag.lastX) / dt;
    drag.velocityX = drag.velocityX * 0.55 + instant * 0.45;
    drag.lastX = clientX;
    drag.lastT = now;
    const motion = motionRef.current;
    motion.targetX = targetX;
    motion.targetStretch = clamp(Math.max(0.03, Math.abs(drag.velocityX) * 0.32), 0, 0.26);
    motion.targetRot = clamp(drag.velocityX * -4.5, -4, 4);

    const preview = clamp(Math.round(targetX / metrics.slot), 0, tabs.length - 1);
    if (preview !== previewRef.current) {
      previewRef.current = preview;
      setPreviewIndex(preview);
    }
  };

  const endDrag = (cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag) return;
    dragRef.current = null;
    stopRaf();
    if (!drag.moved) return;
    // Swallow the synthetic click that follows this drag, even if the browser
    // delivers it a beat after the pointer/touch ends.
    suppressClickRef.current = true;
    const velocityX = performance.now() - drag.lastT > 90 ? 0 : drag.velocityX;
    const targetIndex = cancelled ? activeIndex : resolveDropIndex(velocityX, previewRef.current ?? activeIndex);
    previewRef.current = null;
    setPreviewIndex(null);
    const targetTab = tabs[targetIndex];
    if (!cancelled && targetTab.id !== tab) {
      skipWobbleRef.current = true;
      setTab(targetTab.id);
    }
    snapLens(drag.currentX, drag.stretch, drag.rot, targetIndex);
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== 'touch' && event.button !== 0) return;
    // Native touch handlers drive touch input; if the browser also sends a
    // pointerdown for the same finger, let the touch stream win.
    const existing = dragRef.current;
    if (event.pointerType === 'touch' && existing?.source === 'touch') return;
    beginDrag(event.clientX, event.clientY, 'pointer', event.pointerId);
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag || drag.source !== 'pointer' || event.pointerId !== drag.pointerId) return;
    const wasMoved = drag.moved;
    moveDrag(event.clientX, event.clientY);
    if (!wasMoved && drag.moved) {
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Pointer capture can fail if the pointer was already released.
      }
    }
  };

  const finishPointer = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = dragRef.current;
    if (!drag || drag.source !== 'pointer' || event.pointerId !== drag.pointerId) return;
    if (drag.moved && event.currentTarget.hasPointerCapture?.(event.pointerId)) {
      try {
        event.currentTarget.releasePointerCapture(event.pointerId);
      } catch {
        // Ignore capture releases for pointers that already ended.
      }
    }
    endDrag(cancelled);
  };

  const handlePointerLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag?.source === 'pointer' && !drag.moved && event.pointerType === 'mouse') {
      dragRef.current = null;
    }
  };

  // iOS Safari cancels pointer streams on draggable buttons unless touch events
  // are handled directly with non-passive listeners. Touch taps still fall
  // through to click; only after the drag threshold do we preventDefault.
  const touchActionsRef = useRef({ beginDrag, moveDrag, endDrag });
  touchActionsRef.current = { beginDrag, moveDrag, endDrag };

  useEffect(() => {
    const el = itemsRef.current;
    if (!el) return;
    const findTouch = (list: TouchList, id: number): Touch | null => {
      for (let i = 0; i < list.length; i++) {
        if (list[i].identifier === id) return list[i];
      }
      return null;
    };
    const onTouchStart = (event: TouchEvent) => {
      if (event.touches.length !== 1) return;
      const touch = event.changedTouches[0] ?? event.touches[0];
      if (!touch) return;
      const drag = dragRef.current;
      if (drag?.source === 'pointer' && drag.moved) return;
      touchActionsRef.current.beginDrag(touch.clientX, touch.clientY, 'touch', touch.identifier);
    };
    const onTouchMove = (event: TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.source !== 'touch') return;
      const touch = findTouch(event.changedTouches, drag.pointerId) ?? findTouch(event.touches, drag.pointerId);
      if (!touch) return;
      touchActionsRef.current.moveDrag(touch.clientX, touch.clientY);
      if (dragRef.current?.moved && event.cancelable) event.preventDefault();
    };
    const onTouchEnd = (event: TouchEvent) => {
      const drag = dragRef.current;
      if (!drag || drag.source !== 'touch') return;
      if (!findTouch(event.changedTouches, drag.pointerId)) return;
      if (drag.moved && event.cancelable) event.preventDefault();
      touchActionsRef.current.endDrag(event.type === 'touchcancel');
    };
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd, { passive: false });
    el.addEventListener('touchcancel', onTouchEnd, { passive: false });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  const handleTabClick = (id: TabId) => {
    cancelLensAnimations();
    setTab(id);
  };

  return (
    <nav
      ref={navRef}
      className="tabbar"
      aria-label="Primary"
      style={style}
    >
      <LiquidGlass
        aria-hidden="true"
        className="tabbar-glass lg-app-glass"
        radius={0}
        bevelDepth={30}
        scale={26}
        aberration={6}
        frost={0.08}
        backdropBlur={0}
        tint={0.08}
      />
      <div className="tab-lens-track" aria-hidden="true">
        <LiquidGlass
          ref={lensRef}
          className="tab-lens lg-app-glass"
          radius={27}
          bevelDepth={26}
          scale={22}
          aberration={6}
          frost={0.06}
          backdropBlur={0}
          tint={0.05}
        />
      </div>
      <div
        ref={itemsRef}
        className="tab-items"
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={(event) => finishPointer(event, false)}
        onPointerCancel={(event) => finishPointer(event, true)}
        onPointerLeave={handlePointerLeave}
        onKeyDownCapture={() => {
          suppressClickRef.current = false;
        }}
        onClickCapture={(event) => {
          if (!suppressClickRef.current) return;
          suppressClickRef.current = false;
          event.preventDefault();
          event.stopPropagation();
        }}
      >
        {tabs.map((t, index) => (
          <button
            key={t.id}
            type="button"
            className={`tab-item ${tab === t.id && previewIndex === null ? 'active' : ''} ${previewIndex === index ? 'is-preview' : ''}`}
            aria-current={tab === t.id ? 'page' : undefined}
            onClick={() => handleTabClick(t.id)}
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
