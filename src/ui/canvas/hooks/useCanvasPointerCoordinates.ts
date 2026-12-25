/**
 * Client-to-document coordinate conversion and cursor publication for the
 * canvas, as a leaf module (SHAPE2 lane B, ADR 0068 §4.4). Its four refs are
 * its own; it reads nothing but its `ports` argument.
 */
import { useCallback, useEffect, useRef } from 'react';

import type { CursorPosition } from '@/model/EditorValueTypes';
import { useTwoUpStore } from '@/state/twoUpStore';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

export interface CanvasPointerCoordinatePorts {
  readonly container: { current: HTMLElement | null };
  readonly documentSize: Readonly<{ width: number; height: number }> | null;
  readonly viewport: Readonly<{ panX: number; panY: number; zoom: number }>;
  readonly lastCursor: { current: CursorPosition | null };
  readonly brushCursor: { current: LocalPoint | null };
  readonly setCursor: (cursor: CursorPosition | null) => void;
}

/** Keeps coordinate conversion and cursor publication together. */
export function useCanvasPointerCoordinates(ports: CanvasPointerCoordinatePorts): Readonly<{
  getLocalPoint: (clientX: number, clientY: number) => LocalPoint;
  /** Forgets the cached canvas origin; a press calls it so its first dab cannot land beside the pointer. */
  remeasure: () => void;
  screenToDocument: (point: LocalPoint) => LocalPoint;
  updateCursor: (point: LocalPoint) => void;
}> {
  // `getLocalPoint` runs on every pointermove (often several times per event
  // once cursor publication and tool handlers are counted). Cache the
  // container's origin across frames and invalidate it on ResizeObserver
  // changes (container or parent), window `resize`, and capture-phase `scroll`
  // so continuous gestures do not force a synchronous layout read per frame.
  const containerOriginRef = useRef<{ left: number; top: number } | null>(null);
  const observedContainerRef = useRef<HTMLElement | null>(null);
  const containerObserverRef = useRef<ResizeObserver | null>(null);

  const invalidateContainerOrigin = useCallback(() => {
    containerOriginRef.current = null;
  }, []);

  useEffect(() => {
    window.addEventListener('resize', invalidateContainerOrigin);
    window.addEventListener('scroll', invalidateContainerOrigin, true);
    // In Two Up the canvas changes sides without changing size, which the observer below does not see.
    const stopFollowingSides = useTwoUpStore.subscribe(invalidateContainerOrigin);

    return () => {
      stopFollowingSides();
      window.removeEventListener('resize', invalidateContainerOrigin);
      window.removeEventListener('scroll', invalidateContainerOrigin, true);
      containerObserverRef.current?.disconnect();
      containerObserverRef.current = null;
      observedContainerRef.current = null;
      invalidateContainerOrigin();
    };
  }, [invalidateContainerOrigin]);

  const containerOrigin = useCallback((): { left: number; top: number } | null => {
    const container = ports.container.current;

    if (!container) {
      invalidateContainerOrigin();
      return null;
    }

    if (observedContainerRef.current !== container) {
      containerObserverRef.current?.disconnect();
      const observer = typeof ResizeObserver === 'function'
        ? new ResizeObserver(invalidateContainerOrigin)
        : null;
      observer?.observe(container);
      if (container.parentElement) {
        observer?.observe(container.parentElement);
      }
      containerObserverRef.current = observer;
      observedContainerRef.current = container;
      invalidateContainerOrigin();
    }

    const cached = containerOriginRef.current;

    if (cached) {
      return cached;
    }

    const rect = container.getBoundingClientRect();
    const origin = { left: rect.left, top: rect.top };
    if (rect.width > 0 || rect.height > 0) {
      containerOriginRef.current = origin;
    }

    return origin;
  }, [invalidateContainerOrigin, ports]);

  const getLocalPoint = useCallback((clientX: number, clientY: number): LocalPoint => {
    const origin = containerOrigin();
    return origin ? { x: clientX - origin.left, y: clientY - origin.top } : { x: 0, y: 0 };
  }, [containerOrigin]);

  const screenToDocument = useCallback((point: LocalPoint): LocalPoint => ({
    x: (point.x - ports.viewport.panX) / ports.viewport.zoom,
    y: (point.y - ports.viewport.panY) / ports.viewport.zoom,
  }), [ports]);

  const updateCursor = useCallback((point: LocalPoint) => {
    ports.brushCursor.current = point;
    const documentSize = ports.documentSize;
    if (!documentSize) {
      if (ports.lastCursor.current !== null) {
        ports.lastCursor.current = null;
        ports.setCursor(null);
      }
      return;
    }
    const docPoint = screenToDocument(point);
    if (docPoint.x < 0 || docPoint.y < 0 || docPoint.x >= documentSize.width || docPoint.y >= documentSize.height) {
      if (ports.lastCursor.current !== null) {
        ports.lastCursor.current = null;
        ports.setCursor(null);
      }
      return;
    }
    const next = { x: Math.floor(docPoint.x), y: Math.floor(docPoint.y) };
    if (!ports.lastCursor.current || ports.lastCursor.current.x !== next.x || ports.lastCursor.current.y !== next.y) {
      ports.lastCursor.current = next;
      ports.setCursor(next);
    }
  }, [ports, screenToDocument]);

  return { getLocalPoint, remeasure: invalidateContainerOrigin, screenToDocument, updateCursor };
}
