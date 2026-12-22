import { useLayoutEffect, useRef, type RefObject } from 'react';

/** The attribute a control carries so a gliding mark can find it inside its container. */
export const GLIDE_TARGET_ATTRIBUTE = 'data-glide-target';

/**
 * Moves one absolutely positioned mark onto the control whose
 * `data-glide-target` equals `activeKey`, so a selection glides between
 * neighbours (`--motion-glide`, instant under reduced motion) instead of
 * jumping. The mark is placed by transform and size only, outside React
 * state, so a move costs no layout of its neighbours. It jumps without the
 * glide when it first appears and when the container's layout changes (a
 * resize, a column change), and hides when no control matches.
 *
 * The container must be the mark's offset parent (`position: relative`), and
 * the marked controls must paint above it (positioned, later in the DOM).
 */
export function useGlidingMark(
  containerRef: RefObject<HTMLElement | null>,
  markRef: RefObject<HTMLElement | null>,
  activeKey: string | null,
  /** Changes when the set or arrangement of controls changes; re-seats the mark without a glide. */
  layoutKey = '',
): void {
  const keyRef = useRef(activeKey);
  keyRef.current = activeKey;
  const placeRef = useRef<((glide: boolean) => void) | null>(null);

  useLayoutEffect(() => {
    const container = containerRef.current;
    const mark = markRef.current;
    if (!container || !mark) return undefined;

    const place = (glide: boolean) => {
      const key = keyRef.current;
      const target = key === null ? null
        : Array.from(container.querySelectorAll<HTMLElement>(`[${GLIDE_TARGET_ATTRIBUTE}]`)).find((node) => node.getAttribute(GLIDE_TARGET_ATTRIBUTE) === key) ?? null;
      if (!target || target.offsetParent !== container) {
        mark.style.opacity = '0';
        mark.dataset.glidePlaced = 'false';
        return;
      }
      const jump = !glide || mark.dataset.glidePlaced !== 'true';
      if (jump) mark.style.transition = 'none';
      mark.style.width = `${target.offsetWidth}px`;
      mark.style.height = `${target.offsetHeight}px`;
      mark.style.transform = `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
      mark.style.opacity = '1';
      mark.dataset.glidePlaced = 'true';
      if (jump) {
        // Commit the jump before the transition is restored, or the browser would animate it.
        void mark.offsetWidth;
        mark.style.transition = '';
      }
    };
    placeRef.current = place;
    place(false);

    // True while the mark sits where it was last put and still has its control's size. A mark seated while its
    // container was not laid out (inside a closed disclosure) was sized from stale boxes and fails this once it opens.
    const seated = () => {
      const key = keyRef.current;
      const target = key === null ? null
        : Array.from(container.querySelectorAll<HTMLElement>(`[${GLIDE_TARGET_ATTRIBUTE}]`)).find((node) => node.getAttribute(GLIDE_TARGET_ATTRIBUTE) === key) ?? null;
      if (!target || target.offsetParent !== container) return mark.dataset.glidePlaced !== 'true';
      return mark.dataset.glidePlaced === 'true' && mark.style.width === `${target.offsetWidth}px` && mark.style.height === `${target.offsetHeight}px`
        && mark.style.transform === `translate(${target.offsetLeft}px, ${target.offsetTop}px)`;
    };

    // A layout change (resize, one column to two) re-seats the mark without a glide.
    // The observer's first report is the size it started with, not a change, unless the mark was seated before
    // the container had a layout: a hidden container reports for the first time when it is shown.
    let seen: string | null = null;
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      const size = `${container.clientWidth}:${container.clientHeight}`;
      if (seen === null ? !seated() : seen !== size) place(false);
      seen = size;
    });
    resize?.observe(container);
    // A choice made while a closed disclosure hides the container seats the mark from stale boxes, and opening it at the
    // same size reports no resize: coming into view is the one signal left.
    const shown = typeof IntersectionObserver === 'undefined' ? null : new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting) && !seated()) place(false);
    });
    shown?.observe(container);
    return () => { resize?.disconnect(); shown?.disconnect(); placeRef.current = null; };
  }, [containerRef, markRef]);

  useLayoutEffect(() => {
    placeRef.current?.(true);
  }, [activeKey]);

  useLayoutEffect(() => {
    placeRef.current?.(false);
  }, [layoutKey]);
}
