import { useCallback, useLayoutEffect, useRef } from 'react';

// Chromium encodes pinch scale in ctrl+wheel deltas as -100 * ln(scale).
export function pinchWheelFactor(deltaY: number): number {
  return Math.exp(-deltaY / 100);
}

export function useNativeWheelRef(onWheel: (event: WheelEvent) => void) {
  const latestHandler = useRef(onWheel);
  const unbind = useRef<(() => void) | undefined>(undefined);

  useLayoutEffect(() => {
    latestHandler.current = onWheel;
  }, [onWheel]);

  return useCallback((element: HTMLElement | null) => {
    unbind.current?.();
    unbind.current = undefined;
    if (!element) return;

    const handleWheel = (event: WheelEvent) => latestHandler.current(event);
    // React's passive wheel listener cannot cancel the browser's page pinch.
    element.addEventListener('wheel', handleWheel, { passive: false });
    unbind.current = () => element.removeEventListener('wheel', handleWheel);
  }, []);
}
