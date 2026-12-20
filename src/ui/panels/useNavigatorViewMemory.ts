import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import type { Viewport } from '@/model/EditorValueTypes';
import { useEditorStore } from '@/state/editorStore';

import {
  canRememberNavigatorView,
  canReconstructNavigatorView,
  captureNavigatorView,
  navigatorMemoryOwnsState,
  reconstructNavigatorView,
  sameNavigatorCamera,
  type NavigatorRememberedView,
} from './navigatorViewMemoryModel';
import {
  navigatorRememberedNotice,
  navigatorViewMemoryCopy,
} from './navigatorViewMemoryCopy';

interface ReturnAttempt {
  readonly beforeViewport: Viewport;
  readonly expectedViewport: Viewport;
  readonly canvasWidth: number;
  readonly canvasHeight: number;
  publicationViewport: Viewport | null;
  interrupted: boolean;
}

interface MemoryPresentation {
  canRemember: boolean;
  canReturn: boolean;
  notice: string | null;
  noticeVersion: boolean;
}

interface NavigatorVisit {
  readonly sheet: Element | null;
  readonly observer: MutationObserver | null;
}

function navigatorDrawerVisible(sheet: Element | null): boolean {
  return sheet === null || (sheet.getAttribute('data-narrow-panel-sheet') === 'open'
    && sheet.getAttribute('aria-hidden') !== 'true');
}

/**
 * Previous and live notification state both retire the camera permanently.
 * Return observes native publication without restoring over later navigation;
 * setViewport remains the only mutation and retains its workspace fence.
 */
export function useNavigatorViewMemory() {
  const memoryRef = useRef<NavigatorRememberedView | null>(null);
  const visitRef = useRef<NavigatorVisit | null>(null);
  const hostRef = useRef<HTMLElement | null>(null);
  const returnRef = useRef<ReturnAttempt | null>(null);
  const [memory, setMemory] = useState<NavigatorRememberedView | null>(null);
  const [presentation, setPresentation] = useState<MemoryPresentation>(() => ({
    canRemember: false,
    canReturn: false,
    notice: null,
    noticeVersion: false,
  }));

  const isVisitVisible = useCallback(() => visitRef.current !== null
    && hostRef.current?.isConnected === true && navigatorDrawerVisible(visitRef.current.sheet), []);

  const refreshPresentation = useCallback((notice?: string) => {
    if (!visitRef.current) return;
    const state = useEditorStore.getState();
    const current = memoryRef.current;
    const visible = isVisitVisible();
    const canRemember = visible && canRememberNavigatorView(state);
    const canReturn = visible && current !== null && navigatorMemoryOwnsState(current, state)
      && canReconstructNavigatorView(current, state.canvasSize);
    setPresentation((previous) => {
      if (notice === undefined && previous.canRemember === canRemember && previous.canReturn === canReturn) {
        return previous;
      }
      return {
        canRemember,
        canReturn,
        notice: notice ?? previous.notice,
        noticeVersion: notice === undefined ? previous.noticeVersion : !previous.noticeVersion,
      };
    });
  }, [isVisitVisible]);

  const retire = useCallback(() => {
    memoryRef.current = null;
    if (!visitRef.current) return;
    setMemory(null);
    refreshPresentation(navigatorViewMemoryCopy.retired);
  }, [refreshPresentation]);

  const observeDrawer = useCallback((records: MutationRecord[]) => {
    const visit = visitRef.current;
    if (!visit) return;
    // Old values preserve a closed visit even when AppShell reopens before delivery.
    const departed = !isVisitVisible() || records.some((record) => record.target === visit.sheet
      && ((record.attributeName === 'data-narrow-panel-sheet' && record.oldValue === 'closed')
        || (record.attributeName === 'aria-hidden' && record.oldValue === 'true')));
    if (departed) {
      if (returnRef.current) returnRef.current.interrupted = true;
      if (memoryRef.current) retire();
    }
    refreshPresentation();
  }, [isVisitVisible, refreshPresentation, retire]);

  const checkVisit = useCallback(() => {
    observeDrawer(visitRef.current?.observer?.takeRecords() ?? []);
    return isVisitVisible();
  }, [isVisitVisible, observeDrawer]);

  useLayoutEffect(() => {
    const sheet = hostRef.current?.closest('[data-narrow-panel-sheet]') ?? null;
    const observer = sheet ? new MutationObserver(observeDrawer) : null;
    visitRef.current = { sheet, observer };
    if (sheet && observer) {
      observer.observe(sheet, {
        attributes: true,
        attributeFilter: ['data-narrow-panel-sheet', 'aria-hidden'],
        attributeOldValue: true,
      });
    }
    refreshPresentation();
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      const current = memoryRef.current;
      const live = useEditorStore.getState();
      if (current && (!navigatorMemoryOwnsState(current, previous)
        || !navigatorMemoryOwnsState(current, next) || !navigatorMemoryOwnsState(current, live)
        || previous.showPanels !== next.showPanels || previous.showPanels !== live.showPanels)) {
        retire();
      }
      const attempt = returnRef.current;
      if (attempt) {
        if (memoryRef.current !== current || !current
          || previous.canvasSize.width !== attempt.canvasWidth || previous.canvasSize.height !== attempt.canvasHeight
          || live.canvasSize.width !== attempt.canvasWidth || live.canvasSize.height !== attempt.canvasHeight
          || next.canvasSize.width !== attempt.canvasWidth || next.canvasSize.height !== attempt.canvasHeight
          || !sameNavigatorCamera(next.viewport, attempt.expectedViewport)
          || !sameNavigatorCamera(live.viewport, attempt.expectedViewport)
          || next.pendingInitialFit || next.viewportFollowsCanvas
          || live.pendingInitialFit || live.viewportFollowsCanvas) {
          attempt.interrupted = true;
        }
        if (next.viewport !== previous.viewport) {
          if (previous.viewport !== attempt.beforeViewport && previous.viewport !== attempt.publicationViewport) {
            attempt.interrupted = true;
          }
          if (attempt.publicationViewport && next.viewport !== attempt.publicationViewport) {
            attempt.interrupted = true;
          }
          if (!attempt.publicationViewport) attempt.publicationViewport = next.viewport;
        }
      }
      refreshPresentation();
    });
    return () => {
      visitRef.current = null;
      memoryRef.current = null;
      if (returnRef.current) returnRef.current.interrupted = true;
      returnRef.current = null;
      observer?.disconnect();
      unsubscribe();
    };
  }, [observeDrawer, refreshPresentation, retire]);

  const remember = useCallback(() => {
    if (!visitRef.current || returnRef.current || !checkVisit()) return;
    const state = useEditorStore.getState();
    const current = memoryRef.current;
    if (current && !navigatorMemoryOwnsState(current, state)) retire();
    const captured = captureNavigatorView(state);
    if (!captured) {
      refreshPresentation(navigatorViewMemoryCopy.unavailable);
      return;
    }
    const replaced = memoryRef.current !== null;
    memoryRef.current = captured;
    setMemory(captured);
    refreshPresentation(navigatorRememberedNotice(replaced, captured));
  }, [checkVisit, refreshPresentation, retire]);

  const returnToView = useCallback(() => {
    if (!visitRef.current || returnRef.current || !checkVisit()) return;
    const current = memoryRef.current;
    if (!current) {
      refreshPresentation(navigatorViewMemoryCopy.noMemory);
      return;
    }
    const state = useEditorStore.getState();
    if (!navigatorMemoryOwnsState(current, state)) {
      retire();
      return;
    }
    const expectedViewport = reconstructNavigatorView(current, state.canvasSize);
    if (!expectedViewport) {
      refreshPresentation(navigatorViewMemoryCopy.canvasUnavailable);
      return;
    }
    const attempt: ReturnAttempt = {
      beforeViewport: state.viewport,
      expectedViewport,
      canvasWidth: state.canvasSize.width,
      canvasHeight: state.canvasSize.height,
      publicationViewport: null,
      interrupted: false,
    };
    returnRef.current = attempt;
    let threw = false;
    try {
      state.setViewport(expectedViewport);
    } catch {
      // Publication can precede a subscriber exception; settlement reads native state.
      threw = true;
    }
    checkVisit();
    const after = useEditorStore.getState();
    if (returnRef.current === attempt) returnRef.current = null;
    if (!visitRef.current || memoryRef.current !== current) return;
    if (!navigatorMemoryOwnsState(current, after)) {
      retire();
      return;
    }
    // A fence refusal preserves viewport identity even if it already matches, so an
    // unchanged identity counts only when the call did not throw and the view already matched.
    const published = (after.viewport !== attempt.beforeViewport
      && (attempt.publicationViewport === null || after.viewport === attempt.publicationViewport))
      || (!threw && after.viewport === attempt.beforeViewport && attempt.publicationViewport === null
        && sameNavigatorCamera(attempt.beforeViewport, expectedViewport));
    const confirmed = published && !attempt.interrupted
      && after.canvasSize.width === attempt.canvasWidth && after.canvasSize.height === attempt.canvasHeight
      && !after.pendingInitialFit && !after.viewportFollowsCanvas
      && sameNavigatorCamera(after.viewport, expectedViewport);
    refreshPresentation(confirmed ? navigatorViewMemoryCopy.returned
      : attempt.interrupted ? navigatorViewMemoryCopy.superseded : navigatorViewMemoryCopy.unconfirmed);
  }, [checkVisit, refreshPresentation, retire]);

  const forget = useCallback(() => {
    if (!visitRef.current || returnRef.current || !checkVisit() || !memoryRef.current) return;
    memoryRef.current = null;
    setMemory(null);
    refreshPresentation(navigatorViewMemoryCopy.forgotten);
  }, [checkVisit, refreshPresentation]);

  return { hostRef, memory, ...presentation, remember, returnToView, forget };
}
