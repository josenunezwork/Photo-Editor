import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { shortenName } from '@/lib/shell/copyFormat';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';

import { SHAPE_SELECTION_COPY as COPY } from './shapeSelectionCopy';
import type { ShapeSelectionDraft } from './shape-selection-lazy/shapeSelectionModel';

type EditorState = ReturnType<typeof useEditorStore.getState>;
type Loaded = typeof import('./shape-selection-lazy/ShapeSelectionDialog');

export interface ShapeSelectionSource {
  readonly name: string;
  readonly width: number;
  readonly height: number;
  readonly fromBounds: boolean;
  readonly draft: ShapeSelectionDraft;
}

export interface ShapeSelectionVisit {
  readonly token: string;
  readonly opener: WeakRef<HTMLElement>;
  readonly canvas: WeakRef<HTMLElement>;
  document: WeakRef<Document>;
  history: WeakRef<EditorState['history']>;
  readonly selection: WeakRef<Selection> | null;
  readonly bridge: WeakRef<NonNullable<EditorState['resourceBridge']>>;
  readonly applySelection: WeakRef<EditorState['applySelection']>;
  readonly activity: WeakRef<() => boolean>;
  readonly options: WeakRef<EditorState['toolOptions']>;
  readonly appearance: WeakRef<EditorState['appearance']>;
  readonly experience: EditorState['experienceMode'];
  readonly epoch: number;
  readonly revision: number;
  readonly tabId: string;
  retired: boolean;
  presented: boolean;
  busy: boolean;
  consumed: boolean;
  publication: ((next: EditorState, previous: EditorState) => boolean) | null;
}

const PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active',
  'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];

function idleActivity(activity: (() => boolean) | undefined): boolean {
  if (!activity) return false;
  try { return activity() === false; } catch { return false; }
}

function eligible(state: EditorState): boolean {
  const tabs = useDocumentTabsStore.getState();
  const doc = state.document;
  return Boolean(doc && Number.isSafeInteger(doc.revision) && doc.revision >= 0
    && Number.isSafeInteger(doc.width) && doc.width >= 1 && Number.isSafeInteger(doc.height) && doc.height >= 1
    && state.resourceBridge && state.activeTool === 'marquee' && !state.hubOpen && !state.zenMode && !state.quickMaskActive
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine
    && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation && tabs.activeTabId
    && tabs.tabs.some(tab => tab.id === tabs.activeTabId && tab.kind === 'document'));
}

function context(visit: ShapeSelectionVisit, state: EditorState): boolean {
  return eligible(state) && state.documentReplacementEpoch === visit.epoch
    && useDocumentTabsStore.getState().activeTabId === visit.tabId
    && state.resourceBridge === visit.bridge.deref() && state.applySelection === visit.applySelection.deref()
    && state.toolOptions === visit.options.deref() && state.appearance === visit.appearance.deref()
    && state.experienceMode === visit.experience;
}

function owns(visit: ShapeSelectionVisit, state: EditorState): boolean {
  return context(visit, state) && state.document !== null && state.document === visit.document.deref() && state.history === visit.history.deref()
    && state.document.revision === visit.revision && state.document.selection === (visit.selection?.deref() ?? null);
}

function ownSurface(visit: ShapeSelectionVisit): HTMLElement | null {
  return globalThis.document.getElementById(visit.token);
}

function presented(visit: ShapeSelectionVisit, records: MutationRecord[] = []): boolean {
  const canvas = visit.canvas.deref();
  const opener = visit.opener.deref();
  const own = ownSurface(visit);
  if (!canvas?.isConnected || (!visit.presented && globalThis.document.visibilityState !== 'visible')
    || !opener?.isConnected
    || PREVIEW_ATTRIBUTES.some(name => canvas.getAttribute(name) === 'true')
    || canvas.querySelector('[data-inline-text-editor="true"], [data-crop-preview="true"]')
    || records.some(record => record.target === canvas && PREVIEW_ATTRIBUTES.includes(record.attributeName ?? '') && record.oldValue === 'true'
      || record.type === 'childList' && [...record.removedNodes].some(node => node === canvas || node.contains(canvas)
        || node === opener || node.contains(opener) || own && (node === own || node.contains(own)))
      || record.type === 'childList' && [...record.addedNodes].some(node => node instanceof Element
        && (node.matches('[data-inline-text-editor="true"], [data-crop-preview="true"]')
          || node.querySelector('[data-inline-text-editor="true"], [data-crop-preview="true"]')))
      || record.attributeName === 'data-state' && record.oldValue === 'open' && record.target instanceof Element
        && record.target.matches('[data-gimpshop-focus-layer="true"]') && record.target !== ownSurface(visit)
      || record.target instanceof HTMLElement && record.target.contains(canvas)
        && (record.attributeName === 'hidden' && record.oldValue !== null
          || record.attributeName === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(record.oldValue ?? '')))) return false;
  for (let node: HTMLElement | null = canvas; node; node = node.parentElement) {
    if (node.hidden || node.style.display === 'none' || node.style.visibility === 'hidden'
      || !own && (node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true')) return false;
  }
  return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every(surface => Boolean(own && (surface === own || surface.contains(own))));
}

/** Capture only detached geometry and weak native owners before the optional import. */
function capture(element: HTMLElement, activity: (() => boolean) | undefined): { visit: ShapeSelectionVisit; source: ShapeSelectionSource } | null {
  const before = useEditorStore.getState();
  const doc = before.document;
  const canvas = globalThis.document.getElementById('canvas-workspace');
  const tabId = useDocumentTabsStore.getState().activeTabId;
  if (!activity || !idleActivity(activity) || !eligible(before) || !doc || !before.resourceBridge || !canvas || !tabId) return null;
  element.focus({ preventScroll: true });
  const visit: ShapeSelectionVisit = {
    token: 'shape-selection-' + crypto.randomUUID(), opener: new WeakRef(element), canvas: new WeakRef(canvas),
    document: new WeakRef(doc), history: new WeakRef(before.history), selection: doc.selection ? new WeakRef(doc.selection) : null,
    bridge: new WeakRef(before.resourceBridge), applySelection: new WeakRef(before.applySelection), activity: new WeakRef(activity),
    options: new WeakRef(before.toolOptions), appearance: new WeakRef(before.appearance), experience: before.experienceMode,
    epoch: before.documentReplacementEpoch, revision: doc.revision, tabId,
    retired: false, presented: false, busy: false, consumed: false, publication: null,
  };
  const bounds = doc.selection?.bounds;
  const boundedSize = (size: number, limit: number) => Number.isFinite(size) ? Math.min(limit, Math.max(1, size)) : Math.min(limit, 200);
  const source: ShapeSelectionSource = {
    name: shortenName(doc.name, 256), width: doc.width, height: doc.height, fromBounds: Boolean(bounds),
    draft: { shape: before.toolOptions.marqueeShape, mode: before.toolOptions.selectionMode,
      x: (bounds?.x ?? 0).toString(), y: (bounds?.y ?? 0).toString(),
      w: (bounds?.w ?? boundedSize(before.toolOptions.marqueeFixedWidth, doc.width)).toString(),
      h: (bounds?.h ?? boundedSize(before.toolOptions.marqueeFixedHeight, doc.height)).toString(),
      feather: before.toolOptions.featherRadius.toString() },
  };
  return presented(visit) && owns(visit, useEditorStore.getState()) && idleActivity(activity) ? { visit, source } : null;
}

/** The complete private activity predicate is mandatory; no layer lock fence applies to document selections. */
export function useShapeSelectionWorkflow(editIsActive?: () => boolean) {
  const ownerRef = useRef<ShapeSelectionVisit | null>(null);
  const lifecycleRef = useRef({ mounted: false, activity: editIsActive ? new WeakRef(editIsActive) : null });
  lifecycleRef.current.activity = editIsActive ? new WeakRef(editIsActive) : null;
  const observationRef = useRef<{ observer: MutationObserver; stop: () => void } | null>(null);
  const [review, setReview] = useState<{ available: boolean; visit: ShapeSelectionVisit | null; source: ShapeSelectionSource | null; loaded: Loaded | null; message: string }>({
    available: false, visit: null, source: null, loaded: null, message: '',
  });

  const retire = useCallback((message: string = COPY.retired, settlement?: ShapeSelectionVisit) => {
    const visit = ownerRef.current;
    if (!visit || settlement && visit !== settlement || visit.retired && (!settlement || message !== COPY.unconfirmed)) return;
    visit.retired = true;
    observationRef.current?.stop(); observationRef.current = null;
    if (lifecycleRef.current.mounted) setReview(previous => previous.visit === visit ? { ...previous, message } : previous);
  }, []);

  const available = useCallback((visit: ShapeSelectionVisit) => {
    const activity = lifecycleRef.current.activity?.deref();
    if (!lifecycleRef.current.mounted || ownerRef.current !== visit || visit.retired || visit.consumed
      || activity !== visit.activity.deref() || !idleActivity(activity)
      || !presented(visit, observationRef.current?.observer.takeRecords()) || !owns(visit, useEditorStore.getState())) {
      if (ownerRef.current === visit && !visit.consumed) retire();
      return false;
    }
    return true;
  }, [retire]);

  const close = useCallback((visit: ShapeSelectionVisit | null) => {
    if (visit && (ownerRef.current !== visit || visit.busy)) return;
    const active = globalThis.document.activeElement;
    const loadingFocus = visit && active instanceof Element
      && active.closest('[data-shape-selection-loading]')?.getAttribute('data-shape-selection-loading') === visit.token;
    if (visit) visit.retired = true;
    ownerRef.current = null;
    observationRef.current?.stop(); observationRef.current = null;
    setReview(previous => ({ ...previous, visit: null, source: null, loaded: null, message: '' }));
    if (visit && loadingFocus && globalThis.document.visibilityState === 'visible' && owns(visit, useEditorStore.getState())
      && !globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) visit.opener.deref()?.focus({ preventScroll: true });
  }, []);

  const open = useCallback((element: HTMLElement) => {
    if (ownerRef.current || !lifecycleRef.current.mounted) return;
    const captured = capture(element, lifecycleRef.current.activity?.deref());
    if (!captured) return;
    const { visit, source } = captured;
    ownerRef.current = visit;
    const observer = new MutationObserver(records => {
      if (!presented(visit, records)) retire();
      else if (!visit.busy) available(visit);
    });
    const leave = () => retire();
    // Once shown, another window leaves the box as it is; the store watch still ends it when the photo moves on.
    const away = () => { if (!visit.presented) retire(); };
    const visibility = () => { if (!visit.presented && globalThis.document.visibilityState !== 'visible') retire(); };
    const loadingDeparture = (event: FocusEvent) => { if (!visit.presented && event.target === visit.opener.deref()) retire(); };
    const stop = () => {
      observer.disconnect();
      window.removeEventListener('blur', away); window.removeEventListener('pagehide', leave);
      globalThis.document.removeEventListener('visibilitychange', visibility);
      visit.canvas.deref()?.removeEventListener('pointerdown', leave, true);
      globalThis.document.removeEventListener('focusout', loadingDeparture, true);
    };
    observationRef.current = { observer, stop };
    observer.observe(globalThis.document.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: [...PREVIEW_ATTRIBUTES, 'hidden', 'style', 'inert', 'aria-hidden', 'data-state'] });
    window.addEventListener('blur', away); window.addEventListener('pagehide', leave);
    globalThis.document.addEventListener('visibilitychange', visibility);
    visit.canvas.deref()?.addEventListener('pointerdown', leave, true);
    globalThis.document.addEventListener('focusout', loadingDeparture, true);
    setReview(previous => ({ ...previous, visit, source, loaded: null, message: COPY.loading }));
    void import('./shape-selection-lazy/ShapeSelectionDialog').then(loaded => {
      if (!available(visit)) return;
      if (globalThis.document.activeElement !== visit.opener.deref()) { retire(); return; }
      setReview(previous => previous.visit === visit ? { ...previous, loaded, message: '' } : previous);
    }).catch(() => { if (ownerRef.current === visit && !visit.retired) retire(COPY.failed); });
  }, [available, retire]);

  const present = useCallback((visit: ShapeSelectionVisit) => {
    if (!available(visit) || !visit.presented && globalThis.document.activeElement !== visit.opener.deref()) return false;
    visit.presented = true;
    return true;
  }, [available]);

  const apply = useCallback((visit: ShapeSelectionVisit, draft: ShapeSelectionDraft, model: Loaded['shapeSelectionModel']) => {
    if (visit.busy || !available(visit)) return;
    const before = useEditorStore.getState();
    const doc = before.document;
    if (!doc) { retire(); return; }
    const geometry = model.parseShapeDraft(draft, doc.width, doc.height);
    if (!geometry) { setReview(previous => previous.visit === visit ? { ...previous, message: COPY.invalid } : previous); return; }
    if (!available(visit)) return;
    visit.consumed = true;
    visit.busy = true;
    const publication: { document: Document | null; history: EditorState['history'] | null; command: ReturnType<typeof commandPublishedForDocument> } = {
      document: null, history: null, command: null,
    };
    let incoming: Selection | null = null;
    let threw = false;
    try {
      incoming = model.rasterizeShape(geometry, doc.width, doc.height);
      const activity = lifecycleRef.current.activity?.deref();
      if (visit.retired || ownerRef.current !== visit || activity !== visit.activity.deref() || !idleActivity(activity)
        || !presented(visit, observationRef.current?.observer.takeRecords()) || !owns(visit, useEditorStore.getState())) {
        retire(COPY.retired); return;
      }
      visit.publication = (next, previous) => {
        const live = useEditorStore.getState();
        if (live.document !== next.document || live.history !== next.history) return false;
        if (!publication.document) {
          if (next.document === doc && previous.document === doc && next.history === before.history && previous.history === before.history) return true;
          if (previous.document !== doc || previous.history !== before.history || next.history !== before.history || !next.document || !incoming
            || !model.exactShapeSuccessor(doc, next.document, incoming, geometry.mode)) return false;
          publication.document = next.document;
          return true;
        }
        if (previous.document !== publication.document || next.document !== publication.document) return false;
        if (!publication.history) {
          if (previous.history === before.history && next.history === before.history) return true;
          const command = next.history.undoStack[next.history.undoStack.length - 1];
          if (previous.history !== before.history || !command || command.label !== COPY.historyLabel
            || !model.exactShapeHistory(before.history, next.history, command)) return false;
          publication.history = next.history; publication.command = command;
          return true;
        }
        return next.history === publication.history && previous.history === publication.history;
      };
      before.applySelection(incoming, geometry.mode, COPY.historyLabel);
    } catch { threw = true; }
    finally { visit.publication = null; visit.busy = false; }
    const after = useEditorStore.getState();
    const activity = lifecycleRef.current.activity?.deref();
    if (threw || visit.retired || ownerRef.current !== visit || !publication.document || !publication.history || !publication.command || !incoming
      || after.document !== publication.document || after.history !== publication.history || !context(visit, after)
      || activity !== visit.activity.deref() || !idleActivity(activity) || !presented(visit, observationRef.current?.observer.takeRecords())
      || commandPublishedForDocument(after.document) !== publication.command
      || !model.exactShapeSuccessor(doc, publication.document, incoming, geometry.mode)) {
      retire(COPY.unconfirmed, visit); return;
    }
    visit.document = new WeakRef(publication.document);
    visit.history = new WeakRef(publication.history);
    close(visit);
  }, [available, close, retire]);

  useLayoutEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.mounted = true;
    const observe = (next: EditorState, previous: EditorState) => {
      const visit = ownerRef.current;
      const activity = lifecycleRef.current.activity?.deref();
      if (visit && !visit.retired && (activity !== visit.activity.deref() || !idleActivity(activity)
        || !context(visit, previous) || !context(visit, next) || !context(visit, useEditorStore.getState())
        || !presented(visit, observationRef.current?.observer.takeRecords())
        || (visit.publication ? !visit.publication(next, previous)
          : !owns(visit, previous) || !owns(visit, next) || !owns(visit, useEditorStore.getState())))) retire();
      const enabled = idleActivity(activity) && eligible(useEditorStore.getState());
      setReview(prior => prior.available === enabled ? prior : { ...prior, available: enabled });
    };
    const unsubscribeEditor = useEditorStore.subscribe(observe);
    const unsubscribeTabs = useDocumentTabsStore.subscribe((next, previous) => {
      const visit = ownerRef.current;
      if (visit && !visit.retired && (next.activeTabId !== visit.tabId || previous.activeTabId !== visit.tabId
        || next.busy || next.transitioning || next.automationLease || next.automationIsolation
        || previous.busy || previous.transitioning || previous.automationLease || previous.automationIsolation)) retire();
      const state = useEditorStore.getState();
      if (!visit?.busy) observe(state, state);
      else {
        const activity = lifecycleRef.current.activity?.deref();
        if (!context(visit, state) || activity !== visit.activity.deref() || !idleActivity(activity)
          || !presented(visit, observationRef.current?.observer.takeRecords())) retire();
      }
    });
    const state = useEditorStore.getState(); observe(state, state);
    return () => {
      lifecycle.mounted = false;
      if (ownerRef.current) { ownerRef.current.retired = true; ownerRef.current.publication = null; }
      ownerRef.current = null;
      observationRef.current?.stop(); observationRef.current = null;
      unsubscribeEditor(); unsubscribeTabs();
    };
  }, [retire]);

  useLayoutEffect(() => {
    const enabled = idleActivity(lifecycleRef.current.activity?.deref()) && eligible(useEditorStore.getState());
    setReview(prior => prior.available === enabled ? prior : { ...prior, available: enabled });
    if (review.visit && !review.visit.retired && !review.visit.consumed && ownerRef.current === review.visit) available(review.visit);
  }, [available, editIsActive, review.visit]);

  return { review, open, close, present, apply };
}
