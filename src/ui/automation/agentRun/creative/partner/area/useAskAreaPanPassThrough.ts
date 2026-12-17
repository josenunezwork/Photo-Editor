import { useEffect, useRef, useState, type RefObject } from 'react';

/** After the first wheel tick over the marking surface, the surface steps aside this long so the canvas gets the rest. */
export const ASK_AREA_WHEEL_PASS_MS = 250;

const CONTROL_SELECTOR = 'button, summary, a[href], select, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]';

function ownsSpace(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(CONTROL_SELECTOR)) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * While Point or Brush is on, the marking surface takes every left press, so the canvas beneath never sees a
 * Space-drag pan or a wheel zoom. This reports `passing` while Space is held (or just after a wheel tick over the
 * surface) so the surface can set `pointer-events: none` and let the canvas have the gesture.
 * It never calls preventDefault: the canvas's own Space handler must still see the key. The wheel hold exists because a
 * wheel event over the surface is not a canvas target, so only the ticks after the first can reach the canvas.
 */
export function useAskAreaPanPassThrough(enabled: boolean, surfaceRef: RefObject<HTMLElement | null>): boolean {
  const [space, setSpace] = useState(false);
  const [wheel, setWheel] = useState(false);
  const wheelTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wheelHeld = useRef(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.code !== 'Space' || event.repeat || event.isComposing || event.keyCode === 229
        || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || ownsSpace(event.target)) return;
      setSpace(true);
    };
    const onKeyUp = (event: KeyboardEvent) => {
      if (event.code === 'Space') setSpace(false);
    };
    const clear = () => setSpace(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', clear);
      setSpace(false);
    };
  }, [enabled]);

  useEffect(() => {
    if (!enabled) return undefined;
    const onWheel = (event: WheelEvent) => {
      const surface = surfaceRef.current;
      const overSurface = surface !== null && event.target instanceof Node && surface.contains(event.target);
      if (!wheelHeld.current && !overSurface) return;
      if (!wheelHeld.current) {
        wheelHeld.current = true;
        setWheel(true);
      }
      if (wheelTimer.current !== null) clearTimeout(wheelTimer.current);
      wheelTimer.current = setTimeout(() => {
        wheelTimer.current = null;
        wheelHeld.current = false;
        setWheel(false);
      }, ASK_AREA_WHEEL_PASS_MS);
    };
    window.addEventListener('wheel', onWheel, { capture: true, passive: true });
    return () => {
      window.removeEventListener('wheel', onWheel, true);
      if (wheelTimer.current !== null) clearTimeout(wheelTimer.current);
      wheelTimer.current = null;
      wheelHeld.current = false;
      setWheel(false);
    };
  }, [enabled, surfaceRef]);

  return enabled && (space || wheel);
}
