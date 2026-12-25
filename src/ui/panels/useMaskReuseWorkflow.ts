import { useLayoutEffect, useRef, useState, type ComponentType, type RefObject } from 'react';

import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { commandPublishedForDocument, documentsSharePublishedLineage, useEditorStore, type ActiveEditTarget, type LayerResourceBridge } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, RADIX_FOCUS_GUARD_SELECTOR } from '@/lib/shell/focusLayer';
import { arrowText } from '@/lib/shell/copyFormat';
import type { MaskReuseWorkspaceProps } from '@/ui/panels/mask-reuse-lazy/MaskReuseWorkspace';
import { MASK_REUSE_LAUNCH_COPY as COPY } from './maskReuseCopy';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type { ShowNotification } from '@/lib/platform/notifications';

type Context = ReturnType<typeof useEditorStore.getState>;
export interface MaskReuseReview {
  readonly visit: object;
  readonly phase: 'source' | 'destination' | 'complete' | 'retired' | 'uncertain' | 'refused';
  readonly documentName: string;
  readonly sourceId: string;
  readonly sourceName: string;
  readonly sourcePath: string;
  readonly sourceEnabled: boolean;
  readonly replacesSelection: boolean;
  readonly message: string | null;
}
interface Owner {
  document: WeakRef<Document>;
  history: WeakRef<HistoryState>;
  bridge: WeakRef<LayerResourceBridge> | null;
  epoch: number;
  revision: number;
  activeId: string | null;
  editTarget: ActiveEditTarget | null;
  selectedIds: readonly string[];
  selectedEffectId: string | null;
  solo: WeakRef<NonNullable<Context['effectSoloTarget']>> | null;
  undo: readonly WeakRef<Command>[];
  redo: readonly WeakRef<Command>[];
  quickMask: boolean;
  showPanels: boolean;
}
interface Visit {
  review: MaskReuseReview;
  owner: Owner | null;
  departed: boolean;
  selectionAbort: AbortController;
  dispatch: ((state: Context, previous: Context, live: Context) => boolean) | null;
  content: WeakRef<HTMLElement> | null;
  opener: WeakRef<HTMLButtonElement>;
  drain: () => void;
  dispose: () => void;
}
interface Presentation {
  review: MaskReuseReview;
  workspace: ComponentType<MaskReuseWorkspaceProps> | null;
  loadFailed: boolean;
}

function sameIds(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}
function sameTarget(a: ActiveEditTarget | null, b: ActiveEditTarget | null): boolean {
  return a?.kind === b?.kind && a?.layerId === b?.layerId;
}
function capture(state: Context): Owner | null {
  return state.document ? {
    document: new WeakRef(state.document), history: new WeakRef(state.history), bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
    epoch: state.documentReplacementEpoch, revision: state.document.revision, activeId: state.activeLayerId,
    editTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null, selectedIds: [...state.selectedLayerIds],
    selectedEffectId: state.selectedEffectId, solo: state.effectSoloTarget ? new WeakRef(state.effectSoloTarget) : null,
    undo: state.history.undoStack.map((command) => new WeakRef(command)), redo: state.history.redoStack.map((command) => new WeakRef(command)),
    quickMask: state.quickMaskActive, showPanels: state.showPanels,
  } : null;
}
function environment(owner: Owner, state: Context): boolean {
  return state.documentReplacementEpoch === owner.epoch && state.resourceBridge === (owner.bridge?.deref() ?? null)
    && !state.hubOpen && !state.zenMode && state.showPanels === owner.showPanels
    && state.quickMaskActive === owner.quickMask && !state.effectDraft && !state.opacityDraft;
}
function current(owner: Owner | null, state: Context): boolean {
  return owner !== null && state.document === owner.document.deref() && state.document?.revision === owner.revision
    && state.history === owner.history.deref() && environment(owner, state)
    && state.activeLayerId === owner.activeId && sameTarget(state.activeEditTarget, owner.editTarget)
    && sameIds(state.selectedLayerIds, owner.selectedIds) && state.selectedEffectId === owner.selectedEffectId
    && state.effectSoloTarget === (owner.solo?.deref() ?? null)
    && state.history.undoStack.length === owner.undo.length && state.history.redoStack.length === owner.redo.length
    && owner.undo.every((command, index) => state.history.undoStack[index] === command.deref())
    && owner.redo.every((command, index) => state.history.redoStack[index] === command.deref());
}
function sameFields<T extends object>(before: T, after: T, changed: readonly (keyof T)[]): boolean {
  // Both sides' keys: a field written as undefined where there was none is no change.
  const keys = Object.keys({ ...before, ...after }) as (keyof T)[];
  return keys.every((key) => changed.includes(key) || before[key] === after[key]);
}
function freshHistory(before: HistoryState, after: HistoryState, label: string): boolean {
  const newest = after.undoStack[after.undoStack.length - 1];
  const prefix = after.undoStack.slice(0, -1);
  return after !== before && newest !== undefined && newest.label === label
    && !before.undoStack.includes(newest) && !before.redoStack.includes(newest) && after.redoStack.length === 0
    && prefix.length <= before.undoStack.length
    && prefix.every((command, index) => command === before.undoStack[before.undoStack.length - prefix.length + index]);
}
function unlocked(document: Document, layer: Layer): boolean {
  const seen = new Set<string>();
  let cursor: Layer | undefined = layer;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    if (cursor.locked) return false;
    cursor = document.layers.find((candidate) => candidate.id === cursor?.parentId);
  }
  return true;
}
function sourcePath(document: Document, layer: Layer): string {
  const parts: string[] = [], seen = new Set<string>();
  let cursor: Layer | undefined = layer;
  while (cursor && !seen.has(cursor.id)) {
    seen.add(cursor.id);
    const siblings = document.layers.filter((candidate) => candidate.parentId === cursor?.parentId);
    parts.unshift(`${cursor.name} (${siblings.length - siblings.indexOf(cursor)})`);
    cursor = document.layers.find((candidate) => candidate.id === cursor?.parentId);
  }
  return parts.reduce((path, part) => path ? arrowText(path, part) : part, '');
}
function visible(panel: HTMLElement): boolean {
  if (!panel.isConnected || panel.getClientRects().length === 0) return false;
  for (let node: HTMLElement | null = panel; node; node = node.parentElement) {
    if (node.hidden || node.hasAttribute('inert')) return false;
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false;
  }
  return true;
}

/** One visit owns weak native witnesses. Any foreign edge permanently consumes continuation. */
export function useMaskReuseWorkflow(panelRef: RefObject<HTMLDivElement>, listRef: RefObject<HTMLDivElement>,
  notify: ShowNotification | undefined) {
  const [presentation, setPresentation] = useState<Presentation | null>(null);
  const visitRef = useRef<Visit | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<{ id: number; dispose: () => void } | null>(null);

  const publish = (visit: Visit, patch: Partial<MaskReuseReview>) => {
    if (visitRef.current !== visit) return;
    visit.review = { ...visit.review, ...patch };
    setPresentation((old) => old?.review.visit === visit.review.visit ? { ...old, review: visit.review } : old);
  };
  const retire = (visit: Visit) => {
    if (visit.departed || visitRef.current !== visit) return;
    visit.departed = true;
    visit.owner = null;
    visit.dispose();
    if (!visit.content?.deref()?.isConnected) { visitRef.current = null; setPresentation(null); return; }
    publish(visit, { phase: visit.dispatch ? 'uncertain' : 'retired', message: visit.dispatch ? COPY.uncertain : COPY.retired });
  };
  const close = (returnToLayers = false) => {
    const visit = visitRef.current;
    if (!visit) return;
    visit.drain();
    const confirmed = returnToLayers && visit.review.phase === 'complete' && current(visit.owner, useEditorStore.getState());
    const activeId = confirmed ? visit.owner?.activeId : null;
    const owner = visit.owner;
    visit.departed = true;
    visit.dispose();
    visit.owner = null;
    visitRef.current = null;
    setPresentation(null);
    frameRef.current?.dispose();
    const dom = panelRef.current?.ownerDocument;
    if (!dom || !owner) return;
    let valid = current(owner, useEditorStore.getState());
    const cancel = () => { valid = false; };
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (!current(owner, previous) || !current(owner, next) || !current(owner, useEditorStore.getState())) valid = false;
    });
    dom.addEventListener('pointerdown', cancel, true);
    dom.addEventListener('keydown', cancel, true);
    dom.addEventListener('focusin', cancel, true);
    const dispose = () => {
      if (frameRef.current) window.cancelAnimationFrame(frameRef.current.id);
      unsubscribe();
      dom.removeEventListener('pointerdown', cancel, true);
      dom.removeEventListener('keydown', cancel, true);
      dom.removeEventListener('focusin', cancel, true);
      frameRef.current = null;
    };
    const id = window.requestAnimationFrame(() => {
      dispose();
      frameRef.current = null;
      const panel = panelRef.current;
      if (!valid || visitRef.current || !panel || !visible(panel)) return;
      const focused = panel.ownerDocument.activeElement;
      if (focused instanceof HTMLElement && focused !== panel.ownerDocument.body && focused.isConnected
        && !visit.content?.deref()?.contains(focused)
        && !focused.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]')) return;
      if (confirmed && !current(owner, useEditorStore.getState())) return;
      const row = activeId ? [...(listRef.current?.querySelectorAll<HTMLElement>('[data-layer-id]') ?? [])]
        .find((candidate) => candidate.dataset.layerId === activeId) : null;
      const target = row && visible(row) ? row : launcherRef.current ?? visit.opener.deref();
      if (target && visible(target)) target.focus({ preventScroll: true });
    });
    frameRef.current = { id, dispose };
  };
  useLayoutEffect(() => () => {
    const visit = visitRef.current;
    if (visit) { visit.departed = true; visit.owner = null; visit.dispose(); }
    visitRef.current = null;
    frameRef.current?.dispose();
  }, []);

  const open = () => {
    frameRef.current?.dispose();
    const state = useEditorStore.getState(), panel = panelRef.current, opener = launcherRef.current;
    const source = state.document?.layers.find((layer) => layer.id === state.activeLayerId);
    if (visitRef.current || !panel || !opener || !visible(panel) || state.hubOpen || state.zenMode
      || state.effectDraft || state.opacityDraft || !source?.hasMask || !state.document
      || state.document.activeLayerId !== state.activeLayerId
      || state.selectedLayerIds.length !== 1 || state.selectedLayerIds[0] !== source.id) return;
    const owner = capture(state);
    if (!owner) return;
    const visit: Visit = {
      review: { visit: {}, phase: 'source', documentName: state.document.name, sourceId: source.id,
        sourceName: source.name, sourcePath: sourcePath(state.document, source), sourceEnabled: source.maskEnabled,
        replacesSelection: Boolean(state.document.selection), message: null },
      owner, departed: false, selectionAbort: new AbortController(), dispatch: null, content: null, opener: new WeakRef(opener),
      drain: () => undefined, dispose: () => undefined,
    };
    visitRef.current = visit;
    setPresentation({ review: visit.review, workspace: null, loadFailed: false });
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (visit.departed) return;
      const live = useEditorStore.getState();
      if (visit.dispatch ? !visit.dispatch(next, previous, live)
        : !current(visit.owner, previous) || !current(visit.owner, next) || !current(visit.owner, live)) retire(visit);
    });
    const dom = panel.ownerDocument;
    const ancestors: HTMLElement[] = [];
    for (let node: HTMLElement | null = panel; node && node !== dom.body; node = node.parentElement) ancestors.push(node);
    const ownLayer = (node: Element) => node === visit.content?.deref()
      || Boolean(node.querySelector('[data-mask-reuse-workspace]') || node.closest('[data-mask-reuse-workspace]'));
    const foreignLayer = (node: Element) => node.matches(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && !ownLayer(node);
    const observe = (records: MutationRecord[]) => {
      if (visit.departed) return;
      if (!visible(panel) || records.some((record) => ancestors.includes(record.target as HTMLElement)
        && record.type === 'attributes')) { retire(visit); return; }
      for (const record of records) {
        if (record.target instanceof Element && record.attributeName === 'data-state'
          && record.oldValue === 'open' && record.target.getAttribute('data-gimpshop-focus-layer') === 'true'
          && !ownLayer(record.target)) { retire(visit); return; }
        for (const removed of record.removedNodes) {
          if (removed instanceof Element && removed.contains(panel)) { retire(visit); return; }
        }
        for (const added of record.addedNodes) {
          if (added instanceof Element && [added, ...added.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].some(foreignLayer)) {
            retire(visit); return;
          }
        }
      }
      if ([...dom.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].some(foreignLayer)) retire(visit);
    };
    const observer = new MutationObserver(observe);
    for (const node of ancestors) observer.observe(node, { attributes: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'inert', 'style', 'class', 'data-state'] });
    observer.observe(dom.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['data-state', 'data-gimpshop-focus-layer'] });
    visit.drain = () => observe(observer.takeRecords());
    const gesture = (event: Event) => {
      visit.drain();
      if (event.target instanceof Node && (visit.content?.deref()?.contains(event.target) || event.target === opener)) return;
      retire(visit);
    };
    const focus = (event: FocusEvent) => {
      visit.drain();
      const target = event.target;
      if (target instanceof Element && (target === dom.body || target === dom.documentElement
        || target === opener || target.matches(RADIX_FOCUS_GUARD_SELECTOR) || visit.content?.deref()?.contains(target))) return;
      retire(visit);
    };
    // Once shown, another window leaves the chosen layer as it is; the store watch still ends it when the photo moves on.
    const visibility = () => { if (!visit.content && dom.visibilityState !== 'visible') retire(visit); };
    const blur = () => { if (!visit.content) retire(visit); };
    dom.addEventListener('pointerdown', gesture, true);
    dom.addEventListener('keydown', gesture, true);
    dom.addEventListener('focusin', focus, true);
    dom.addEventListener('visibilitychange', visibility);
    dom.defaultView?.addEventListener('blur', blur);
    visit.dispose = () => {
      visit.selectionAbort.abort();
      unsubscribe(); observer.disconnect();
      dom.removeEventListener('pointerdown', gesture, true);
      dom.removeEventListener('keydown', gesture, true);
      dom.removeEventListener('focusin', focus, true);
      dom.removeEventListener('visibilitychange', visibility);
      dom.defaultView?.removeEventListener('blur', blur);
      visit.drain = () => undefined;
      visit.dispose = () => undefined;
    };
    void import('@/ui/panels/mask-reuse-lazy/MaskReuseWorkspace').then((module) => {
      visit.drain();
      if (visitRef.current !== visit || visit.departed || !current(visit.owner, useEditorStore.getState())) return;
      setPresentation({ review: visit.review, workspace: module.MaskReuseWorkspace, loadFailed: false });
    }, () => {
      if (visitRef.current !== visit || visit.departed) return;
      visit.departed = true; visit.owner = null; visit.dispose();
      setPresentation({ review: visit.review, workspace: null, loadFailed: true });
    });
  };

  const admitted = (phase: MaskReuseReview['phase']) => {
    const visit = visitRef.current;
    if (!visit || visit.departed || visit.dispatch || visit.review.phase !== phase) return null;
    visit.drain();
    if (visit.departed || !current(visit.owner, useEditorStore.getState())) { retire(visit); return null; }
    try {
      useEditorStore.getState().assertDocumentTransitionIdle();
      useEditorStore.getState().assertDocumentMutationAuthority();
    } catch {
      visit.departed = true; visit.owner = null; visit.dispose();
      publish(visit, { phase: 'refused', message: phase === 'destination' ? COPY.destinationRefused : COPY.refused });
      return null;
    }
    return visit;
  };

  const runCommand = async (visit: Visit, kind: 'selection' | 'mask'): Promise<boolean> => {
    const before = useEditorStore.getState(), document = before.document, owner = visit.owner;
    if (!document || !owner) return false;
    const beforeHistory = { ...before.history, undoStack: [...before.history.undoStack], redoStack: [...before.history.redoStack] };
    const label = kind === 'selection' ? 'Mask to selection' : 'Add mask from selection';
    const trace: { step: number; published: Document | null; last: Context } = { step: 0, published: null, last: before };
    visit.dispatch = (next, previous, live) => {
      if (previous !== trace.last || live !== next || !environment(owner, next)
        || next.activeLayerId !== before.activeLayerId || !sameIds(next.selectedLayerIds, before.selectedLayerIds)
        || next.selectedEffectId !== before.selectedEffectId || next.effectSoloTarget !== before.effectSoloTarget) return false;
      if (trace.step === 0 && next.document !== document) {
        const after = next.document;
        if (!after || after.revision !== document.revision + 1 || next.history !== before.history
          || !sameTarget(next.activeEditTarget, before.activeEditTarget)
          || !sameFields(document, after, kind === 'selection' ? ['selection', 'revision'] : ['layers', 'selection', 'revision'])) return false;
        if (kind === 'selection') {
          if (!after.selection?.bounds || after.selection === document.selection) return false;
        } else {
          // The new mask takes the selection.
          if (after.selection !== null || after.layers.length !== document.layers.length || !after.layers.every((layer, index) => {
            const prior = document.layers[index];
            return prior.id === before.activeLayerId ? layer !== prior && layer.hasMask && layer.maskEnabled && layer.maskLinked
              && sameFields(prior, layer, ['hasMask', 'maskEnabled', 'maskLinked', 'maskProperties']) : layer === prior;
          })) return false;
        }
        trace.published = after; trace.step = 1;
      } else if (kind === 'mask' && trace.step === 1 && next.document === trace.published && next.history === before.history
        && next.activeEditTarget?.kind === 'mask' && next.activeEditTarget.layerId === before.activeLayerId) {
        trace.step = 2;
      } else if (trace.step === (kind === 'selection' ? 1 : 2) && next.document === trace.published
        && freshHistory(beforeHistory, next.history, label)
        && sameTarget(next.activeEditTarget, kind === 'mask' ? { kind: 'mask', layerId: before.activeLayerId! } : before.activeEditTarget)) {
        trace.step = 3;
      } else if (!current(capture(trace.last), next)) return false;
      trace.last = next;
      return true;
    };
    let result: Awaited<ReturnType<Context['selectFromActiveLayerMask']>> | null = null;
    try {
      if (kind === 'selection') result = await before.selectFromActiveLayerMask(undefined, visit.selectionAbort.signal);
      else before.addLayerMask('selection');
    } catch { /* Exact native publication, not a returned exception, settles the outcome. */ }
    visit.drain();
    const after = useEditorStore.getState();
    const newest = after.history.undoStack[after.history.undoStack.length - 1];
    const proven = !visit.departed && trace.step === 3 && after === trace.last && after.document === trace.published
      && newest !== undefined && commandPublishedForDocument(trace.published) === newest
      && freshHistory(beforeHistory, after.history, label) && (kind === 'mask' || result === 'applied');
    visit.dispatch = null;
    if (proven) { visit.owner = capture(after); return true; }
    if (!visit.departed) {
      const unchanged = current(owner, after);
      visit.owner = null; visit.departed = true; visit.dispose();
      publish(visit, { phase: unchanged ? 'refused' : 'uncertain', message: kind === 'selection' && unchanged
        ? result === 'empty' ? COPY.empty : COPY.refused : kind === 'mask' && unchanged ? COPY.maskRefused : COPY.uncertain });
    }
    return false;
  };
  const makeSelection = async () => {
    const visit = admitted('source');
    if (visit && await runCommand(visit, 'selection')) publish(visit, { phase: 'destination', message: COPY.selectionMade });
  };
  const addMask = async (destinationId: string) => {
    const visit = admitted('destination');
    if (!visit) return;
    const before = useEditorStore.getState(), document = before.document, owner = visit.owner;
    const destination = document?.layers.find((layer) => layer.id === destinationId);
    if (!document || !owner || !destination || destination.hasMask || !unlocked(document, destination) || !document.selection?.bounds) {
      visit.departed = true; visit.owner = null; visit.dispose();
      publish(visit, { phase: 'refused', message: COPY.destinationRefused });
      return;
    }
    const activation: { state: Context | null } = { state: null };
    let notifications = 0, threw = false;
    visit.dispatch = (next, previous, live) => {
      notifications += 1;
      const after = next.document;
      const valid = notifications === 1 && previous === before && live === next && after !== null && after !== document
        && sameFields(document, after, ['activeLayerId']) && after.activeLayerId === destinationId
        && environment(owner, next) && next.history === before.history && next.activeLayerId === destinationId
        && sameIds(next.selectedLayerIds, [destinationId]) && next.activeEditTarget?.kind === 'layer'
        && next.activeEditTarget.layerId === destinationId && next.selectedEffectId === null && next.effectSoloTarget === null;
      if (valid) activation.state = next;
      return valid;
    };
    try { before.setActiveLayer(destinationId); } catch { threw = true; }
    visit.drain();
    const after = useEditorStore.getState();
    const proven = !threw && !visit.departed && notifications === 1 && activation.state === after && after.document !== null
      && documentsSharePublishedLineage(document, after.document);
    visit.dispatch = null;
    if (!proven) {
      if (!visit.departed) { visit.departed = true; visit.owner = null; visit.dispose(); publish(visit, { phase: 'uncertain', message: COPY.uncertain }); }
      return;
    }
    visit.owner = capture(after);
    if (!current(visit.owner, useEditorStore.getState())) { retire(visit); return; }
    if (!await runCommand(visit, 'mask')) return;
    visit.review = { ...visit.review, phase: 'complete' };
    showDocumentEditSuccess(notify, COPY.complete, before);
    close(true);
  };
  const bindContent = (node: HTMLElement | null) => {
    const visit = visitRef.current;
    if (visit && node) visit.content = new WeakRef(node.closest<HTMLElement>('[data-gimpshop-focus-layer="true"]') ?? node);
  };
  const readDocument = () => {
    const state = useEditorStore.getState();
    return current(visitRef.current?.owner ?? null, state) ? state.document : null;
  };
  return { presentation, launcherRef, open, close, makeSelection, addMask, bindContent, readDocument };
}
