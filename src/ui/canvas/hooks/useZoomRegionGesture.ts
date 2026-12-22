import { useCallback, useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';

import { navigatorFitRectViewport } from '@/lib/shell/navigator';
import { replayViewportGlide } from '@/lib/shell/viewportGlide';
import type { Document } from '@/model/Document';
import type { Viewport } from '@/model/EditorValueTypes';
import type { RectShape } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { normalizedRect, type LocalPoint } from '@/ui/canvas/geometry/rectTransform';

import { zoomRegionCopy as COPY } from './zoomRegionCopy';

export interface ZoomRegionGesturePort {
  preparePointer: (pointerId: number) => void;
  /** True when the press now owns a framing session (and the pointer capture). */
  begin: (event: PointerEvent<HTMLElement>, point: LocalPoint, camera: Viewport) => boolean;
  move: (event: PointerEvent<HTMLElement>, point: LocalPoint) => boolean;
  end: (event: PointerEvent<HTMLElement>, point: LocalPoint, touchNavigationOwned: boolean) => boolean;
  cancel: (pointerId?: number) => boolean;
}

export interface ZoomRegionPreview {
  rect: RectShape | null;
  message: string;
  /** Zoom the frame would apply (while dragging) or applied (once confirmed). */
  zoom?: number;
}

interface Session {
  pointerId: number;
  source: WeakRef<Document>;
  camera: WeakRef<Viewport>;
  target: WeakRef<HTMLElement>;
  epoch: number;
  revision: number;
  tabId: string | null;
  width: number;
  height: number;
  dpr: number;
  start: LocalPoint;
  retired: boolean;
  publication: Viewport | null;
  publishedCamera: WeakRef<Viewport> | null;
  cleanup: () => void;
}

function cameraMatches(a: Viewport, b: Viewport): boolean {
  return a.zoom === b.zoom && a.panX === b.panX && a.panY === b.panY;
}

function sourceMatches(session: Session): boolean {
  const live = useEditorStore.getState();
  const tabs = useDocumentTabsStore.getState();
  const target = session.target.deref();
  return !session.retired && !!live.document && live.document === session.source.deref()
    && live.document.revision === session.revision && live.documentReplacementEpoch === session.epoch
    && live.activeTool === 'zoom' && !live.hubOpen
    && !live.automationDocumentIsolationActive && !live.automationIsolationQuarantine
    && !live.studioPublicationTransitionQuarantine
    && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation
    && tabs.activeTabId === session.tabId
    && live.canvasSize.width === session.width && live.canvasSize.height === session.height
    && live.canvasSize.dpr === session.dpr
    && !!target && target.isConnected && !target.closest('[inert], [hidden], [aria-hidden="true"]')
    && target.getClientRects().length > 0
    && target.getAttribute('aria-busy') !== 'true';
}

/**
 * Zoom framing owns only a temporary rectangle and one pointer capture.
 * Only mouse and pen pointers enter framing; native touch handlers retain
 * capture ownership and touch-map cleanup for pinch navigation.
 * Weak document/camera witnesses retire on foreign publication; consuming the
 * session before setViewport prevents reentry from replaying a finished drag.
 * Native fitting and camera limits remain in navigatorFitRectViewport.
 */
export function useZoomRegionGesture(ports: {
  enabled: boolean;
  containerRef: { readonly current: HTMLElement | null };
  tabOperationBusyRef: { readonly current: boolean };
}) {
  const [preview, setPreview] = useState<ZoomRegionPreview>({ rect: null, message: '' });
  const sessionRef = useRef<Session | null>(null);
  const lifecycleRef = useRef<{ mounted: boolean; enabled: boolean; retiredPointerId: number | null }>({
    mounted: false, enabled: ports.enabled, retiredPointerId: null,
  });
  const { containerRef, tabOperationBusyRef } = ports;

  const cancel = useCallback((pointerId?: number): boolean => {
    const session = sessionRef.current;
    if (!session || (pointerId !== undefined && session.pointerId !== pointerId)) return false;
    sessionRef.current = null;
    lifecycleRef.current.retiredPointerId = session.pointerId;
    session.retired = true;
    session.cleanup();
    const target = session.target.deref();
    try {
      if (target?.hasPointerCapture(session.pointerId)) target.releasePointerCapture(session.pointerId);
    } catch { /* A detached capture owner needs no further release. */ }
    if (lifecycleRef.current.mounted) setPreview({ rect: null, message: '' });
    return true;
  }, []);

  useLayoutEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.mounted = true;
    return () => {
      lifecycle.mounted = false;
      cancel();
    };
  }, [cancel]);

  useLayoutEffect(() => {
    lifecycleRef.current.enabled = ports.enabled;
    if (!ports.enabled) {
      cancel();
      setPreview(current => current.rect === null && current.message === '' ? current : { rect: null, message: '' });
    }
  }, [cancel, ports.enabled]);

  const preparePointer = useCallback((pointerId: number): void => {
    cancel();
    if (lifecycleRef.current.retiredPointerId === pointerId) lifecycleRef.current.retiredPointerId = null;
  }, [cancel]);

  const begin = useCallback((event: PointerEvent<HTMLElement>, point: LocalPoint, camera: Viewport): boolean => {
    if (event.pointerType !== 'mouse' && event.pointerType !== 'pen') return false;
    cancel();
    if (lifecycleRef.current.mounted) setPreview({ rect: null, message: '' });
    const live = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    if (!lifecycleRef.current.mounted || !lifecycleRef.current.enabled || tabOperationBusyRef.current
      || !live.document || live.viewport !== camera || event.currentTarget !== containerRef.current
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    const session: Session = {
      pointerId: event.pointerId, source: new WeakRef(live.document), camera: new WeakRef(live.viewport),
      target: new WeakRef(event.currentTarget), epoch: live.documentReplacementEpoch,
      revision: live.document.revision, tabId: tabs.activeTabId,
      width: live.canvasSize.width, height: live.canvasSize.height, dpr: live.canvasSize.dpr,
      start: { ...point }, retired: false, publication: null, publishedCamera: null, cleanup: () => {},
    };
    if (!sourceMatches(session) || session.width <= 0 || session.height <= 0) return false;
    if (lifecycleRef.current.retiredPointerId === event.pointerId) lifecycleRef.current.retiredPointerId = null;
    sessionRef.current = session;
    const retire = () => {
      session.retired = true;
      if (sessionRef.current === session) cancel();
    };
    const observe = () => {
      if (!sourceMatches(session) || tabOperationBusyRef.current) { retire(); return; }
      const current = useEditorStore.getState();
      if (!session.publication) {
        if (current.viewport !== session.camera.deref()) retire();
      } else if (session.publishedCamera) {
        if (current.viewport !== session.publishedCamera.deref()) retire();
      } else if (cameraMatches(current.viewport, session.publication)
        && !current.pendingInitialFit && !current.viewportFollowsCanvas) {
        session.publishedCamera = new WeakRef(current.viewport);
      } else {
        retire();
      }
    };
    const onFocus = (focusEvent: FocusEvent) => {
      if (focusEvent.target !== session.target.deref()) retire();
    };
    const onVisibility = () => { if (globalThis.document.hidden) retire(); };
    const unsubscribeEditor = useEditorStore.subscribe(observe);
    const unsubscribeTabs = useDocumentTabsStore.subscribe(observe);
    window.addEventListener('blur', retire);
    window.addEventListener('resize', retire);
    window.addEventListener('scroll', retire, true);
    globalThis.document.addEventListener('visibilitychange', onVisibility);
    globalThis.document.addEventListener('focusin', onFocus);
    globalThis.document.addEventListener('pointerdown', retire, true);
    session.cleanup = () => {
      unsubscribeEditor();
      unsubscribeTabs();
      window.removeEventListener('blur', retire);
      window.removeEventListener('resize', retire);
      window.removeEventListener('scroll', retire, true);
      globalThis.document.removeEventListener('visibilitychange', onVisibility);
      globalThis.document.removeEventListener('focusin', onFocus);
      globalThis.document.removeEventListener('pointerdown', retire, true);
    };
    try {
      event.currentTarget.setPointerCapture(event.pointerId);
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) { cancel(); return false; }
    } catch { cancel(); return false; }
    if (sessionRef.current !== session) return false;
    setPreview({ rect: normalizedRect(point, point, false, false), message: '' });
    return true;
  }, [cancel, containerRef, tabOperationBusyRef]);

  const move = useCallback((event: PointerEvent<HTMLElement>, point: LocalPoint): boolean => {
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) {
      return lifecycleRef.current.retiredPointerId === event.pointerId;
    }
    if (!sourceMatches(session) || tabOperationBusyRef.current || !(event.buttons & 1)
      || !event.currentTarget.hasPointerCapture(event.pointerId)
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      cancel();
    } else {
      const rect = normalizedRect(session.start, point, false, false);
      const source = session.source.deref();
      const next = source ? navigatorFitRectViewport(rect, source.width, source.height, session.width, session.height) : null;
      setPreview(next ? { rect, message: '', zoom: next.zoom } : { rect, message: '' });
    }
    return true;
  }, [cancel, tabOperationBusyRef]);

  const end = useCallback((event: PointerEvent<HTMLElement>, point: LocalPoint, touchNavigationOwned: boolean): boolean => {
    if (touchNavigationOwned) {
      if (lifecycleRef.current.retiredPointerId === event.pointerId) lifecycleRef.current.retiredPointerId = null;
      return false;
    }
    if (lifecycleRef.current.retiredPointerId === event.pointerId) {
      lifecycleRef.current.retiredPointerId = null;
      return true;
    }
    const session = sessionRef.current;
    if (!session || session.pointerId !== event.pointerId) return false;
    if (event.type !== 'pointerup' || event.button !== 0 || !sourceMatches(session)
      || tabOperationBusyRef.current || !event.currentTarget.hasPointerCapture(event.pointerId)
      || !Number.isFinite(point.x) || !Number.isFinite(point.y)) {
      cancel();
      lifecycleRef.current.retiredPointerId = null;
      return true;
    }
    const source = session.source.deref();
    const next = source ? navigatorFitRectViewport(normalizedRect(session.start, point, false, false),
      source.width, source.height, session.width, session.height) : null;
    if (!next) { cancel(); lifecycleRef.current.retiredPointerId = null; return true; }
    sessionRef.current = null;
    setPreview({ rect: null, message: '' });
    // Capture release can synchronously dispatch departure handlers. Keep the
    // observations through native publication, but never reinstall the session.
    let framedFrom: Viewport | null = null;
    try {
      event.currentTarget.releasePointerCapture(event.pointerId);
      if (!sourceMatches(session) || useEditorStore.getState().viewport !== session.camera.deref()
        || !lifecycleRef.current.mounted || !lifecycleRef.current.enabled || tabOperationBusyRef.current) return true;
      session.publication = next;
      const from = useEditorStore.getState().viewport;
      useEditorStore.getState().setViewport(next);
      const current = useEditorStore.getState();
      const confirmed = sourceMatches(session) && current.viewport === session.publishedCamera?.deref()
        && cameraMatches(current.viewport, next) && !current.pendingInitialFit && !current.viewportFollowsCanvas;
      if (confirmed) framedFrom = from;
      if (lifecycleRef.current.mounted && lifecycleRef.current.enabled && !session.retired) {
        setPreview(confirmed ? { rect: null, message: COPY.completed(next.zoom), zoom: next.zoom }
          : { rect: null, message: COPY.refused });
      }
    } catch {
      if (lifecycleRef.current.mounted && lifecycleRef.current.enabled && !session.retired) {
        setPreview({ rect: null, message: COPY.refused });
      }
    } finally {
      session.cleanup();
      session.retired = true;
    }
    // Only once the session has let go: it reads any later view change as someone else taking over.
    if (framedFrom) replayViewportGlide(useEditorStore.getState, framedFrom);
    return true;
  }, [cancel, tabOperationBusyRef]);

  const gesture = useMemo<ZoomRegionGesturePort>(() => ({ preparePointer, begin, move, end, cancel }),
    [preparePointer, begin, move, end, cancel]);
  return { gesture, preview };
}
