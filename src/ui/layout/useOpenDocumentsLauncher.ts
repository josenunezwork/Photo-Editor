import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { useEditorStore } from '@/state/editorStore';

export interface OpenDocumentsVisit {
  active: boolean;
  readonly id: number;
  readonly hubOpen: boolean;
  readonly opener: HTMLElement | null;
}

function openDocumentsOpener(): HTMLElement | null {
  const trigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]');
  const active = trigger ?? globalThis.document.activeElement;
  return active instanceof HTMLElement && active !== globalThis.document.body
    && active !== globalThis.document.documentElement ? active : null;
}

function restoreOpenDocumentsOpener(opener: HTMLElement | null): void {
  const active = globalThis.document.activeElement;
  if (active instanceof HTMLElement && active.isConnected
    && active !== globalThis.document.body && active !== globalThis.document.documentElement
    && active.getClientRects().length > 0
    && !active.closest('[hidden], [inert], [aria-hidden="true"], [data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
  const target = opener?.isConnected && opener.getClientRects().length > 0
    && !opener.matches(':disabled') && !opener.closest('[hidden], [inert], [aria-hidden="true"]')
    ? opener : globalThis.document.getElementById('canvas-workspace');
  if (!target?.isConnected || target.getClientRects().length === 0
    || target.closest('[hidden], [inert], [aria-hidden="true"]')) return;
  try {
    target.focus({ preventScroll: true });
  } catch {
    // Focus restoration is observational; a declined focus cannot reopen the retired visit.
  }
}

/** The launcher owns departure during lazy loading; a retired visit never resumes on Hub reentry. */
export function useOpenDocumentsLauncher() {
  const [visit, setVisit] = useState<OpenDocumentsVisit | null>(null);
  const [loadFailure, setLoadFailure] = useState<OpenDocumentsVisit | null>(null);
  const visitRef = useRef<OpenDocumentsVisit | null>(null);
  const aliveRef = useRef(false);
  const generationRef = useRef(0);
  const restoreFrameRef = useRef<number | null>(null);

  const closeOpenDocuments = useCallback((owner: OpenDocumentsVisit) => {
    owner.active = false;
    if (visitRef.current !== owner) return;
    visitRef.current = null;
    if (aliveRef.current) setVisit(null);
  }, []);

  const restoreFailedVisitFocus = useCallback((owner: OpenDocumentsVisit) => {
    if (restoreFrameRef.current !== null) window.cancelAnimationFrame(restoreFrameRef.current);
    restoreFrameRef.current = window.requestAnimationFrame(() => {
      restoreFrameRef.current = null;
      if (aliveRef.current && !visitRef.current) restoreOpenDocumentsOpener(owner.opener);
    });
  }, []);

  const failOpenDocumentsLoad = useCallback((owner: OpenDocumentsVisit) => {
    if (!aliveRef.current || !owner.active || visitRef.current !== owner) return;
    closeOpenDocuments(owner);
    setLoadFailure(owner);
    restoreFailedVisitFocus(owner);
  }, [closeOpenDocuments, restoreFailedVisitFocus]);

  const dismissOpenDocumentsLoadFailure = useCallback(() => {
    setLoadFailure(null);
    if (loadFailure) restoreFailedVisitFocus(loadFailure);
  }, [loadFailure, restoreFailedVisitFocus]);

  useLayoutEffect(() => {
    aliveRef.current = true;
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (next.hubOpen === previous.hubOpen) return;
      const owner = visitRef.current;
      if (owner) closeOpenDocuments(owner);
      setLoadFailure(null);
      if (restoreFrameRef.current !== null) window.cancelAnimationFrame(restoreFrameRef.current);
      restoreFrameRef.current = null;
    });
    return () => {
      aliveRef.current = false;
      unsubscribe();
      if (visitRef.current) visitRef.current.active = false;
      visitRef.current = null;
      if (restoreFrameRef.current !== null) window.cancelAnimationFrame(restoreFrameRef.current);
      restoreFrameRef.current = null;
    };
  }, [closeOpenDocuments]);

  const showOpenDocuments = useCallback(() => {
    if (!aliveRef.current) return;
    if (restoreFrameRef.current !== null) window.cancelAnimationFrame(restoreFrameRef.current);
    restoreFrameRef.current = null;
    setLoadFailure(null);
    if (visitRef.current) visitRef.current.active = false;
    const owner = { active: true, id: ++generationRef.current, hubOpen: useEditorStore.getState().hubOpen,
      opener: openDocumentsOpener() };
    visitRef.current = owner;
    setVisit(owner);
  }, []);

  return { visit, showOpenDocuments, closeOpenDocuments, loadFailed: loadFailure !== null,
    failOpenDocumentsLoad, dismissOpenDocumentsLoadFailure };
}
