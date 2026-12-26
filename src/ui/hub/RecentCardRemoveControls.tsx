import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import { X } from 'lucide-react';

import type { RecentWork } from '@/ui/dialogs/recent/recentWork';
import { REMOVE_RECENT_COPY } from '@/ui/dialogs/recent/removeRecentWorkCopy';
import { IconButton } from '@/ui/primitives/IconButton';
import { motionStill } from '@/ui/primitives/motion';
import { Tooltip } from '@/ui/primitives/Tooltip';

/** Top-right action cluster on a recent card: hidden at rest on fine pointers, visible on hover or keyboard focus. */
export const RECENT_CARD_ACTION_CLUSTER = 'absolute right-2 top-2 flex items-center gap-1 opacity-0 transition-[opacity,transform] duration-[var(--mo-hover)] ease-pro group-hover:opacity-100 group-focus-within:opacity-100 motion-safe:group-hover:-translate-y-1 [@media(pointer:coarse)]:opacity-100';
export const RECENT_CARD_ACTION_BUTTON = '!bg-panel-raised shadow-floating hover:!bg-control-hover';

/** Plain Delete or Backspace (Mac Delete key) on a focused recent card. */
export function isRecentCardDeleteKey(event: ReactKeyboardEvent): boolean {
  return !event.defaultPrevented && !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey
    && !event.nativeEvent.isComposing && (event.key === 'Delete' || event.key === 'Backspace');
}

function escapeAttrValue(value: string): string {
  return typeof CSS !== 'undefined' && typeof CSS.escape === 'function'
    ? CSS.escape(value)
    : value.replace(/["\\]/g, '\\$&');
}

function focusFallbackAfterGridEmptied(
  section: HTMLElement | null,
  preferredId: string | null,
  previousId: string | null,
): void {
  if (!section?.isConnected) return;
  const preferred = preferredId ? section.querySelector<HTMLElement>(`[data-recent-card="${escapeAttrValue(preferredId)}"]`) : null;
  const previous = previousId ? section.querySelector<HTMLElement>(`[data-recent-card="${escapeAttrValue(previousId)}"]`) : null;
  const target = preferred
    ?? previous
    ?? section.querySelector<HTMLElement>('[data-recent-card]')
    ?? section.querySelector<HTMLElement>('[data-hub-card]:not([data-hub-card="door"])')
    ?? section.querySelector<HTMLElement>('[data-recents-open="true"]')
    ?? section.querySelector<HTMLElement>('[data-hub-card="door"]');
  target?.focus({ preventScroll: true });
}

interface PendingFocus {
  readonly removedId?: string;
  readonly preferredId: string | null;
  readonly fallbackIndex: number;
  readonly previousId: string | null;
  readonly section: HTMLElement | null;
  readonly sectionPreferredId: string | null;
  readonly sectionPreviousId: string | null;
}

/** Small × control for a recent photo card; appears on hover and when reached by Tab. */
export function RecentCardRemoveButton({
  work,
  tabIndex,
  onFocus,
  onRemoveClick,
}: {
  work: RecentWork;
  tabIndex: number;
  onFocus: () => void;
  onRemoveClick: () => void;
}) {
  return (
    <Tooltip content={REMOVE_RECENT_COPY.action} side="top">
      <IconButton
        className={RECENT_CARD_ACTION_BUTTON}
        data-recent-remove={work.id}
        label={REMOVE_RECENT_COPY.buttonLabel(work.name)}
        onClick={(event) => {
          event.stopPropagation();
          onRemoveClick();
        }}
        onFocus={onFocus}
        size="sm"
        tabIndex={tabIndex}
      >
        <X aria-hidden="true" className="h-3.5 w-3.5" />
      </IconButton>
    </Tooltip>
  );
}

/** Coordinates in-place confirmation, FLIP close-up animation and post-removal focus in a RecentCards grid. */
export function useRecentGridRemoval(
  works: readonly RecentWork[],
  gridRef: RefObject<HTMLDivElement | null>,
  setActiveId: (id: string | null) => void,
) {
  const [pendingId, setPendingId] = useState<string | null>(null);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [failedId, setFailedId] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const pendingFocusRef = useRef<PendingFocus | null>(null);
  const flipRectsRef = useRef<{ readonly removedId: string; readonly rects: Map<string, DOMRect> } | null>(null);

  // If the grid unmounts because its sole card was just removed, hand focus to the next card in the section.
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const plan = pendingFocusRef.current;
      if (!plan?.removedId) return;
      pendingFocusRef.current = null;
      window.requestAnimationFrame(() => {
        focusFallbackAfterGridEmptied(plan.section, plan.sectionPreferredId, plan.sectionPreviousId);
      });
    };
  }, []);

  // Close a stale prompt once its work leaves the grid (whether removed here or from outside).
  useEffect(() => {
    if (pendingId !== null && !works.some((work) => work.id === pendingId)) {
      setPendingId(null);
      setRemovingId((current) => current === pendingId ? null : current);
      setFailedId((current) => current === pendingId ? null : current);
    }
  }, [pendingId, works]);

  // After a removal (or cancel), calmly glide remaining cards into place and focus the next card.
  useLayoutEffect(() => {
    const grid = gridRef.current;
    const flip = flipRectsRef.current;
    if (flip && grid && !works.some((work) => work.id === flip.removedId)) {
      flipRectsRef.current = null;
      if (!motionStill()) {
        const wraps = grid.querySelectorAll<HTMLElement>('[data-recent-card-wrap]');
        const moving: { node: HTMLElement; dx: number; dy: number }[] = [];
        for (const node of wraps) {
          const id = node.dataset.recentCardWrap;
          const before = id ? flip.rects.get(id) : undefined;
          if (!before) continue;
          const after = node.getBoundingClientRect();
          const dx = before.left - after.left;
          const dy = before.top - after.top;
          if (Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) moving.push({ node, dx, dy });
        }
        if (moving.length > 0) {
          for (const { node, dx, dy } of moving) {
            node.style.transition = 'none';
            node.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
          }
          // Force style flush once so the inverse transform commits before transitioning back to identity.
          void grid.offsetHeight;
          for (const { node } of moving) {
            node.style.transition = 'transform var(--mo-move) var(--ease-out)';
            node.style.transform = '';
            let done = false;
            const cleanup = () => {
              if (done) return;
              done = true;
              node.removeEventListener('transitionend', onEnd);
              window.clearTimeout(timer);
              node.style.transition = '';
              node.style.transform = '';
            };
            const onEnd = (event: TransitionEvent) => {
              if (event.target === node && event.propertyName === 'transform') cleanup();
            };
            const timer = window.setTimeout(cleanup, 220);
            node.addEventListener('transitionend', onEnd);
          }
        }
      }
    }

    const focusPlan = pendingFocusRef.current;
    if (!focusPlan || !grid) return;
    if (focusPlan.removedId && works.some((work) => work.id === focusPlan.removedId)) return;
    pendingFocusRef.current = null;

    const targetId = (focusPlan.preferredId && works.some((work) => work.id === focusPlan.preferredId) ? focusPlan.preferredId : null)
      ?? works[focusPlan.fallbackIndex]?.id
      ?? (focusPlan.previousId && works.some((work) => work.id === focusPlan.previousId) ? focusPlan.previousId : null)
      ?? works[0]?.id
      ?? null;
    if (!targetId) {
      focusFallbackAfterGridEmptied(focusPlan.section, focusPlan.sectionPreferredId, focusPlan.sectionPreviousId);
      return;
    }
    setActiveId(targetId);
    const button = grid.querySelector<HTMLElement>(`[data-recent-card="${escapeAttrValue(targetId)}"]`);
    button?.focus({ preventScroll: true });
  }, [gridRef, pendingId, setActiveId, works]);

  const startRemove = (workId: string) => {
    if (removingId !== null) return;
    setActiveId(workId);
    setFailedId(null);
    setPendingId(workId);
  };

  const cancelRemove = (workId: string) => {
    if (removingId !== null) return;
    setPendingId(null);
    setFailedId(null);
    pendingFocusRef.current = {
      preferredId: workId,
      fallbackIndex: 0,
      previousId: null,
      section: null,
      sectionPreferredId: null,
      sectionPreviousId: null,
    };
    const button = gridRef.current?.querySelector<HTMLElement>(`[data-recent-card="${escapeAttrValue(workId)}"]`);
    if (button) {
      pendingFocusRef.current = null;
      button.focus({ preventScroll: true });
    }
  };

  const confirmRemove = async (work: RecentWork) => {
    if (removingId !== null) return;
    setRemovingId(work.id);
    setFailedId(null);

    const grid = gridRef.current;
    const section = grid?.closest<HTMLElement>('[data-hub-section], [data-recents-list]') ?? null;
    const index = works.findIndex((item) => item.id === work.id);
    const preferredId = index >= 0 ? works[index + 1]?.id ?? null : null;
    const previousId = index > 0 ? works[index - 1]?.id ?? null : null;
    const allWraps = section ? Array.from(section.querySelectorAll<HTMLElement>('[data-recent-card-wrap]')) : [];
    const globalIndex = allWraps.findIndex((el) => el.dataset.recentCardWrap === work.id);
    const sectionPreferredId = globalIndex >= 0 ? allWraps[globalIndex + 1]?.dataset.recentCardWrap ?? null : null;
    const sectionPreviousId = globalIndex > 0 ? allWraps[globalIndex - 1]?.dataset.recentCardWrap ?? null : null;

    const rects = new Map<string, DOMRect>();
    if (grid) {
      for (const node of grid.querySelectorAll<HTMLElement>('[data-recent-card-wrap]')) {
        const id = node.dataset.recentCardWrap;
        if (id && id !== work.id) rects.set(id, node.getBoundingClientRect());
      }
    }

    // Arm FLIP and post-removal focus before awaiting so synchronous store/inventory updates are caught on arrival.
    flipRectsRef.current = { removedId: work.id, rects };
    pendingFocusRef.current = {
      removedId: work.id,
      preferredId,
      fallbackIndex: Math.max(0, index),
      previousId,
      section,
      sectionPreferredId,
      sectionPreviousId,
    };

    let ok = false;
    try {
      const { removeRecentWork } = await import('@/ui/dialogs/recent/removeRecentWork');
      ok = await removeRecentWork(work);
    } catch {
      ok = false;
    }

    if (!mountedRef.current) return;
    if (!ok) {
      flipRectsRef.current = null;
      pendingFocusRef.current = null;
      setRemovingId(null);
      setFailedId(work.id);
    }
    // On success, keep pendingId/removingId until work.id leaves `works` so the card never flashes back.
  };

  return {
    pendingId,
    removingId,
    failedId,
    startRemove,
    cancelRemove,
    confirmRemove,
  };
}
