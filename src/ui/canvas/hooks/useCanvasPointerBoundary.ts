import { useCallback, useEffect, useRef, type PointerEvent } from 'react';

type CanvasEvent = { target: EventTarget | null; currentTarget: HTMLElement };

/** Only the image surface, workspace background and guide handles feed tools.
 * New overlays are chrome by default, including their noninteractive padding.
 */
export function isCanvasToolTarget(event: CanvasEvent): boolean {
  const { target, currentTarget } = event;
  return target === currentTarget || (target instanceof Element
    && target.parentElement === currentTarget
    && (target.hasAttribute('data-canvas-tool-surface') || target.hasAttribute('data-canvas-guide-id')));
}

export function useCanvasPointerBoundary() {
  const owners = useRef(new Map<number, boolean>());
  const onPointerDownCapture = useCallback((event: PointerEvent<HTMLElement>) => {
    // Capture observes the origin even when a child stops bubbling or captures
    // the pointer. Retargeted moves/releases cannot turn chrome into a tool drag.
    owners.current.set(event.pointerId, isCanvasToolTarget(event));
  }, []);
  const ownsPointerEvent = useCallback((event: PointerEvent<HTMLElement>) => (
    owners.current.get(event.pointerId) ?? isCanvasToolTarget(event)
  ), []);

  useEffect(() => {
    const release = (event: globalThis.PointerEvent) => {
      // React's bubble handlers must see ownership through the final release.
      queueMicrotask(() => owners.current.delete(event.pointerId));
    };
    const clear = () => owners.current.clear();
    window.addEventListener('pointerup', release, true);
    window.addEventListener('pointercancel', release, true);
    window.addEventListener('blur', clear);
    return () => {
      window.removeEventListener('pointerup', release, true);
      window.removeEventListener('pointercancel', release, true);
      window.removeEventListener('blur', clear);
    };
  }, []);
  return { onPointerDownCapture, ownsPointerEvent };
}
