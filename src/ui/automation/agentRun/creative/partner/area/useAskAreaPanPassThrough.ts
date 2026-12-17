import { useEffect, useState, type RefObject } from 'react';

const CONTROL_SELECTOR = 'button, summary, a[href], select, [role="button"], [role="checkbox"], [role="radio"], [role="switch"], [role="tab"]';

function ownsSpace(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(CONTROL_SELECTOR)) return true;
  if (target instanceof HTMLElement && target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';
}

/**
 * Hands a wheel tick that landed on the marking surface to the photo's canvas element: the canvas zooms (and pinches,
 * and slides sideways) only for wheel events aimed at its own tool surface, and the marking surface is not one.
 * The copy keeps every field the canvas reads and bubbles from the canvas, so window listeners still hear one tick;
 * the original is stopped so it is not heard twice. Answers false when there is no canvas to hand it to.
 */
export function forwardAskAreaWheel(event: WheelEvent, surface: Element): boolean {
  const canvas = surface.closest('#canvas-workspace')?.querySelector(':scope > [data-canvas-tool-surface]');
  if (!canvas) return false;
  event.preventDefault();
  event.stopPropagation();
  canvas.dispatchEvent(new WheelEvent('wheel', {
    bubbles: true,
    cancelable: true,
    clientX: event.clientX,
    clientY: event.clientY,
    screenX: event.screenX,
    screenY: event.screenY,
    deltaX: event.deltaX,
    deltaY: event.deltaY,
    deltaZ: event.deltaZ,
    deltaMode: event.deltaMode,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
  }));
  return true;
}

/**
 * While Point or Brush is on, the marking surface takes every left press, so the canvas beneath never sees a
 * Space-drag pan. This reports `passing` while Space is held so the surface can set `pointer-events: none` and let
 * the canvas have the gesture. It never calls preventDefault on Space: the canvas's own Space handler must still see
 * the key. Wheel needs no stepping aside: a tick over the surface is handed to the canvas as it arrives
 * (`forwardAskAreaWheel`), so the first tick zooms too and pointer marks keep landing between ticks.
 */
export function useAskAreaPanPassThrough(enabled: boolean, surfaceRef: RefObject<HTMLElement | null>): boolean {
  const [space, setSpace] = useState(false);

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
    // Capture on window, not a listener on the surface: the surface node can be replaced while marking stays on.
    // Not passive, because the forwarded tick's original must not also scroll the page.
    const onWheel = (event: WheelEvent) => {
      const surface = surfaceRef.current;
      if (surface === null || !(event.target instanceof Node) || !surface.contains(event.target)) return;
      forwardAskAreaWheel(event, surface);
    };
    window.addEventListener('wheel', onWheel, { capture: true, passive: false });
    return () => window.removeEventListener('wheel', onWheel, true);
  }, [enabled, surfaceRef]);

  return enabled && space;
}
