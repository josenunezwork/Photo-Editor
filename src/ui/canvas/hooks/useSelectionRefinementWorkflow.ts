import { useCallback, useLayoutEffect, useRef, useState, type RefObject } from 'react';

import type { Document } from '@/model/Document';
import type { Selection, SelectionBounds } from '@/model/Selection';
import type { Compositor } from '@/engine/Compositor';
import { askedValuesFor, clearAskedValues } from '@/lib/command/askedValues';
import { REFINEMENT_RADIUS, REFINEMENT_START_RADII } from '@/lib/selection/refinementStartRadii';
import type { HairStroke } from '@/lib/selection/hairBand';
import type { RefinementKind, RefinementViewMode } from '@/lib/selection/refinementMask';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useCreativeStudioLayoutStore } from '@/lib/automation/studio/creativeStudioLayout';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { HistoryState } from '@/state/history';
import { SELECTION_REFINEMENT_COPY as COPY, refinementApplyOutcomeText } from '@/ui/canvas/selectionRefinementCopy';
import { addCanvasKeyListener } from '@/ui/canvas/canvasKeyListener';

type State = ReturnType<typeof useEditorStore.getState>;
interface Claim {
  document: WeakRef<Document>;
  selection: WeakRef<Selection>;
  history: WeakRef<HistoryState>;
  bridge: WeakRef<NonNullable<State['resourceBridge']>> | null;
  epoch: number;
  revision: number;
  zen: boolean;
  undoCount: number;
  redoCount: number;
  tabId: string | null;
  askOpen: boolean;
  askSurface: string;
  askPanels: boolean;
}
/** What was last applied with each adjustment: opening it again and pressing Enter repeats it. */
const appliedRadii: Partial<Record<RefinementKind, number>> = {};
let nextVisitId = 0;

export interface SelectionRefinementView {
  id: number;
  token: object;
  decision: object;
  kind: RefinementKind;
  radii: Record<RefinementKind, number>;
  source: Selection | null;
  preview: Selection | null;
  previewBusy: boolean;
  applied: boolean;
  mode: RefinementViewMode;
  name: string;
  width: number | null;
  height: number | null;
  bounds: SelectionBounds | null;
  area?: SelectionBounds | null;
  /** The hair brush is in hand, with the strokes made so far. */
  hair?: readonly HairStroke[] | null;
  feather: number;
  hasSelection: boolean;
  ready: boolean;
  message: string | null;
}
interface Visit {
  view: SelectionRefinementView;
  claim: Claim | null;
  originTabId: string | null;
  originEpoch: number;
  stop: () => void;
  stopContext: () => void;
  drain: () => void;
  stopOpening: () => void;
  focusPending: boolean;
  focusTarget: WeakRef<HTMLElement> | null;
  opener: WeakRef<HTMLElement> | null;
  canvas: WeakRef<HTMLElement>;
  openingHidden: WeakRef<Element>[];
  dispatch: ((state: State, previous?: State) => boolean) | null;
  departed: boolean;
}

function eligible(state: State): boolean {
  const tabs = useDocumentTabsStore.getState();
  return !!state.document?.selection && !state.hubOpen && !state.automationDocumentIsolationActive
    && !state.automationIsolationQuarantine && !state.studioPublicationTransitionQuarantine
    && !state.effectDraft && !state.opacityDraft && !tabs.busy && !tabs.transitioning
    && !tabs.automationLease && !tabs.automationIsolation && !useCreativeStudioLayoutStore.getState().open;
}
function capture(state: State): Claim | null {
  const ask = useAgentWorkspaceStore.getState();
  return eligible(state) && state.document?.selection ? {
    document: new WeakRef(state.document), selection: new WeakRef(state.document.selection),
    history: new WeakRef(state.history), bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
    epoch: state.documentReplacementEpoch, revision: state.document.revision, zen: state.zenMode,
    undoCount: state.history.undoStack.length, redoCount: state.history.redoStack.length,
    tabId: useDocumentTabsStore.getState().activeTabId, askOpen: ask.open, askSurface: ask.surface, askPanels: ask.editorPanelsVisible,
  } : null;
}
function environment(claim: Claim, state: State): boolean {
  const ask = useAgentWorkspaceStore.getState();
  return eligible(state) && state.documentReplacementEpoch === claim.epoch && state.zenMode === claim.zen
    && useDocumentTabsStore.getState().activeTabId === claim.tabId
    && ask.open === claim.askOpen && ask.surface === claim.askSurface && ask.editorPanelsVisible === claim.askPanels
    && (claim.bridge ? !!claim.bridge.deref() && state.resourceBridge === claim.bridge.deref() : state.resourceBridge === null);
}
function exact(claim: Claim, state: State): boolean {
  return environment(claim, state) && !!claim.document.deref() && state.document === claim.document.deref()
    && state.document?.revision === claim.revision && state.document.selection === claim.selection.deref()
    && state.history === claim.history.deref() && state.history.undoStack.length === claim.undoCount
    && state.history.redoStack.length === claim.redoCount;
}
/** The reviewed selection is still the one on this photo, whatever else about the photo or the shell moved. */
function holdsSelection(claim: Claim, state: State): boolean {
  const selection = claim.selection.deref();
  return !!selection && state.document?.selection === selection && state.documentReplacementEpoch === claim.epoch
    && useDocumentTabsStore.getState().activeTabId === claim.tabId;
}
/** Other layers, or other pixels: a stroke, or its Undo, changes nothing on the document but the revision. */
function photoMoved(before: Document | undefined, after: Document | null): boolean {
  if (!before || !after || before.layers !== after.layers) return true;
  return before.revision !== after.revision
    && (Object.keys(after) as Array<keyof Document>).every((key) => key === 'revision' || before[key] === after[key]);
}
function facts(state: State) {
  return { source: state.document?.selection ?? null, name: state.document?.name ?? '', width: state.document?.width ?? null,
    height: state.document?.height ?? null, bounds: state.document?.selection?.bounds ? { ...state.document.selection.bounds } : null,
    feather: state.document?.selection?.feather ?? 0, hasSelection: !!state.document?.selection };
}
function visible(canvas: HTMLElement, allowAriaHidden = false): boolean {
  return canvas.isConnected && !canvas.closest(allowAriaHidden ? '[inert], [hidden]' : '[inert], [hidden], [aria-hidden="true"]')
    && canvas.getClientRects().length > 0;
}
function committedPresentation(canvas: HTMLElement): boolean {
  return !canvas.closest('[data-transient-document-preview-active="true"], [data-history-scrub-active="true"]');
}
function presentationCurrent(visit: Visit, records: MutationRecord[]): boolean {
  const canvas = visit.canvas.deref();
  if (!canvas || !visible(canvas, true) || !committedPresentation(canvas)) return false;
  for (const record of records) {
    if (!(record.target instanceof Element) || !(record.target === canvas || record.target.contains(canvas))) continue;
    const target = record.target;
    const openingIndex = visit.openingHidden.findIndex((entry) => entry.deref() === target);
    // The launching menu releases its own aria-hidden ancestors once; reopening is a departure.
    if (record.attributeName === 'aria-hidden' && record.oldValue === 'true' && openingIndex !== -1) {
      visit.openingHidden.splice(openingIndex, 1);
      continue;
    }
    return false;
  }
  for (let node: Element | null = canvas; node; node = node.parentElement) {
    if (node.getAttribute('aria-hidden') === 'true' && !visit.openingHidden.some((entry) => entry.deref() === node)) return false;
  }
  return true;
}
function focusOpening(visit: Visit): void {
  const heading = visit.focusTarget?.deref();
  if (!visit.focusPending || !heading || !globalThis.document.hasFocus() || !visible(heading)) return;
  visit.focusPending = false;
  heading.focus({ preventScroll: true });
  visit.stopOpening();
}
function selectionSuccessor(source: Document, result: Document): boolean {
  const keys = Object.keys(source) as Array<keyof Document>;
  return result !== source && result.revision === source.revision + 1 && !!result.selection
    && result.selection !== source.selection && result.selection.width === source.width && result.selection.height === source.height
    && Object.keys(result).length === keys.length
    && keys.every((key) => key === 'selection' || key === 'revision' || result[key] === source[key]);
}

/** Owns one manual selection decision; native commands retain all masks and Undo resources. */
export function useSelectionRefinementWorkflow(compositor?: RefObject<Compositor | null>) {
  const [view, setView] = useState<SelectionRefinementView | null>(null);
  const visitRef = useRef<Visit | null>(null);
  const mountedRef = useRef(false);
  const publish = useCallback((visit: Visit, next: SelectionRefinementView) => {
    if (!mountedRef.current || visitRef.current !== visit) return;
    visit.view = next;
    setView(next);
  }, []);
  const retire = useCallback((visit: Visit, message: string = COPY.retired) => {
    visit.departed = true;
    visit.claim = null;
    visit.focusPending = false;
    visit.stopOpening();
    visit.stop();
    publish(visit, { ...visit.view, ready: false, preview: null, previewBusy: false, applied: false, message });
  }, [publish]);
  /**
   * Something moved around the review. A changed selection ends it; anything else (a saved selection, a
   * rename, a stroke, Ask opening) is followed. While the editor is busy the next change looks again.
   */
  const close = useCallback((token: object, restore = true) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token) return;
    visitRef.current = null;
    visit.departed = true;
    visit.stopOpening();
    visit.stop();
    visit.stopContext();
    const canvas = visit.canvas.deref();
    const canFocus = restore && canvas && visible(canvas) && !!globalThis.document.activeElement?.closest('[data-selection-refinement]');
    setView(null);
    if (canFocus && canvas) {
      const opener = visit.opener?.deref();
      (opener?.isConnected && visible(opener) ? opener : canvas).focus({ preventScroll: true });
    }
  }, []);
  const settle = useCallback((visit: Visit) => {
    if (visitRef.current !== visit) return;
    const claim = visit.claim, state = useEditorStore.getState();
    if (
      state.hubOpen
      || state.documentReplacementEpoch !== visit.originEpoch
      || useDocumentTabsStore.getState().activeTabId !== visit.originTabId
    ) {
      close(visit.view.token, false);
      return;
    }
    if (!claim) return;
    if (!holdsSelection(claim, state)) { retire(visit); return; }
    if (exact(claim, state)) return;
    const next = capture(state);
    if (!next) return;
    const { view } = visit;
    const moved = photoMoved(claim.document.deref(), state.document);
    visit.claim = next;
    if (!view.applied && (view.previewBusy || !view.preview || (moved && view.kind === 'edge'))) {
      publish(visit, { ...view, decision: {}, preview: null, previewBusy: true, message: null });
    }
  }, [close, publish, retire]);
  useLayoutEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      const visit = visitRef.current;
      visitRef.current = null;
      if (visit) { visit.departed = true; visit.stopOpening(); visit.stop(); visit.stopContext(); }
    };
  }, []);

  const watch = useCallback((visit: Visit) => {
    if (!visit.claim) return;
    const stopStore = useEditorStore.subscribe((notified, previous) => {
      if (visitRef.current !== visit || !visit.claim) return;
      const live = useEditorStore.getState();
      if (visit.dispatch) {
        if (![previous, notified, live].every((sample) => visit.dispatch?.(sample, previous))) visit.departed = true;
      } else settle(visit);
    });
    const stopTabs = useDocumentTabsStore.subscribe(() => settle(visit));
    const stopAsk = useAgentWorkspaceStore.subscribe(() => settle(visit));
    const stopStudio = useCreativeStudioLayoutStore.subscribe(() => settle(visit));
    const observer = new MutationObserver((records) => {
      if (presentationCurrent(visit, records)) focusOpening(visit);
      else settle(visit);
    });
    if (visit.canvas.deref()) observer.observe(globalThis.document.body, { subtree: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['inert', 'hidden', 'aria-hidden', 'data-transient-document-preview-active', 'data-history-scrub-active'] });
    visit.drain = () => {
      observer.takeRecords();
      settle(visit);
    };
    visit.stop = () => {
      stopStore(); stopTabs(); stopAsk(); stopStudio(); observer.disconnect();
      visit.stop = () => undefined; visit.drain = () => undefined;
    };
  }, [settle]);

  const refineEdge = useCallback(async (source: Selection, radius: number, seed: Uint8Array, signal: AbortSignal, hard?: Uint8Array) => {
    const document = useEditorStore.getState().document;
    if (signal.aborted || !document || document.selection !== source || !compositor?.current) return null;
    // A soft seed supplies an unknown band; four grid cells per radius avoid a stair-stepped matte.
    // `hard` (the selection itself) is kept wherever the photo is flat; see SubjectCutoutGpuGrid.
    const spacing = Math.max(2, radius / 4);
    const grid = {
      width: Math.max(1, Math.ceil(source.width / spacing)),
      height: Math.max(1, Math.ceil(source.height / spacing)),
      ...(hard ? { hardCoverage: hard } : {}),
    };
    return compositor.current.refineSubjectCutoutGpu(document, seed, grid, signal);
  }, [compositor]);
  const run = useCallback(async (kind: RefinementKind, radius: number) => {
    const before = useEditorStore.getState().document;
    const { runSelectionRefinement } = await import('@/ui/canvas/selection-refinement-lazy/runSelectionRefinement');
    return runSelectionRefinement({ kind, radius, before, isFree: () => eligible(useEditorStore.getState()), refineEdge });
  }, [refineEdge]);

  const open = useCallback((kind: RefinementKind, radius?: number) => {
    if (!mountedRef.current) return;
    if (radius !== undefined) return run(kind, radius);
    const canvas = globalThis.document.getElementById('canvas-workspace');
    if (!canvas || !visible(canvas, true)) return;
    const previous = visitRef.current;
    if (previous) { previous.departed = true; previous.stopOpening(); previous.stop(); previous.stopContext(); }
    const state = useEditorStore.getState(), claim = committedPresentation(canvas) ? capture(state) : null;
    const trigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]') ?? globalThis.document.activeElement;
    const asked = state.document ? askedValuesFor('selection', state.document.id) : null;
    if (asked) clearAskedValues();
    const visit: Visit = {
      view: { id: ++nextVisitId, token: {}, decision: {}, kind, radii: { ...REFINEMENT_START_RADII, ...appliedRadii, ...(asked?.kind === kind ? { [kind]: asked.radius } : {}) }, preview: null, previewBusy: true, applied: false, mode: 'overlay',
        ...facts(state), ready: !!claim, message: claim ? null : COPY.refused },
      claim, originTabId: useDocumentTabsStore.getState().activeTabId, originEpoch: state.documentReplacementEpoch,
      canvas: new WeakRef(canvas), opener: trigger instanceof HTMLElement && trigger !== globalThis.document.body
        && trigger !== globalThis.document.documentElement ? new WeakRef(trigger) : null,
      openingHidden: [],
      stop: () => undefined, stopContext: () => undefined, drain: () => undefined, stopOpening: () => undefined,
      focusPending: true, focusTarget: null, dispatch: null, departed: false,
    };
    const checkContext = () => {
      if (visitRef.current !== visit) return;
      const live = useEditorStore.getState();
      if (live.hubOpen || live.documentReplacementEpoch !== visit.originEpoch
        || useDocumentTabsStore.getState().activeTabId !== visit.originTabId) {
        close(visit.view.token, false);
      }
    };
    const stopContextTabs = useDocumentTabsStore.subscribe(checkContext);
    const stopContextStore = useEditorStore.subscribe(checkContext);
    visit.stopContext = () => { stopContextTabs(); stopContextStore(); visit.stopContext = () => undefined; };
    for (let node: Element | null = canvas; node; node = node.parentElement) {
      if (node.getAttribute('aria-hidden') === 'true') visit.openingHidden.push(new WeakRef(node));
    }
    visitRef.current = visit;
    const abandonFocus = () => { visit.focusPending = false; visit.stopOpening(); };
    const observeFocus = (event: FocusEvent) => {
      const target = event.target;
      if (!(target instanceof Element) || target === globalThis.document.body || target === globalThis.document.documentElement
        || target === visit.opener?.deref() || target.closest('[role="menu"], [data-radix-focus-guard], [data-selection-refinement]')) return;
      abandonFocus();
    };
    globalThis.document.addEventListener('pointerdown', abandonFocus, true);
    const removeKey = addCanvasKeyListener(globalThis.document, 'keydown', abandonFocus, {
      capture: true, runsBehindHub: 'drops a pending focus move; changes nothing',
    });
    globalThis.document.addEventListener('focusin', observeFocus, true);
    window.addEventListener('blur', abandonFocus);
    visit.stopOpening = () => {
      globalThis.document.removeEventListener('pointerdown', abandonFocus, true);
      removeKey();
      globalThis.document.removeEventListener('focusin', observeFocus, true);
      window.removeEventListener('blur', abandonFocus);
      visit.focusTarget = null;
      visit.stopOpening = () => undefined;
    };
    watch(visit);
    publish(visit, visit.view);
  }, [close, publish, run, watch]);
  const focus = useCallback((token: object, node: HTMLElement | null) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || !node) return;
    visit.focusTarget = new WeakRef(node);
    const stopOpening = visit.stopOpening;
    const frame = window.requestAnimationFrame(() => {
      visit.drain();
      if (visitRef.current === visit) focusOpening(visit);
    });
    visit.stopOpening = () => { window.cancelAnimationFrame(frame); stopOpening(); };
  }, []);
  const change = useCallback((token: object, kind: RefinementKind, radius?: number) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || visit.dispatch) return;
    // A new adjustment starts clean: the last result's line leaves, so the same words are news again when it repeats.
    publish(visit, { ...visit.view, kind, decision: {}, preview: null, previewBusy: true, applied: false,
      message: visit.view.ready ? null : visit.view.message, ...(radius === undefined ? {} : {
      radii: { ...visit.view.radii, [kind]: Math.min(REFINEMENT_RADIUS.max, Math.max(REFINEMENT_RADIUS.min, Math.round(Number.isFinite(radius) ? radius : 0))) },
    }) });
  }, [publish]);
  const setArea = useCallback((token: object, area: SelectionBounds | null) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || !visit.view.ready || visit.view.kind !== 'edge' || visit.dispatch) return;
    publish(visit, { ...visit.view, area, hair: null, decision: {}, preview: null, previewBusy: true, applied: false, message: null });
  }, [publish]);
  const setHair = useCallback((token: object, hair: readonly HairStroke[] | null) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || !visit.view.ready || visit.view.kind !== 'edge' || visit.dispatch) return;
    // The preview of the strokes before stays up; the first one starts from the selection as it is.
    const preview = hair && visit.view.hair ? visit.view.preview : null;
    publish(visit, { ...visit.view, area: null, hair, decision: {}, preview, previewBusy: true, applied: false, message: null });
  }, [publish]);
  const review = useCallback((token: object) => {
    const visit = visitRef.current, state = useEditorStore.getState();
    if (!visit || visit.view.token !== token || visit.dispatch) return;
    visit.stop();
    const canvas = visit.canvas.deref();
    visit.claim = canvas && visible(canvas) && committedPresentation(canvas) ? capture(state) : null;
    visit.departed = false;
    watch(visit);
    publish(visit, { ...visit.view, area: null, hair: null, decision: {}, preview: null, previewBusy: true, applied: false, ...facts(state), ready: !!visit.claim, message: visit.claim ? null : COPY.refused });
  }, [publish, watch]);

  const apply = useCallback((token: object, decision: object) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || visit.view.decision !== decision || !visit.view.ready || visit.dispatch) return;
    if (visit.view.applied || visit.view.previewBusy || !visit.view.preview) return;
    const preview = visit.view.preview;
    const kind = visit.view.kind, radius = visit.view.radii[kind];
    visit.drain();
    const claim = visit.claim, before = useEditorStore.getState(), source = before.document;
    if (!claim || !source) {
      retire(visit, refinementApplyOutcomeText(kind, radius, 'retired'));
      return;
    }
    if (!exact(claim, before)) { publish(visit, { ...visit.view, message: COPY.busy }); return; }
    if (visit.view.decision !== decision) return;
    const label = `${COPY.operations[kind]} selection`;
    const historyMatches = (history: HistoryState): boolean => {
      const command = history.undoStack.at(-1), prefixLength = history.undoStack.length - 1;
      return !!command && command.label === label && !before.history.undoStack.includes(command)
        && !before.history.redoStack.includes(command) && history.redoStack.length === 0
        && prefixLength <= before.history.undoStack.length
        && history.undoStack.every((entry, index) => index === prefixLength
          || entry === before.history.undoStack[before.history.undoStack.length - prefixLength + index]);
    };
    let resultDocument: Document | null = null, resultHistory: HistoryState | null = null;
    visit.departed = false;
    visit.dispatch = (sample, previous) => {
      if (!environment(claim, sample)) return false;
      if (previous && ((previous.document !== source && sample.document === source)
        || (previous.history !== before.history && sample.history === before.history))) return false;
      if (sample.document === source) return exact(claim, sample);
      if (!sample.document || !selectionSuccessor(source, sample.document)
        || (resultDocument && resultDocument !== sample.document)) return false;
      resultDocument = sample.document;
      if (sample.history === before.history) return true;
      if (!historyMatches(sample.history) || (resultHistory && resultHistory !== sample.history)) return false;
      resultHistory = sample.history;
      return true;
    };
    publish(visit, { ...visit.view, ready: false, message: COPY.applying });
    let dispatched = false, threw = false;
    try {
      if (!visit.departed && visitRef.current === visit && exact(claim, useEditorStore.getState())) {
        dispatched = true;
        before.setSelectionDirect(preview, label);
      }
    } catch { threw = true; }
    const after = useEditorStore.getState();
    const corresponds = !visit.departed && visit.dispatch(after);
    visit.dispatch = null;
    visit.stop();
    if (visitRef.current !== visit) return;
    const command = after.history.undoStack.at(-1);
    const confirmed = dispatched && corresponds && !!after.document && selectionSuccessor(source, after.document)
      && historyMatches(after.history) && !!command && commandPublishedForDocument(after.document) === command;
    const committed = confirmed ? facts(after) : null;
    visit.claim = confirmed ? capture(after) : null;
    watch(visit);
    if (confirmed) appliedRadii[kind] = radius;
    // Keep displaying the committed mask until the person stages another adjustment.
    publish(visit, { ...visit.view, ...committed, decision: {}, preview: committed?.source ?? null,
      previewBusy: !confirmed, applied: confirmed, ready: !!visit.claim,
      message: refinementApplyOutcomeText(kind, radius, confirmed ? (threw ? 'publishedWithError' : 'published')
        : !dispatched ? 'retired' : exact(claim, after) ? 'unchanged' : 'uncertain') });
  }, [publish, retire, watch]);

  const save = useCallback((token: object, decision: object) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || visit.view.decision !== decision || !visit.view.ready || visit.dispatch) return;
    visit.drain();
    const claim = visit.claim, state = useEditorStore.getState();
    if (!claim || !state.document?.selection?.bounds) { retire(visit); return; }
    if (!exact(claim, state)) { publish(visit, { ...visit.view, message: COPY.busy }); return; }
    publish(visit, { ...visit.view, ready: false });
    visit.stopOpening();
    if (visit.departed || !exact(claim, useEditorStore.getState())) { retire(visit); return; }
    try {
      state.openSavedSelectionDialog('save');
    } catch { /* The native request can publish before a notification throws; inspect that exact handoff. */ }
    const after = useEditorStore.getState();
    if (visit.departed || visitRef.current !== visit || !exact(claim, after)
      || after.savedSelectionDialogRequest === state.savedSelectionDialogRequest
      || after.savedSelectionDialogRequest?.document.deref() !== state.document
      || after.savedSelectionDialog !== 'save') { retire(visit, COPY.saveFailed); return; }
    close(token, false);
  }, [close, publish, retire]);
  const preview = useCallback((token: object, decision: object, mask: Selection | null, draft = false) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || visit.view.decision !== decision || !visit.view.ready) return;
    if (visit.view.applied && mask) return;
    visit.drain();
    if (!visit.claim) { retire(visit); return; }
    // Busy: settling afterwards asks for this preview again.
    if (visit.view.decision !== decision || !exact(visit.claim, useEditorStore.getState())) return;
    publish(visit, { ...visit.view, preview: mask, previewBusy: draft, message: mask ? visit.view.message : COPY.previewFailed });
  }, [publish, retire]);
  const mode = useCallback((token: object, mode: RefinementViewMode) => {
    const visit = visitRef.current;
    if (visit?.view.token === token) publish(visit, { ...visit.view, mode });
  }, [publish]);
  const applyCompact = useCallback(async (token: object, decision: object) => {
    const visit = visitRef.current;
    if (!visit || visit.view.token !== token || visit.view.decision !== decision || !visit.view.ready || !visit.view.source) return;
    const { source, kind, radii } = visit.view;
    if (kind === 'edge') return;
    // The compact dialog has no live preview, so its Apply also stages the adjustment.
    if (visit.view.applied) change(token, kind);
    const stagedDecision = visit.view.decision;
    try {
      const { refinementMask } = await import('@/lib/selection/refinementMask');
      const mask = refinementMask(source, kind, radii[kind]);
      preview(token, stagedDecision, mask);
      apply(token, stagedDecision);
    } catch { preview(token, stagedDecision, null); }
  }, [apply, change, preview]);
  return { view, open, close, focus, change, setArea, setHair, review, apply, applyCompact, save, preview, mode, refineEdge };
}

export type SelectionRefinementWorkflow = ReturnType<typeof useSelectionRefinementWorkflow>;
