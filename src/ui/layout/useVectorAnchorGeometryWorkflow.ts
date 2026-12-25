import { useCallback, useLayoutEffect, useRef, useState } from 'react';

import { trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR } from '@/lib/shell/focusLayer';
import type { VectorAnchorRef } from '@/lib/vector/vectorPathEdit';
import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import type { VectorContent } from '@/model/VectorContent';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';

import { VECTOR_ANCHOR_GEOMETRY_COPY as COPY } from './vectorAnchorGeometryCopy';
import type { VectorGeometryDraft } from './vector-anchor-geometry-lazy/vectorAnchorGeometryModel';

type EditorState = ReturnType<typeof useEditorStore.getState>;
type Loaded = typeof import('./vector-anchor-geometry-lazy/VectorAnchorGeometryDialog');

/** Where the points lie on the photo. */
export interface VectorGeometrySnapshot {
  readonly name: string;
  readonly ref: VectorAnchorRef;
  readonly anchor: { x: number; y: number };
  readonly hIn: { x: number; y: number } | null;
  readonly hOut: { x: number; y: number } | null;
}

export interface VectorGeometryVisit {
  readonly token: string;
  readonly opener: WeakRef<HTMLElement>;
  readonly canvas: WeakRef<HTMLElement>;
  document: WeakRef<Document>;
  history: WeakRef<EditorState['history']>;
  layer: WeakRef<Layer>;
  content: WeakRef<VectorContent>;
  selection: WeakRef<VectorAnchorRef>;
  selectedLayers: WeakRef<string[]>;
  editTarget: WeakRef<NonNullable<EditorState['activeEditTarget']>> | null;
  readonly bridge: WeakRef<NonNullable<EditorState['resourceBridge']>>;
  readonly update: WeakRef<EditorState['updateVectorContent']>;
  readonly activity: WeakRef<() => boolean>;
  readonly epoch: number;
  readonly tabId: string;
  readonly layerId: string;
  readonly ref: VectorAnchorRef;
  readonly experience: EditorState['experienceMode'];
  readonly appearance: WeakRef<EditorState['appearance']>;
  readonly effectId: string | null;
  retired: boolean;
  presented: boolean;
  busy: boolean;
  decision: number;
  publication: ((next: EditorState, previous: EditorState) => boolean) | null;
}

const PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active',
  'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];

function eligible(state: EditorState): boolean {
  const tabs = useDocumentTabsStore.getState();
  const layer = findLayerById(state.document?.layers, state.activeLayerId);
  const ref = state.vectorSelection;
  return Boolean(state.document && state.document.revision >= 0 && state.resourceBridge && layer?.vector && !layer.locked
    && layer.type === 'raster' && !layer.text && !layer.smartObject && ref
    && [ref.shapeIndex, ref.subpathIndex, ref.anchorIndex].every(index => Number.isSafeInteger(index) && index >= 0)
    && layer.vector.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex]?.anchors[ref.anchorIndex]
    && state.activeTool === 'directSelect' && !state.hubOpen && !state.zenMode && !state.quickMaskActive
    && (!state.activeEditTarget || state.activeEditTarget.kind === 'layer' && state.activeEditTarget.layerId === layer.id)
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine
    && !tabs.busy && !tabs.transitioning && !tabs.automationLease && !tabs.automationIsolation && tabs.activeTabId
    && tabs.tabs.some(tab => tab.id === tabs.activeTabId && tab.kind === 'document'));
}

function context(visit: VectorGeometryVisit, state: EditorState): boolean {
  const ref = state.vectorSelection;
  return eligible(state) && state.documentReplacementEpoch === visit.epoch
    && useDocumentTabsStore.getState().activeTabId === visit.tabId && state.activeLayerId === visit.layerId
    && state.resourceBridge === visit.bridge.deref() && state.updateVectorContent === visit.update.deref()
    && state.experienceMode === visit.experience && state.appearance === visit.appearance.deref()
    && state.selectedEffectId === visit.effectId && ref?.shapeIndex === visit.ref.shapeIndex
    && ref.subpathIndex === visit.ref.subpathIndex && ref.anchorIndex === visit.ref.anchorIndex;
}

function owns(visit: VectorGeometryVisit, state: EditorState): boolean {
  return context(visit, state) && state.document === visit.document.deref() && state.history === visit.history.deref()
    && findLayerById(state.document?.layers, visit.layerId) === visit.layer.deref()
    && visit.layer.deref()?.vector === visit.content.deref() && state.vectorSelection === visit.selection.deref()
    && state.selectedLayerIds === visit.selectedLayers.deref()
    && state.activeEditTarget === (visit.editTarget?.deref() ?? null);
}

function snapshot(visit: VectorGeometryVisit): VectorGeometrySnapshot | null {
  const layer = visit.layer.deref();
  const anchor = visit.content.deref()?.shapes[visit.ref.shapeIndex]?.path.subpaths[visit.ref.subpathIndex]?.anchors[visit.ref.anchorIndex];
  if (!layer || !anchor) return null;
  const onPhoto = (point: { x: number; y: number }) => trySourceToDocumentPoint(layer, point) ?? { x: point.x, y: point.y };
  return { name: layer.name.length > 256 ? layer.name.slice(0, 255) + '…' : layer.name,
    ref: { shapeIndex: visit.ref.shapeIndex, subpathIndex: visit.ref.subpathIndex, anchorIndex: visit.ref.anchorIndex },
    anchor: onPhoto(anchor), hIn: anchor.hIn ? onPhoto(anchor.hIn) : null, hOut: anchor.hOut ? onPhoto(anchor.hOut) : null };
}

function ownSurface(visit: VectorGeometryVisit): HTMLElement | null {
  return globalThis.document.getElementById(visit.token);
}

function presented(visit: VectorGeometryVisit, records: MutationRecord[] = []): boolean {
  const canvas = visit.canvas.deref();
  if (!canvas?.isConnected || (!visit.presented && globalThis.document.visibilityState !== 'visible')
    || PREVIEW_ATTRIBUTES.some(name => canvas.getAttribute(name) === 'true')
    || canvas.querySelector('[data-inline-text-editor="true"], [data-crop-preview="true"]')
    || records.some(record => record.target === canvas && PREVIEW_ATTRIBUTES.includes(record.attributeName ?? '') && record.oldValue === 'true'
      || record.type === 'childList' && [...record.removedNodes].some(node => node === canvas || node.contains(canvas))
      || record.attributeName === 'data-state' && record.oldValue === 'open' && record.target instanceof Element
        && record.target.matches('[data-gimpshop-focus-layer="true"]') && record.target !== ownSurface(visit)
      || record.target instanceof HTMLElement && record.target.contains(canvas)
        && (record.attributeName === 'hidden' && record.oldValue !== null
          || record.attributeName === 'style' && /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(record.oldValue ?? '')))) return false;
  const own = ownSurface(visit);
  for (let node: HTMLElement | null = canvas; node; node = node.parentElement) {
    if (node.hidden || node.style.display === 'none' || node.style.visibility === 'hidden'
      || !own && (node.hasAttribute('inert') || node.getAttribute('aria-hidden') === 'true')) return false;
  }
  return [...globalThis.document.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
    .every(surface => Boolean(own && (surface === own || surface.contains(own))));
}

function idleActivity(activity: (() => boolean) | undefined): boolean {
  if (!activity) return false;
  try { return activity() === false; } catch { return false; }
}

/** Native objects live only through this synchronous capture; the import continuation receives weak owners. */
function captureVisit(element: HTMLElement, activity: (() => boolean) | undefined): VectorGeometryVisit | null {
  const before = useEditorStore.getState();
  const layer = findLayerById(before.document?.layers, before.activeLayerId);
  const canvas = globalThis.document.getElementById('canvas-workspace');
  const tabId = useDocumentTabsStore.getState().activeTabId;
  if (!activity || !idleActivity(activity) || !eligible(before) || !before.document || !layer?.vector
    || !before.vectorSelection || !before.resourceBridge || !canvas || !tabId) return null;
  element.focus({ preventScroll: true });
  const visit: VectorGeometryVisit = {
    token: 'vector-anchor-' + crypto.randomUUID(), opener: new WeakRef(element), canvas: new WeakRef(canvas),
    document: new WeakRef(before.document), history: new WeakRef(before.history), layer: new WeakRef(layer), content: new WeakRef(layer.vector),
    selection: new WeakRef(before.vectorSelection), selectedLayers: new WeakRef(before.selectedLayerIds),
    editTarget: before.activeEditTarget ? new WeakRef(before.activeEditTarget) : null, bridge: new WeakRef(before.resourceBridge),
    update: new WeakRef(before.updateVectorContent), activity: new WeakRef(activity), epoch: before.documentReplacementEpoch, tabId, layerId: layer.id,
    ref: { shapeIndex: before.vectorSelection.shapeIndex, subpathIndex: before.vectorSelection.subpathIndex, anchorIndex: before.vectorSelection.anchorIndex },
    experience: before.experienceMode, appearance: new WeakRef(before.appearance), effectId: before.selectedEffectId,
    retired: false, presented: false, busy: false, decision: -1, publication: null,
  };
  return presented(visit) && owns(visit, useEditorStore.getState()) ? visit : null;
}

/** A missing canvas activity port fails closed; the native host must supply its complete edit predicate. */
export function useVectorAnchorGeometryWorkflow(editIsActive?: () => boolean) {
  const ownerRef = useRef<VectorGeometryVisit | null>(null);
  const lifecycleRef = useRef({ mounted: false, activity: editIsActive ? new WeakRef(editIsActive) : null });
  lifecycleRef.current.activity = editIsActive ? new WeakRef(editIsActive) : null;
  const observationRef = useRef<{ observer: MutationObserver; stop: () => void } | null>(null);
  const [review, setReview] = useState<{ available: boolean; visit: VectorGeometryVisit | null; loaded: Loaded | null; source: VectorGeometrySnapshot | null; message: string }>({
    available: false, visit: null, loaded: null, source: null, message: '',
  });

  const retire = useCallback((message: string = COPY.retired, settlement?: VectorGeometryVisit) => {
    const visit = ownerRef.current;
    if (!visit || settlement && settlement !== visit || visit.retired && (!settlement || message !== COPY.unconfirmed)) return;
    if (!visit.retired) {
      visit.retired = true;
      observationRef.current?.stop();
      observationRef.current = null;
    }
    if (lifecycleRef.current.mounted) setReview(previous => previous.visit === visit ? { ...previous, message } : previous);
  }, []);

  const available = useCallback((visit: VectorGeometryVisit) => {
    const activity = lifecycleRef.current.activity?.deref();
    if (!lifecycleRef.current.mounted || ownerRef.current !== visit || visit.retired || activity !== visit.activity.deref() || !idleActivity(activity)
      || !presented(visit, observationRef.current?.observer.takeRecords()) || !owns(visit, useEditorStore.getState())) {
      if (ownerRef.current === visit) retire();
      return false;
    }
    return true;
  }, [retire]);

  const close = useCallback((visit: VectorGeometryVisit | null) => {
    if (visit && (ownerRef.current !== visit || visit.busy)) return;
    const active = globalThis.document.activeElement;
    const loadingFocus = visit && active instanceof Element
      && active.closest('[data-vector-anchor-loading]')?.getAttribute('data-vector-anchor-loading') === visit.token;
    if (visit) visit.retired = true;
    ownerRef.current = null;
    observationRef.current?.stop();
    observationRef.current = null;
    setReview(previous => ({ ...previous, visit: null, loaded: null, source: null, message: '' }));
    if (visit && loadingFocus && globalThis.document.visibilityState === 'visible' && owns(visit, useEditorStore.getState())
      && !globalThis.document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) {
      visit.opener.deref()?.focus({ preventScroll: true });
    }
  }, []);

  const open = useCallback((element: HTMLElement) => {
    if (ownerRef.current || !lifecycleRef.current.mounted) return;
    const visit = captureVisit(element, lifecycleRef.current.activity?.deref());
    if (!visit) return;
    ownerRef.current = visit;
    const observer = new MutationObserver(records => {
      if (!presented(visit, records)) retire();
      else if (!visit.busy) available(visit);
    });
    const leave = () => retire();
    // Once shown, another window leaves the box as it is; the store watch still ends it when the photo moves on.
    const away = () => { if (!visit.presented) retire(); };
    const visibility = () => { if (!visit.presented && globalThis.document.visibilityState !== 'visible') retire(); };
    // Loading focus departure retires the visit even if focus returns before the import settles.
    const loadingDeparture = (event: FocusEvent) => {
      if (!visit.presented && event.target === visit.opener.deref()) retire();
    };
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
    // Capture precedes native ruler admission, including gestures that cancel without store publication.
    visit.canvas.deref()?.addEventListener('pointerdown', leave, true);
    globalThis.document.addEventListener('focusout', loadingDeparture, true);
    setReview(previous => ({ ...previous, visit, loaded: null, source: snapshot(visit), message: COPY.loading }));
    void import('./vector-anchor-geometry-lazy/VectorAnchorGeometryDialog').then(loaded => {
      if (!available(visit)) return;
      if (globalThis.document.activeElement !== visit.opener.deref()) { retire(); return; }
      setReview(previous => previous.visit === visit ? { ...previous, loaded, message: '' } : previous);
    }).catch(() => {
      if (ownerRef.current !== visit || visit.retired) return;
      retire(COPY.failed);
    });
  }, [available, retire]);

  const present = useCallback((visit: VectorGeometryVisit) => {
    if (!available(visit) || !visit.presented && globalThis.document.activeElement !== visit.opener.deref()) return false;
    visit.presented = true;
    return true;
  }, [available]);

  const apply = useCallback((visit: VectorGeometryVisit, draft: VectorGeometryDraft, model: Loaded['geometryModel']) => {
    if (visit.busy || draft.decision <= visit.decision || !available(visit)) return null;
    visit.decision = draft.decision;
    const before = useEditorStore.getState();
    const document = before.document;
    const layer = visit.layer.deref();
    if (!document || !layer) { retire(); return null; }
    let prepared: ReturnType<Loaded['geometryModel']['prepareGeometryEdit']>;
    try { prepared = model.prepareGeometryEdit(before, layer, visit.ref, draft); }
    catch {
      setReview(previous => previous.visit === visit ? { ...previous, message: COPY.preservation } : previous);
      return null;
    }
    if (prepared.status !== 'ready') {
      setReview(previous => previous.visit === visit ? { ...previous, message: COPY[prepared.status] } : previous);
      return null;
    }
    const content = prepared.content;
    if (!available(visit)) return null;
    const publication: { document: Document | null; history: EditorState['history'] | null; command: ReturnType<typeof commandPublishedForDocument> } = {
      document: null, history: null, command: null,
    };
    const label = draft.kind === 'anchor' ? COPY.moveAnchor : COPY.moveHandle;
    visit.busy = true;
    visit.publication = (next, previous) => {
      const live = useEditorStore.getState();
      if (live.document !== next.document || live.history !== next.history
        || !model.exactGeometryFields(next.activeEditTarget, before.activeEditTarget)
        || !model.exactGeometryFields(previous.activeEditTarget, before.activeEditTarget)
        || !model.exactGeometryFields(next.selectedLayerIds, before.selectedLayerIds)
        || !model.exactGeometryFields(previous.selectedLayerIds, before.selectedLayerIds)) return false;
      if (!publication.document) {
        if (next.document === document && previous.document === document && next.history === before.history && previous.history === before.history) return true;
        if (previous.document !== document || previous.history !== before.history || next.history !== before.history || !next.document
          || !model.exactGeometrySuccessor(document, next.document, visit.layerId, content)) return false;
        publication.document = next.document;
        return true;
      }
      if (previous.document !== publication.document || next.document !== publication.document) return false;
      if (!publication.history) {
        if (previous.history === before.history && next.history === before.history) return true;
        const command = next.history.undoStack[next.history.undoStack.length - 1];
        if (previous.history !== before.history || !command || command.label !== label
          || !model.exactGeometryHistory(before.history, next.history, command)) return false;
        publication.history = next.history;
        publication.command = command;
        return true;
      }
      return next.history === publication.history && previous.history === publication.history;
    };
    let threw = false;
    try { before.updateVectorContent(visit.layerId, content, label); }
    catch { threw = true; }
    finally { visit.publication = null; visit.busy = false; }
    const after = useEditorStore.getState();
    const nextLayer = findLayerById(after.document?.layers, visit.layerId);
    if (threw || visit.retired || ownerRef.current !== visit || !publication.document || !publication.history || !publication.command
      || after.document !== publication.document || after.history !== publication.history || !context(visit, after)
      || commandPublishedForDocument(after.document) !== publication.command || !nextLayer?.vector || !after.vectorSelection
      || !model.exactGeometrySuccessor(document, publication.document, visit.layerId, content)) {
      retire(COPY.unconfirmed, visit);
      return null;
    }
    visit.document = new WeakRef(publication.document);
    visit.history = new WeakRef(publication.history);
    visit.layer = new WeakRef(nextLayer);
    visit.content = new WeakRef(nextLayer.vector);
    visit.selection = new WeakRef(after.vectorSelection);
    visit.selectedLayers = new WeakRef(after.selectedLayerIds);
    visit.editTarget = after.activeEditTarget ? new WeakRef(after.activeEditTarget) : null;
    if (!available(visit)) return null;
    const source = snapshot(visit);
    setReview(previous => previous.visit === visit ? { ...previous, source, message: draft.kind === 'anchor' ? COPY.applied : COPY.appliedHandle } : previous);
    return source;
  }, [available, retire]);

  useLayoutEffect(() => {
    const lifecycle = lifecycleRef.current;
    lifecycle.mounted = true;
    const observe = (next: EditorState, previous: EditorState) => {
      const visit = ownerRef.current;
      const activity = lifecycleRef.current.activity?.deref();
      if (visit && !visit.retired) {
        if (activity !== visit.activity.deref() || !idleActivity(activity) || !context(visit, previous) || !context(visit, next) || !context(visit, useEditorStore.getState())
          || !presented(visit, observationRef.current?.observer.takeRecords())
          || (visit.publication ? !visit.publication(next, previous)
            : !owns(visit, previous) || !owns(visit, next) || !owns(visit, useEditorStore.getState()))) retire();
      }
      const enabled = idleActivity(activity) && eligible(useEditorStore.getState());
      setReview(prior => prior.available === enabled ? prior : { ...prior, available: enabled });
    };
    const unsubscribeEditor = useEditorStore.subscribe(observe);
    const unsubscribeTabs = useDocumentTabsStore.subscribe((next, previous) => {
      const visit = ownerRef.current;
      if (visit && !visit.retired && (previous.activeTabId !== visit.tabId || next.activeTabId !== visit.tabId
        || previous.busy || previous.transitioning || previous.automationLease || previous.automationIsolation)) retire();
      const state = useEditorStore.getState();
      if (visit?.busy) {
        const activity = lifecycleRef.current.activity?.deref();
        if (!context(visit, state) || activity !== visit.activity.deref() || !idleActivity(activity)
          || !presented(visit, observationRef.current?.observer.takeRecords())) retire();
        const enabled = idleActivity(activity) && eligible(state);
        setReview(prior => prior.available === enabled ? prior : { ...prior, available: enabled });
      } else observe(state, state);
    });
    const state = useEditorStore.getState();
    observe(state, state);
    return () => {
      lifecycle.mounted = false;
      if (ownerRef.current) { ownerRef.current.retired = true; ownerRef.current.publication = null; }
      ownerRef.current = null;
      observationRef.current?.stop();
      observationRef.current = null;
      unsubscribeEditor(); unsubscribeTabs();
    };
  }, [retire]);

  useLayoutEffect(() => {
    const visit = review.visit;
    const enabled = idleActivity(lifecycleRef.current.activity?.deref()) && eligible(useEditorStore.getState());
    setReview(prior => prior.available === enabled ? prior : { ...prior, available: enabled });
    if (!visit || visit.retired || ownerRef.current !== visit) return;
    available(visit);
  }, [available, editIsActive, review.visit]);

  return { review, open, close, available, present, apply };
}
