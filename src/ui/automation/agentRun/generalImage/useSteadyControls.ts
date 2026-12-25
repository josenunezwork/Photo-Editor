import { useEffect, useRef, type PointerEventHandler, type RefObject } from 'react';

/** How long after the pointer lets go the controls may still wait for the lines above them to come back to size. */
const SETTLE_MS = 4000;

/**
 * Keeps a group of sliders where they are on the screen while one is dragged. Every step of a drag makes a new draft,
 * and the lines above the sliders (its headline, "Checking…", its findings) grow and shrink with it, which moved the
 * slider out from under the pointer. The section slides over or away from those lines by as much as they changed,
 * before the frame is painted, and goes back to its place once they are as they were, on a scroll, or after a while.
 */
export function useSteadyControls(section: RefObject<HTMLElement | null>, controls: RefObject<HTMLElement | null>): PointerEventHandler<HTMLElement> {
  const stop = useRef<(() => void) | null>(null);
  useEffect(() => () => stop.current?.(), []);
  return event => {
    if (event.button > 0 || typeof requestAnimationFrame !== 'function') return;
    const moving = section.current, held = controls.current;
    if (!moving || !held) return;
    // A second drag before the first has settled keeps the shift in force and holds the place the pointer is at now.
    let shift = Number.parseFloat(moving.style.marginTop) || 0;
    stop.current?.();
    const place = held.getBoundingClientRect().top;
    if (shift !== 0) moving.style.marginTop = `${String(shift)}px`;
    let releasedAt: number | null = null, frame = 0;
    const end = () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('wheel', end, true);
      moving.style.marginTop = '';
      moving.style.boxShadow = '';
      stop.current = null;
    };
    const release = () => { releasedAt = performance.now(); };
    const hold = () => {
      const drift = held.getBoundingClientRect().top - place;
      if (Math.abs(drift) > 0.5) {
        shift -= drift;
        moving.style.marginTop = `${String(shift)}px`;
        // The gap's worth of panel round the section covers a line it cuts in half.
        moving.style.boxShadow = '0 0 0 8px var(--bg-panel)';
      }
      if (releasedAt !== null && (Math.abs(shift) <= 0.5 || performance.now() - releasedAt > SETTLE_MS)) { end(); return; }
      frame = requestAnimationFrame(hold);
    };
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('wheel', end, { capture: true, passive: true });
    stop.current = end;
    frame = requestAnimationFrame(hold);
  };
}
