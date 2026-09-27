import { useCallback, useEffect, useState, type RefObject } from 'react';

/**
 * Whether a horizontally scrolling row has content outside its box, and which
 * end of it is currently showing.
 *
 * `atStart`/`atEnd` are true when there is nothing to scroll, so a control
 * gated on `present` and disabled at its end is inert in every state where it
 * would do nothing.
 */
export interface HorizontalOverflow {
  readonly atEnd: boolean;
  readonly atStart: boolean;
  readonly present: boolean;
}

export const NO_HORIZONTAL_OVERFLOW: HorizontalOverflow = { atEnd: true, atStart: true, present: false };

export interface HorizontalOverflowControls {
  readonly overflow: HorizontalOverflow;
  /** Scrolls roughly one screenful of the row, clamped to a usable minimum. */
  readonly scrollByPage: (direction: 'next' | 'previous') => void;
}

/** Smallest useful step, so a narrow row still advances past a whole control. */
const MINIMUM_PAGE_PX = 160;
const PAGE_FRACTION = 0.75;

/**
 * Measures a horizontally scrolling row so its own overflow controls can be
 * rendered and armed.
 *
 * The row is watched three ways because no single one covers the whole class:
 * `scroll` reports the operator moving within the row, a `ResizeObserver` on
 * the viewport reports the window or a neighbouring panel changing how much
 * space it has, and the same observer on the row's first element child reports
 * the content itself growing or shrinking (a mode switch adding a menu, an
 * option group swapping out). Ordinary React renders cannot see any of the
 * three: every one of them changes layout without changing props.
 *
 * `setState` compares the three flags by value before publishing. That guard is
 * not a micro-optimisation — a `ResizeObserver` callback that publishes a fresh
 * object on every measurement re-renders the owner, which resizes the observed
 * element, which fires the callback again. The shipped Tool Options row had to
 * fix exactly that loop.
 */
export function useHorizontalOverflow(viewportRef: RefObject<HTMLElement | null>): HorizontalOverflowControls {
  const [overflow, setOverflow] = useState<HorizontalOverflow>(NO_HORIZONTAL_OVERFLOW);

  useEffect(() => {
    const viewport = viewportRef.current;

    if (!viewport) {
      return;
    }

    const refreshOverflow = () => {
      const maxScrollLeft = Math.max(0, viewport.scrollWidth - viewport.clientWidth);
      const next = {
        atEnd: viewport.scrollLeft >= maxScrollLeft - 1,
        atStart: viewport.scrollLeft <= 1,
        present: maxScrollLeft > 1,
      };

      setOverflow((current) => (
        current.atEnd === next.atEnd && current.atStart === next.atStart && current.present === next.present
          ? current
          : next
      ));
    };

    refreshOverflow();
    viewport.addEventListener('scroll', refreshOverflow, { passive: true });
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(refreshOverflow);
    observer?.observe(viewport);
    const content = viewport.firstElementChild;
    if (content) {
      observer?.observe(content);
    }

    return () => {
      viewport.removeEventListener('scroll', refreshOverflow);
      observer?.disconnect();
    };
  }, [viewportRef]);

  const scrollByPage = useCallback((direction: 'next' | 'previous') => {
    const viewport = viewportRef.current;

    if (!viewport) {
      return;
    }

    viewport.scrollBy({
      behavior: globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
      left: (direction === 'next' ? 1 : -1) * Math.max(MINIMUM_PAGE_PX, Math.floor(viewport.clientWidth * PAGE_FRACTION)),
    });
  }, [viewportRef]);

  return { overflow, scrollByPage };
}
