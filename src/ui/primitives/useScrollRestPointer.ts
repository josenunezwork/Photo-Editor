import { useCallback, useEffect, useRef, type RefObject } from 'react';

type ContainerSource = RefObject<HTMLElement | null> | (() => HTMLElement | null);

interface ScrollRestSubscriber {
  readonly readContainer: (() => HTMLElement | null) | undefined;
  readonly onScrollRest: () => void;
}

/**
 * One shared, ref-counted pointer and scroll tracker for the window.
 * Keeps at most one passive capture listener triplet across all mounted preview lists
 * and compares raw coordinates with no per-move string allocations.
 */

/** Minimum real pointer travel (px) to leave scroll-rest mode; absorbs HiDPI rounding and wheel micro-jitter. */
const MOVE_THRESHOLD_PX = 4;

const subscribers = new Set<ScrollRestSubscriber>();
let hasPointer = false;
let lastX = 0;
let lastY = 0;
let scrollRest = false;
let restX = Number.NaN;
let restY = Number.NaN;

function pointerMovedFrom(x: number, y: number, fromX: number, fromY: number): boolean {
  return Math.abs(x - fromX) >= MOVE_THRESHOLD_PX || Math.abs(y - fromY) >= MOVE_THRESHOLD_PX;
}

function eventAffectsContainer(target: EventTarget | null, container: HTMLElement | null | undefined): boolean {
  if (!container) return true;
  if (target === window || target === document) return true;
  if (!(target instanceof Node)) return false;
  return target === container || container.contains(target) || target.contains(container);
}

function handleWheelOrScroll(event: Event): void {
  if (event instanceof WheelEvent) {
    lastX = event.clientX;
    lastY = event.clientY;
    hasPointer = true;
  }
  scrollRest = true;
  restX = hasPointer ? lastX : Number.NaN;
  restY = hasPointer ? lastY : Number.NaN;
  for (const subscriber of subscribers) {
    const container = subscriber.readContainer?.();
    if (eventAffectsContainer(event.target, container)) {
      subscriber.onScrollRest();
    }
  }
}

function handlePointerMove(event: globalThis.PointerEvent): void {
  if (event.pointerType === 'touch') return;
  if (scrollRest && Number.isNaN(restX)) {
    restX = event.clientX;
    restY = event.clientY;
    lastX = event.clientX;
    lastY = event.clientY;
    hasPointer = true;
    return;
  }
  if (hasPointer && lastX === event.clientX && lastY === event.clientY) return;
  lastX = event.clientX;
  lastY = event.clientY;
  hasPointer = true;
  if (scrollRest && pointerMovedFrom(event.clientX, event.clientY, restX, restY)) {
    scrollRest = false;
  }
}

function attachWindowTracker(): void {
  window.addEventListener('pointermove', handlePointerMove, { capture: true, passive: true });
  window.addEventListener('wheel', handleWheelOrScroll, { capture: true, passive: true });
  window.addEventListener('scroll', handleWheelOrScroll, { capture: true, passive: true });
}

function detachWindowTracker(): void {
  window.removeEventListener('pointermove', handlePointerMove, true);
  window.removeEventListener('wheel', handleWheelOrScroll, true);
  window.removeEventListener('scroll', handleWheelOrScroll, true);
  hasPointer = false;
  scrollRest = false;
  restX = Number.NaN;
  restY = Number.NaN;
}

/**
 * Tracks whether the pointer genuinely moved since the last wheel or scroll event.
 * Scrolling a list can dispatch synthetic pointer events at the resting coordinate;
 * callers check `hasPointerMoved` so only a pointer that actually moved triggers a preview.
 * Pass `container` to fire `onScrollRest` only when scroll/wheel affects that list (not e.g. canvas zoom).
 */
export function useScrollRestPointer(
  enabled: boolean,
  onScrollRest: () => void,
  container?: ContainerSource,
) {
  const onScrollRestRef = useRef(onScrollRest);
  onScrollRestRef.current = onScrollRest;
  const containerRef = useRef(container);
  containerRef.current = container;

  useEffect(() => {
    if (!enabled) return undefined;
    const subscriber: ScrollRestSubscriber = {
      readContainer: containerRef.current
        ? () => {
          const source = containerRef.current;
          return typeof source === 'function' ? source() : source?.current ?? null;
        }
        : undefined,
      onScrollRest: () => onScrollRestRef.current(),
    };
    const wasEmpty = subscribers.size === 0;
    subscribers.add(subscriber);
    if (wasEmpty) attachWindowTracker();
    return () => {
      subscribers.delete(subscriber);
      if (subscribers.size === 0) detachWindowTracker();
    };
  }, [enabled]);

  return useCallback((clientX: number, clientY: number): boolean => {
    if (scrollRest) {
      if (Number.isNaN(restX)) {
        restX = clientX;
        restY = clientY;
        lastX = clientX;
        lastY = clientY;
        hasPointer = true;
        return false;
      }
      if (!pointerMovedFrom(clientX, clientY, restX, restY)) return false;
      scrollRest = false;
    }
    lastX = clientX;
    lastY = clientY;
    hasPointer = true;
    return true;
  }, []);
}
