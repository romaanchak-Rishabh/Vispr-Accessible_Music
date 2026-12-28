import { useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import Sortable from 'sortablejs';
import type { CuratedCatalogTrack } from '../../lib/curatedCatalog';
import { haptic } from '../../lib/haptics';
import { track as trackEvent } from '../../lib/analytics';
import type { DjPlayback } from './useDjPlayback';

/**
 * Wires SortableJS drag-reordering for the "Up next" list. SortableJS handles
 * touch dragging with a GPU-friendly fallback clone and smooth sibling
 * transforms; Motion's Reorder was too heavy for large queues on phones.
 */
export function useUpNextReorder(playback: DjPlayback, active: boolean): RefObject<HTMLOListElement> {
  const listRef = useRef<HTMLOListElement | null>(null);
  const { catalogSet, applyOrder } = playback;

  const handleReorder = (nextIds: string[]): void => {
    if (catalogSet.length === 0) return;
    const bySong = new Map(catalogSet.map((t) => [t.songId, t]));
    const next = nextIds
      .map((id) => bySong.get(id))
      .filter((t): t is CuratedCatalogTrack => Boolean(t));
    if (next.length !== catalogSet.length) return;
    const fromIndex = catalogSet.findIndex((t, i) => t.songId !== next[i]?.songId);
    const movedId = fromIndex >= 0 ? catalogSet[fromIndex].songId : undefined;
    const toIndex = movedId ? next.findIndex((t) => t.songId === movedId) : -1;
    if (fromIndex >= 0 && toIndex >= 0) {
      trackEvent('dj_queue_reordered', {
        method: 'drag',
        from_index: fromIndex,
        to_index: toIndex,
        track_count: next.length,
      });
    }
    applyOrder(next);
  };

  const reorderHandlerRef = useRef(handleReorder);
  reorderHandlerRef.current = handleReorder;
  const hasRows = active && catalogSet.length > 0;

  useEffect(() => {
    const list = listRef.current;
    if (!hasRows || !list) return;
    const sortable = Sortable.create(list, {
      animation: 180,
      easing: 'cubic-bezier(0.22, 1, 0.36, 1)',
      handle: '.dj-drag-handle',
      draggable: '.dj-upnext-item',
      forceFallback: true,
      fallbackOnBody: true,
      fallbackTolerance: 3,
      fallbackClass: 'dj-sortable-fallback',
      ghostClass: 'dj-sortable-ghost',
      chosenClass: 'dj-sortable-chosen',
      dragClass: 'dj-sortable-drag',
      swapThreshold: 0.65,
      invertSwap: false,
      touchStartThreshold: 4,
      scroll: true,
      scrollSensitivity: 80,
      scrollSpeed: 16,
      bubbleScroll: true,
      delay: 0,
      delayOnTouchOnly: false,
      onStart: () => {
        haptic('medium');
        document.body.classList.add('dj-reordering');
      },
      onEnd: (evt) => {
        document.body.classList.remove('dj-reordering');
        const { oldIndex, newIndex } = evt;
        if (oldIndex == null || newIndex == null || oldIndex === newIndex) return;
        const nextIds = Array.from(list.children)
          .map((el) => (el as HTMLElement).getAttribute('data-song-id'))
          .filter((id): id is string => Boolean(id));
        reorderHandlerRef.current(nextIds);
        haptic('success');
      },
    });
    return () => {
      document.body.classList.remove('dj-reordering');
      sortable.destroy();
    };
  }, [hasRows]);

  return listRef;
}
