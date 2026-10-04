import { useCallback, useLayoutEffect, useRef, useState, type ComponentType } from 'react';

import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import type { CloseDocumentTab } from '@/ui/canvas/document-close-review-lazy/documentCloseReviewModel';
import type { OpenDocumentCloseReviewProps } from '@/ui/canvas/document-close-review-lazy/OpenDocumentCloseReview';
import { OPEN_DOCUMENT_CLOSE_COPY as COPY } from '@/ui/canvas/openDocumentCloseCopy';

export interface OpenDocumentCloseVisit {
  readonly token: string;
  readonly opener: WeakRef<HTMLElement> | null;
  readonly canvas: WeakRef<HTMLElement>;
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
  readonly epoch: number;
  readonly tabId: string;
  readonly hubOpen: boolean;
  readonly method: WeakRef<CloseDocumentTab>;
  active: boolean;
}

interface LauncherPorts {
  readonly closeDocumentTab: CloseDocumentTab;
  readonly editIsActive: () => boolean;
  readonly nativeCloseDialogOpen: () => boolean;
}

type ReviewPresentation = { visit: OpenDocumentCloseVisit | null;
  Body: ComponentType<OpenDocumentCloseReviewProps> | null; message: string };

/** Loading owns a visit; the optional body owns its reviewed native evidence. */
export function useOpenDocumentCloseLauncher(ports: LauncherPorts) {
  const [presentation, setPresentation] = useState<ReviewPresentation>({ visit: null, Body: null, message: '' });
  const portsRef = useRef(ports);
  portsRef.current = ports;
  const visitRef = useRef<OpenDocumentCloseVisit | null>(null);
  const lifecycleRef = useRef<{ alive: boolean; stop: (() => void) | null; check: (() => void) | null }>({ alive: false, stop: null, check: null });
  const frameRef = useRef<number | null>(null);

  const stopObservation = useCallback(() => {
    lifecycleRef.current.stop?.();
    lifecycleRef.current.stop = null;
    lifecycleRef.current.check = null;
  }, []);
  const dismiss = useCallback((visit?: OpenDocumentCloseVisit) => {
    const owner = visitRef.current;
    if (visit && owner !== visit) return;
    const own = owner ? globalThis.document.querySelector('[data-document-close-review="' + owner.token + '"]') : null;
    const ownsFocus = Boolean(own?.contains(globalThis.document.activeElement));
    if (owner) owner.active = false;
    visitRef.current = null;
    stopObservation();
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    frameRef.current = null;
    if (lifecycleRef.current.alive) setPresentation({ visit: null, Body: null, message: '' });
    if (!owner || !ownsFocus) return;
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const active = globalThis.document.activeElement;
      if (!lifecycleRef.current.alive || visitRef.current || globalThis.document.visibilityState !== 'visible'
        || globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
        || (active instanceof HTMLElement && active !== globalThis.document.body && active.isConnected)) return;
      const opener = owner.opener?.deref();
      const target = opener?.isConnected ? opener : globalThis.document.getElementById('canvas-workspace');
      if (!target?.isConnected || target.matches(':disabled') || !target.getClientRects().length
        || target.closest('[hidden], [inert], [aria-hidden="true"]')) return;
      try { target.focus({ preventScroll: true }); } catch { /* A declined focus cannot restore review authority. */ }
    });
  }, [stopObservation]);

  const currentMethod = useCallback(() => portsRef.current.closeDocumentTab, []);
  const editIsActive = useCallback(() => portsRef.current.editIsActive(), []);
  const nativeCloseDialogOpen = useCallback(() => portsRef.current.nativeCloseDialogOpen(), []);
  const adopt = useCallback((visit: OpenDocumentCloseVisit): boolean => {
    lifecycleRef.current.check?.();
    if (!lifecycleRef.current.alive || visitRef.current !== visit || !visit.active) return false;
    stopObservation();
    return true;
  }, [stopObservation]);

  const reviewOpenDocumentClose = useCallback((opener?: HTMLElement) => {
    if (!lifecycleRef.current.alive || visitRef.current) return;
    const editor = useEditorStore.getState();
    const tabs = useDocumentTabsStore.getState();
    const canvas = globalThis.document.getElementById('canvas-workspace');
    if (!editor.document || !tabs.activeTabId || !canvas || portsRef.current.editIsActive()
      || tabs.busy || tabs.transitioning || editor.effectDraft || editor.opacityDraft
      || editor.compareEffectsEnabled || editor.compareEffectsPeek || editor.effectSoloTarget
      || editor.automationDocumentIsolationActive || editor.automationIsolationQuarantine
      || editor.studioPublicationTransitionQuarantine || tabs.automationLease !== null
      || tabs.automationIsolation !== null || useCreativeStudioLayoutStore.getState().open) {
      setPresentation({ visit: null, Body: null, message: COPY.unavailable });
      return;
    }
    if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
    const origin = opener ?? (globalThis.document.activeElement instanceof HTMLElement ? globalThis.document.activeElement : null);
    const visit: OpenDocumentCloseVisit = { token: crypto.randomUUID(), active: true,
      opener: origin ? new WeakRef(origin) : null, canvas: new WeakRef(canvas),
      document: new WeakRef(editor.document), history: new WeakRef(editor.history), epoch: editor.documentReplacementEpoch,
      tabId: tabs.activeTabId, hubOpen: editor.hubOpen, method: new WeakRef(portsRef.current.closeDocumentTab) };
    visitRef.current = visit;
    const agent = useAgentWorkspaceStore.getState();
    const initialZen = editor.zenMode;
    const initialExperience = editor.experienceMode;
    const initialAgent = { open: agent.open, surface: agent.surface, panels: agent.editorPanelsVisible };
    const initialOrder = tabs.tabs.map((tab) => tab.id);
    const initialTargets = tabs.tabs.filter((tab) => tab.kind === 'document').map((tab) => {
      const document = tab.id === tabs.activeTabId ? editor.document : tab.session?.document;
      const history = tab.id === tabs.activeTabId ? editor.history : tab.session?.history;
      return { id: tab.id, document: document ? new WeakRef(document) : null, history: history ? new WeakRef(history) : null };
    });
    const originalLayer = origin?.closest<HTMLElement>(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR);
    const handoffLayer = originalLayer ? new WeakRef(originalLayer) : null;
    const loadingPresented = (records: readonly MutationRecord[] = []) => {
      const liveCanvas = visit.canvas.deref();
      if (!liveCanvas?.isConnected) return false;
      const previewAttributes = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active',
        'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];
      if (previewAttributes.some((name) => liveCanvas.getAttribute(name) === 'true')
        || records.some((record) => previewAttributes.includes(record.attributeName ?? '') && record.oldValue === 'true'
          || (record.type === 'childList' && [...record.removedNodes].some((node) => node === liveCanvas || node.contains(liveCanvas)))
          || (record.attributeName === 'hidden' && record.oldValue !== null)
          || (record.attributeName === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(record.oldValue ?? '')))) return false;
      for (let element: HTMLElement | null = liveCanvas; element; element = element.parentElement) {
        if (element.hidden || element.style.display === 'none' || element.style.visibility === 'hidden') return false;
      }
      return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
        .every((surface) => surface === handoffLayer?.deref());
    };
    const reject = () => {
      if (visitRef.current !== visit || !visit.active) return;
      visit.active = false;
      stopObservation();
      setPresentation({ visit, Body: null, message: COPY.retired });
    };
    const valid = (state = useEditorStore.getState(), nativeTabs = useDocumentTabsStore.getState()) => {
      return visit.active && state.document === visit.document.deref() && state.history === visit.history.deref()
        && state.documentReplacementEpoch === visit.epoch && nativeTabs.activeTabId === visit.tabId
        && state.hubOpen === visit.hubOpen && state.zenMode === initialZen && state.experienceMode === initialExperience
        && !state.effectDraft && !state.opacityDraft && !state.compareEffectsEnabled && !state.compareEffectsPeek
        && !state.effectSoloTarget && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
        && !state.studioPublicationTransitionQuarantine && !nativeTabs.busy && !nativeTabs.transitioning
        && nativeTabs.automationLease === null && nativeTabs.automationIsolation === null
        && nativeTabs.tabs.length === initialOrder.length && initialOrder.every((id, index) => nativeTabs.tabs[index]?.id === id)
        && initialTargets.every((target) => {
          const tab = nativeTabs.tabs.find((candidate) => candidate.id === target.id && candidate.kind === 'document');
          return !!tab && target.document?.deref() === (target.id === nativeTabs.activeTabId ? state.document : tab.session?.document)
            && target.history?.deref() === (target.id === nativeTabs.activeTabId ? state.history : tab.session?.history);
        })
        && nativeTabs.tabs.filter((tab) => tab.kind === 'document').length === initialTargets.length
        && visit.method.deref() === portsRef.current.closeDocumentTab && !portsRef.current.editIsActive()
        && globalThis.document.visibilityState === 'visible' && loadingPresented();
    };
    const stopEditor = useEditorStore.subscribe((next, previous) => { if (!valid(previous) || !valid(next) || !valid()) reject(); });
    const stopTabs = useDocumentTabsStore.subscribe((next, previous) => {
      const state = useEditorStore.getState();
      if (!valid(state, previous) || !valid(state, next) || !valid()) reject();
    });
    const stopStudio = useCreativeStudioLayoutStore.subscribe((next, previous) => { if (next.open || previous.open) reject(); });
    const stopAgent = useAgentWorkspaceStore.subscribe((next, previous) => {
      if ([next, previous].some((state) => state.open !== initialAgent.open || state.surface !== initialAgent.surface
        || state.editorPanelsVisible !== initialAgent.panels)) reject();
    });
    const leave = () => reject();
    const visibility = () => { if (globalThis.document.visibilityState !== 'visible') reject(); };
    const focus = (event: FocusEvent) => {
      const target = event.target;
      if (target === visit.opener?.deref() || (target instanceof Element && (target.closest('[data-document-close-review="' + visit.token + '"]')
        || target.hasAttribute('data-radix-focus-guard') || target.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')))) return;
      reject();
    };
    const observer = new MutationObserver((records) => {
      const currentCanvas = visit.canvas.deref();
      if (!valid() || !loadingPresented(records) || records.some((record) => record.type === 'childList'
        && [...record.removedNodes].some((node) => node === currentCanvas || Boolean(currentCanvas && node.contains(currentCanvas))))) reject();
    });
    for (let element: HTMLElement | null = canvas; element; element = element.parentElement) {
      observer.observe(element, { attributes: true, attributeOldValue: true, childList: true });
    }
    window.addEventListener('blur', leave);
    window.addEventListener('pagehide', leave);
    globalThis.document.addEventListener('visibilitychange', visibility);
    globalThis.document.addEventListener('focusin', focus, true);
    lifecycleRef.current.stop = () => {
      stopEditor(); stopTabs(); stopStudio(); stopAgent(); observer.disconnect();
      window.removeEventListener('blur', leave); window.removeEventListener('pagehide', leave);
      globalThis.document.removeEventListener('visibilitychange', visibility);
      globalThis.document.removeEventListener('focusin', focus, true);
    };
    lifecycleRef.current.check = () => { if (!valid() || !loadingPresented(observer.takeRecords())) reject(); };
    setPresentation({ visit, Body: null, message: COPY.loading });
    frameRef.current = requestAnimationFrame(() => {
      frameRef.current = null;
      const active = globalThis.document.activeElement;
      if (!valid() || globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)
        || (active instanceof HTMLElement && active !== visit.opener?.deref() && active !== globalThis.document.body
          && active.isConnected && !active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]'))) { reject(); return; }
      globalThis.document.querySelector<HTMLButtonElement>('[data-document-close-review="' + visit.token + '"] button')?.focus({ preventScroll: true });
    });
    void import('@/ui/canvas/document-close-review-lazy/OpenDocumentCloseReview').then((module) => {
      if (!lifecycleRef.current.alive || visitRef.current !== visit || !valid()) { reject(); return; }
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
      setPresentation({ visit, Body: module.OpenDocumentCloseReview, message: '' });
    }).catch(() => {
      if (!lifecycleRef.current.alive || visitRef.current !== visit || !visit.active) return;
      visit.active = false;
      stopObservation();
      setPresentation({ visit, Body: null, message: COPY.failed });
    });
  }, [stopObservation]);

  useLayoutEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.alive = true;
    return () => {
      lifecycle.alive = false;
      if (visitRef.current) visitRef.current.active = false;
      visitRef.current = null;
      stopObservation();
      if (frameRef.current !== null) cancelAnimationFrame(frameRef.current);
      frameRef.current = null;
    };
  }, [stopObservation]);

  useLayoutEffect(() => { lifecycleRef.current.check?.(); });

  return { ...presentation, reviewOpenDocumentClose, dismiss, currentMethod, editIsActive, nativeCloseDialogOpen, adopt };
}
