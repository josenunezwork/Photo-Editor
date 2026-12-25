import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import type { Document } from '@/model/Document';
import type { LayerAlignKind, LayerAlignTarget } from '@/lib/layer/layerAlign';
import type { ActiveEditTarget, EditorState, LayerResourceBridge } from '@/state/editorStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import type { Command, HistoryState } from '@/state/history';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, RADIX_FOCUS_GUARD_SELECTOR } from '@/lib/shell/focusLayer';
import type { LayerAlignmentReview } from '@/ui/panels/layer-alignment-lazy/layerAlignmentReviewModel';
import { LAYER_ALIGNMENT_WORKFLOW_COPY as COPY } from './layerAlignmentWorkflowCopy';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type { ShowNotification } from '@/lib/platform/notifications';

type Context = ReturnType<typeof useEditorStore.getState>;
type Module = typeof import('@/ui/panels/layer-alignment-lazy/LayerAlignmentWorkspace');
export type LayerAlignmentPhase = 'loading' | 'ready' | 'unchanged' | 'refused' | 'retired' | 'uncertain';
interface Owner {
  readonly document: WeakRef<Document>;
  readonly history: WeakRef<HistoryState>;
  readonly bridge: WeakRef<LayerResourceBridge> | null;
  readonly epoch: number;
  readonly revision: number;
  readonly maxDepth: number;
  readonly maxMemoryBytes: number;
  readonly activeId: string;
  readonly editTarget: ActiveEditTarget | null;
  readonly selection: WeakRef<string[]>;
  readonly selectedIds: readonly string[];
  readonly undo: readonly WeakRef<Command>[];
  readonly redo: readonly WeakRef<Command>[];
  readonly selectedEffectId: string | null;
  readonly activeTool: Context['activeTool'];
  readonly experience: Context['experienceMode'];
  readonly essential: Context['activeEssentialPanel'];
  readonly panelCollapsed: boolean;
  readonly methods: readonly WeakRef<object>[];
}
interface Visit {
  readonly token: object;
  readonly opener: WeakRef<HTMLButtonElement>;
  owner: Owner | null;
  module: Module | null;
  review: LayerAlignmentReview | null;
  phase: LayerAlignmentPhase;
  departed: boolean;
  consumed: boolean;
  presented: boolean;
  content: WeakRef<HTMLElement> | null;
  dispatch: ((next: Context, previous: Context, live: Context) => boolean) | null;
  drain: () => void;
  dispose: () => void;
}
interface Presentation {
  readonly token: object;
  readonly phase: LayerAlignmentPhase;
  readonly message: string;
  readonly documentName: string;
  readonly review: LayerAlignmentReview | null;
  readonly workspace: Module['LayerAlignmentWorkspace'] | null;
  readonly loadFailed: boolean;
}

const PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active', 'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];
const METHODS = ['alignLayerSelection', 'assertDocumentTransitionIdle', 'assertDocumentMutationAuthority'] as const;

function sameTarget(before: ActiveEditTarget | null, after: ActiveEditTarget | null): boolean {
  return before?.kind === after?.kind && before?.layerId === after?.layerId;
}
function sameIds(before: readonly string[] | undefined, after: readonly string[]): boolean {
  return before !== undefined && before.length === after.length && before.every((id, index) => id === after[index]);
}
function environment(state: Context): boolean {
  return !state.hubOpen && !state.zenMode && state.showPanels && !state.quickMaskActive
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget
    && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine;
}
function capture(state: Context): Owner | null {
  if (!state.document || !state.activeLayerId || state.document.activeLayerId !== state.activeLayerId || !environment(state)
    || METHODS.some((name) => typeof state[name] !== 'function')) return null;
  return {
    document: new WeakRef(state.document), history: new WeakRef(state.history),
    bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
    epoch: state.documentReplacementEpoch, revision: state.document.revision,
    maxDepth: state.history.maxDepth, maxMemoryBytes: state.history.maxMemoryBytes, activeId: state.activeLayerId,
    editTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null,
    selection: new WeakRef(state.selectedLayerIds), selectedIds: [...state.selectedLayerIds],
    undo: state.history.undoStack.map((command) => new WeakRef(command)), redo: state.history.redoStack.map((command) => new WeakRef(command)),
    selectedEffectId: state.selectedEffectId, activeTool: state.activeTool, experience: state.experienceMode,
    essential: state.activeEssentialPanel, panelCollapsed: state.collapsedPanels.layers,
    methods: METHODS.map((name) => new WeakRef(state[name])),
  };
}
function contextMatches(owner: Owner, state: Context): boolean {
  return environment(state) && state.documentReplacementEpoch === owner.epoch
    && (owner.bridge ? state.resourceBridge === owner.bridge.deref() : state.resourceBridge === null) && state.activeTool === owner.activeTool
    && state.experienceMode === owner.experience && state.activeEssentialPanel === owner.essential
    && state.collapsedPanels.layers === owner.panelCollapsed && METHODS.every((name, index) => state[name] === owner.methods[index]?.deref());
}
function current(owner: Owner | null, state: Context): boolean {
  return owner !== null && contextMatches(owner, state) && state.document === owner.document.deref()
    && state.activeLayerId === owner.activeId && sameTarget(owner.editTarget, state.activeEditTarget)
    && state.selectedEffectId === owner.selectedEffectId && sameIds(owner.selectedIds, state.selectedLayerIds)
    && state.selectedLayerIds === owner.selection.deref()
    && state.document?.revision === owner.revision && state.history === owner.history.deref()
    && state.history.maxDepth === owner.maxDepth && state.history.maxMemoryBytes === owner.maxMemoryBytes
    && owner.undo.length === state.history.undoStack.length && owner.redo.length === state.history.redoStack.length
    && owner.undo.every((command, index) => command.deref() === state.history.undoStack[index])
    && owner.redo.every((command, index) => command.deref() === state.history.redoStack[index]);
}
function freshHistory(owner: Owner, history: HistoryState, label: string): boolean {
  const newest = history.undoStack.at(-1), prefix = history.undoStack.slice(0, -1);
  return history !== owner.history.deref() && newest !== undefined && newest.label === label
    && history.maxDepth === owner.maxDepth && history.maxMemoryBytes === owner.maxMemoryBytes
    && !owner.undo.some((command) => command.deref() === newest) && !owner.redo.some((command) => command.deref() === newest)
    && history.redoStack.length === 0 && prefix.length <= owner.undo.length
    && prefix.every((command, index) => command === owner.undo[owner.undo.length - prefix.length + index]?.deref());
}
function visible(element: HTMLElement): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden) return false;
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false;
  }
  return true;
}

/** One visit owns weak native witnesses; the optional body retains only detached alignment metadata. */
export function useLayerAlignmentWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string, notify: ShowNotification | undefined) {
  const [presentation, setPresentation] = useState<Presentation | null>(null);
  const visitRef = useRef<Visit | null>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const frameRef = useRef<{ id: number; dispose: () => void } | null>(null);

  const publish = (visit: Visit, message = '') => {
    if (visitRef.current !== visit) return;
    setPresentation((old) => old?.token === visit.token ? { ...old, phase: visit.phase, message, review: visit.review } : old);
  };
  const retire = (visit: Visit) => {
    if (visit.departed || visit.consumed || visitRef.current !== visit) return;
    visit.departed = true;
    visit.owner = null;
    visit.phase = visit.dispatch ? 'uncertain' : 'retired';
    visit.dispose();
    publish(visit, visit.dispatch ? COPY.uncertain : COPY.retired);
  };
  const finish = (visit: Visit, phase: LayerAlignmentPhase, message: string) => {
    visit.consumed = true;
    visit.owner = null;
    visit.phase = phase;
    visit.dispose();
    publish(visit, message);
  };
  const close = () => {
    const visit = visitRef.current;
    if (!visit) return;
    visit.drain();
    const panel = panelRef.current;
    const dom = panel?.ownerDocument;
    const content = visit.content?.deref();
    const active = dom?.activeElement;
    const returnOwned = Boolean(dom && (active === visit.opener.deref()
      || (!visit.departed && active === dom.body) || (active instanceof Node && content?.contains(active))));
    visit.departed = true; visit.owner = null; visit.dispose();
    visitRef.current = null; setPresentation(null);
    frameRef.current?.dispose();
    if (!returnOwned || !dom || !panel) return;
    const opener = visit.opener;
    let valid = true;
    const cancel = () => { valid = false; };
    const unsubscribe = useEditorStore.subscribe(cancel);
    dom.addEventListener('pointerdown', cancel, true);
    dom.addEventListener('keydown', cancel, true);
    dom.addEventListener('focusin', cancel, true);
    dom.addEventListener('visibilitychange', cancel);
    dom.defaultView?.addEventListener('blur', cancel);
    dom.defaultView?.addEventListener('pagehide', cancel);
    const dispose = () => {
      if (frameRef.current) dom.defaultView?.cancelAnimationFrame(frameRef.current.id);
      unsubscribe();
      dom.removeEventListener('pointerdown', cancel, true);
      dom.removeEventListener('keydown', cancel, true);
      dom.removeEventListener('focusin', cancel, true);
      dom.removeEventListener('visibilitychange', cancel);
      dom.defaultView?.removeEventListener('blur', cancel);
      dom.defaultView?.removeEventListener('pagehide', cancel);
      frameRef.current = null;
    };
    const id = dom.defaultView?.requestAnimationFrame(() => {
      dispose();
      const focused = dom.activeElement;
      if (!valid || visitRef.current || dom.visibilityState !== 'visible' || !dom.hasFocus() || !visible(panel)
        || (focused instanceof HTMLElement && focused !== dom.body && focused.isConnected
          && !focused.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]'))
        || dom.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)) return;
      const target = opener.deref();
      if (target && visible(target) && !target.disabled) target.focus({ preventScroll: true });
    });
    if (id === undefined) dispose();
    else frameRef.current = { id, dispose };
  };

  useLayoutEffect(() => {
    const currentVisit = visitRef.current;
    if (currentVisit) retire(currentVisit);
  // The filter identity retires the exact visit, including an away/back filter transition.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- Retirement reads the current visit; render callbacks are not lifecycle dependencies.
  }, [filterKey]);

  useLayoutEffect(() => () => {
    const visit = visitRef.current;
    if (visit) { visit.departed = true; visit.owner = null; visit.dispose(); }
    visitRef.current = null;
    frameRef.current?.dispose();
  }, []);

  // The work is seen in Layers: the box goes, and the notice carries Undo.
  const settle = (visit: Visit, before: EditorState, message: string) => {
    visit.consumed = true;
    showDocumentEditSuccess(notify, message, before);
    close();
  };

  const observe = (visit: Visit, panel: HTMLDivElement) => {
    const dom = panel.ownerDocument;
    const canvas = dom.getElementById('canvas-workspace');
    const ancestors: HTMLElement[] = [];
    for (let node: HTMLElement | null = panel; node && node !== dom.body; node = node.parentElement) ancestors.push(node);
    const ownSurface = (surface: Element) => Boolean(visit.content?.deref() && surface.contains(visit.content.deref()!))
      || surface.contains(panel);
    const livePresentation = () => (visit.presented || dom.visibilityState === 'visible' && dom.hasFocus()) && visible(panel)
      && !PREVIEW_ATTRIBUTES.some((name) => canvas?.getAttribute(name) === 'true')
      && ancestors.every((node) => !node.hasAttribute('inert') && node.getAttribute('data-narrow-panel-sheet') !== 'closed')
      && [...dom.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)].every(ownSurface);
    const process = (records: MutationRecord[]) => {
      if (visit.departed || visit.consumed) return;
      if (!livePresentation()) { retire(visit); return; }
      for (const record of records) {
        if (record.target === canvas && PREVIEW_ATTRIBUTES.includes(record.attributeName ?? '') && record.oldValue === 'true') { retire(visit); return; }
        if (ancestors.includes(record.target as HTMLElement) && record.type === 'attributes') {
          // Radix hides background accessibility trees for the owned modal; layout departures still retire the visit.
          if (record.attributeName === 'aria-hidden') continue;
          retire(visit); return;
        }
        if (record.target instanceof Element && record.attributeName === 'data-state'
          && record.target.getAttribute('data-gimpshop-focus-layer') === 'true' && !ownSurface(record.target)) { retire(visit); return; }
        for (const removed of record.removedNodes) {
          if (removed instanceof Element && (removed.contains(panel) || removed.contains(visit.content?.deref() ?? null))) { retire(visit); return; }
        }
        for (const added of record.addedNodes) {
          if (added instanceof Element && [added, ...added.querySelectorAll(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR)]
            .some((node) => node.matches(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) && !ownSurface(node))) { retire(visit); return; }
        }
      }
    };
    const observer = new MutationObserver(process);
    for (const node of ancestors) observer.observe(node, { attributes: true, attributeOldValue: true,
      attributeFilter: ['hidden', 'inert', 'style', 'class', 'data-state', 'data-narrow-panel-sheet', 'aria-hidden'] });
    if (canvas) observer.observe(canvas, { attributes: true, attributeOldValue: true, attributeFilter: PREVIEW_ATTRIBUTES });
    observer.observe(dom.body, { subtree: true, childList: true, attributes: true, attributeOldValue: true,
      attributeFilter: ['data-state', 'data-gimpshop-focus-layer'] });
    visit.drain = () => process(observer.takeRecords());
    const unsubscribe = useEditorStore.subscribe((next, previous) => {
      if (visit.departed || visit.consumed) return;
      const live = useEditorStore.getState();
      if (visit.dispatch ? !visit.dispatch(next, previous, live)
        : !current(visit.owner, previous) || !current(visit.owner, next) || !current(visit.owner, live)) retire(visit);
    });
    const gesture = (event: Event) => {
      visit.drain();
      if (event.target instanceof Node && (event.target === visit.opener.deref() || visit.content?.deref()?.contains(event.target))) return;
      retire(visit);
    };
    const focus = (event: FocusEvent) => {
      visit.drain();
      const target = event.target;
      if (target instanceof Element && (target === dom.body || target === dom.documentElement
        || target === visit.opener.deref() || target.matches(RADIX_FOCUS_GUARD_SELECTOR) || visit.content?.deref()?.contains(target))) return;
      retire(visit);
    };
    // Once shown, another window leaves it as it is; the observers above still close it when the photo moves on.
    const visibility = () => { if (!visit.presented && dom.visibilityState !== 'visible') retire(visit); };
    const leave = () => { if (!visit.presented) retire(visit); };
    const gone = () => retire(visit);
    dom.addEventListener('pointerdown', gesture, true);
    dom.addEventListener('keydown', gesture, true);
    dom.addEventListener('focusin', focus, true);
    dom.addEventListener('visibilitychange', visibility);
    dom.defaultView?.addEventListener('blur', leave);
    dom.defaultView?.addEventListener('pagehide', gone);
    visit.dispose = () => {
      unsubscribe(); observer.disconnect();
      dom.removeEventListener('pointerdown', gesture, true);
      dom.removeEventListener('keydown', gesture, true);
      dom.removeEventListener('focusin', focus, true);
      dom.removeEventListener('visibilitychange', visibility);
      dom.defaultView?.removeEventListener('blur', leave);
      dom.defaultView?.removeEventListener('pagehide', gone);
      visit.dispose = () => undefined; visit.drain = () => undefined;
    };
    if (!livePresentation()) retire(visit);
  };

  const open = () => {
    if (visitRef.current) return;
    frameRef.current?.dispose();
    const panel = panelRef.current, opener = launcherRef.current, state = useEditorStore.getState();
    const owner = capture(state);
    if (!panel || !opener || !owner || !visible(panel)) return;
    try { state.assertDocumentTransitionIdle(); state.assertDocumentMutationAuthority(); } catch { return; }
    if (!current(owner, useEditorStore.getState())) return;
    const visit: Visit = {
      token: {}, owner, opener: new WeakRef(opener), module: null, review: null, phase: 'loading',
      departed: false, consumed: false, presented: false, content: null, dispatch: null,
      drain: () => undefined, dispose: () => undefined,
    };
    visitRef.current = visit;
    opener.focus({ preventScroll: true });
    setPresentation({ token: visit.token, phase: 'loading', message: '', documentName: state.document!.name,
      review: null, workspace: null, loadFailed: false });
    observe(visit, panel);
    if (visit.departed) return;
    if (!current(visit.owner, useEditorStore.getState())) { retire(visit); return; }
    void import('@/ui/panels/layer-alignment-lazy/LayerAlignmentWorkspace').then((module) => {
      visit.drain();
      const live = useEditorStore.getState();
      if (visitRef.current !== visit || visit.departed) return;
      if (!current(visit.owner, live) || !live.document) { retire(visit); return; }
      visit.module = module;
      visit.review = module.buildLayerAlignmentReview(live.document, live.selectedLayerIds);
      visit.phase = 'ready';
      setPresentation((old) => old?.token === visit.token ? { ...old, phase: 'ready', review: visit.review,
        workspace: module.LayerAlignmentWorkspace } : old);
    }, () => {
      if (visitRef.current !== visit || visit.departed) return;
      visit.owner = null; visit.consumed = true; visit.dispose(); visit.phase = 'refused';
      setPresentation((old) => old?.token === visit.token ? { ...old, phase: 'refused', loadFailed: true } : old);
    });
  };
  const bindContent = (node: HTMLElement | null) => {
    const visit = visitRef.current;
    if (visit && node) visit.content = new WeakRef(node);
  };
  const onPresent = () => {
    const visit = visitRef.current;
    if (!visit || visit.departed || visit.consumed || !visit.content?.deref()) return false;
    visit.drain();
    const dom = panelRef.current?.ownerDocument, focused = dom?.activeElement;
    if (visit.departed || !current(visit.owner, useEditorStore.getState())
      || !(focused === visit.opener.deref() || focused === dom?.body || (focused instanceof Node && visit.content.deref()?.contains(focused)))) {
      retire(visit); return false;
    }
    visit.presented = true;
    return true;
  };
  const admitted = () => {
    const visit = visitRef.current;
    if (!visit || visit.departed || visit.consumed || visit.dispatch || !visit.presented || visit.phase !== 'ready' || !visit.module) return null;
    visit.drain();
    if (visit.departed || !current(visit.owner, useEditorStore.getState())) { retire(visit); return null; }
    return visit;
  };
  const apply = (kind: LayerAlignKind, target: LayerAlignTarget) => {
    const visit = admitted(), before = useEditorStore.getState();
    const owner = visit?.owner, review = visit?.review, module = visit?.module, document = before.document;
    if (!visit || !owner || !review || review.reason || !module || !document) return;
    const proposal = module.layerAlignmentReviewProposal(review, kind, target);
    if (proposal.reason) return;
    const { changedCount } = proposal;
    if (changedCount === 0) { finish(visit, 'unchanged', COPY.noChange); return; }
    try { before.assertDocumentTransitionIdle(); before.assertDocumentMutationAuthority(); }
    catch { finish(visit, 'refused', COPY.refused); return; }
    visit.drain();
    if (visit.departed || !current(owner, useEditorStore.getState())) { retire(visit); return; }
    const trace: { step: number; last: Context; published: Document | null } = { step: 0, last: before, published: null };
    const successorContext = (next: Context) => contextMatches(owner, next)
      && next.activeLayerId === owner.activeId && sameTarget(owner.editTarget, next.activeEditTarget)
      && sameIds(owner.selectedIds, next.selectedLayerIds) && next.selectedEffectId === owner.selectedEffectId;
    // Consume admission before dispatch; both native publications and their witness must settle the result.
    visit.phase = 'uncertain';
    visit.dispatch = (next, previous, live) => {
      if (previous !== trace.last || live !== next || !contextMatches(owner, next)) return false;
      if (trace.step === 0 && next.document !== document) {
        if (!next.document || next.history !== before.history || !successorContext(next)
          || !module.layerAlignmentSuccessorMatches(document, next.document, review.memberIds, kind, target)) return false;
        trace.published = next.document; trace.step = 1;
      } else if (trace.step === 1 && next.document === trace.published && freshHistory(owner, next.history, module.LAYER_ALIGNMENT_COMMAND_LABEL)) {
        if (!successorContext(next) || next.selectedLayerIds !== trace.last.selectedLayerIds) return false;
        trace.step = 2;
      } else if (next.document !== trace.last.document || next.history !== trace.last.history
        || (trace.step === 0 ? !current(owner, next) : !successorContext(next) || next.selectedLayerIds !== trace.last.selectedLayerIds)) return false;
      trace.last = next;
      return true;
    };
    try { before.alignLayerSelection({ expectedDocument: document, memberIds: review.memberIds, kind, target }); }
    catch { /* Exact publication evidence settles notification failures without retry. */ }
    visit.drain();
    const after = useEditorStore.getState(), newest = after.history.undoStack.at(-1);
    const proven = !visit.departed && trace.step === 2 && trace.last === after && trace.published === after.document
      && newest !== undefined && commandPublishedForDocument(after.document) === newest
      && successorContext(after) && freshHistory(owner, after.history, module.LAYER_ALIGNMENT_COMMAND_LABEL);
    const unchanged = !visit.departed && current(owner, after);
    visit.dispatch = null;
    if (proven) settle(visit, before, COPY.applied(changedCount));
    else if (!visit.departed) finish(visit, unchanged ? 'refused' : 'uncertain', unchanged ? COPY.refused : COPY.uncertain);
  };
  return { presentation, launcherRef, open, close, bindContent, onPresent, apply };
}
