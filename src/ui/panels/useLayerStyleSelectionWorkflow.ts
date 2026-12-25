import { useLayoutEffect, useRef, useState, type RefObject } from 'react';

import type { Document } from '@/model/Document';
import type { LayerStylePreset } from '@/engine/layerStylePresets';
import type { LayerStyleSelectionChoice } from '@/lib/layer/layerStyleSelection';
import type { ActiveEditTarget, EditorState, LayerResourceBridge } from '@/state/editorStore';
import { commandPublishedForDocument, useEditorStore } from '@/state/editorStore';
import { planPushCommand, type Command, type HistoryState } from '@/state/history';
import { OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR, RADIX_FOCUS_GUARD_SELECTOR } from '@/lib/shell/focusLayer';
import type { LayerStyleSelectionReview } from '@/ui/panels/layer-style-selection-lazy/layerStyleSelectionReviewModel';
import { LAYER_STYLE_SELECTION_WORKFLOW_COPY as COPY } from './layerStyleSelectionWorkflowCopy';
import { showDocumentEditSuccess } from '@/ui/canvas/documentEditNotifications';
import type { ShowNotification } from '@/lib/platform/notifications';

type Context = ReturnType<typeof useEditorStore.getState>;
type Module = typeof import('@/ui/panels/layer-style-selection-lazy/LayerStyleSelectionWorkspace');
export type LayerStyleSelectionPhase = 'loading' | 'ready' | 'unchanged' | 'refused' | 'retired' | 'uncertain';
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
  readonly customPresets: WeakRef<LayerStylePreset[]>;
}
interface Visit {
  readonly token: object;
  readonly opener: WeakRef<HTMLButtonElement>;
  owner: Owner | null;
  module: Module | null;
  presetOwner: WeakRef<LayerStylePreset> | null;
  review: LayerStyleSelectionReview | null;
  phase: LayerStyleSelectionPhase;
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
  readonly phase: LayerStyleSelectionPhase;
  readonly message: string;
  readonly documentName: string;
  readonly review: LayerStyleSelectionReview | null;
  readonly workspace: Module['LayerStyleSelectionWorkspace'] | null;
  readonly loadFailed: boolean;
}

const PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active', 'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];
const METHODS = ['applyLayerStyleSelection', 'assertDocumentTransitionIdle', 'assertDocumentMutationAuthority'] as const;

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
    methods: METHODS.map((name) => new WeakRef(state[name])), customPresets: new WeakRef(state.customLayerStylePresets),
  };
}
function contextMatches(owner: Owner, state: Context): boolean {
  return environment(state) && state.customLayerStylePresets === owner.customPresets.deref() && state.documentReplacementEpoch === owner.epoch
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
  const before = owner.history.deref(), newest = history.undoStack.at(-1);
  if (!before || history === before || !newest || newest.label !== label || newest.coalesceKey
    || owner.undo.some((command) => command.deref() === newest) || owner.redo.some((command) => command.deref() === newest)) return false;
  const expected = planPushCommand(before, newest).history;
  const keys = Reflect.ownKeys(expected);
  return keys.length === Reflect.ownKeys(history).length && keys.every((key) => Object.hasOwn(history, key)
    && (key === 'undoStack' || key === 'redoStack' || Object.is(Reflect.get(expected, key), Reflect.get(history, key))))
    && expected.undoStack.length === history.undoStack.length && expected.undoStack.every((command, index) => command === history.undoStack[index])
    && history.redoStack.length === 0;
}
function presetMatches(visit: Visit, state: Context): boolean {
  const review = visit.review, module = visit.module;
  if (!review?.choice || !review.preset) return visit.presetOwner === null;
  if (!module) return false;
  const preset = module.resolveLayerStyleSelectionPreset(review.choice, state.customLayerStylePresets);
  return preset !== null && preset === visit.presetOwner?.deref() && module.layerStylePresetDefinitionMatches(preset, review.preset);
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

/** One visit owns weak native witnesses; the optional body retains only detached style metadata. */
export function useLayerStyleSelectionWorkflow(panelRef: RefObject<HTMLDivElement>, filterKey: string, notify: ShowNotification | undefined) {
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
    visit.owner = null; visit.presetOwner = null;
    visit.phase = visit.dispatch ? 'uncertain' : 'retired';
    visit.dispose();
    publish(visit, visit.dispatch ? COPY.uncertain : COPY.retired);
  };
  const finish = (visit: Visit, phase: LayerStyleSelectionPhase, message: string) => {
    visit.consumed = true;
    visit.owner = null; visit.presetOwner = null;
    visit.phase = phase;
    visit.dispose();
    publish(visit, message);
  };
  const close = () => {
    const visit = visitRef.current;
    if (!visit || !presentation || visit.token !== presentation.token) return;
    visit.drain();
    const panel = panelRef.current;
    const dom = panel?.ownerDocument;
    const content = visit.content?.deref();
    const active = dom?.activeElement;
    const returnOwned = Boolean(dom && (active === visit.opener.deref()
      || (!visit.departed && active === dom.body) || (active instanceof Node && content?.contains(active))));
    visit.departed = true; visit.owner = null; visit.presetOwner = null; visit.dispose();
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
    if (visit) { visit.departed = true; visit.owner = null; visit.presetOwner = null; visit.dispose(); }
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
      if (!presetMatches(visit, live) || (visit.dispatch ? !visit.dispatch(next, previous, live)
        : !current(visit.owner, previous) || !current(visit.owner, next) || !current(visit.owner, live))) retire(visit);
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
      token: {}, owner, opener: new WeakRef(opener), module: null, presetOwner: null, review: null, phase: 'loading',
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
    void import('@/ui/panels/layer-style-selection-lazy/LayerStyleSelectionWorkspace').then((module) => {
      visit.drain();
      const live = useEditorStore.getState();
      if (visitRef.current !== visit || visit.departed) return;
      if (!current(visit.owner, live) || !live.document) { retire(visit); return; }
      visit.module = module;
      visit.review = module.buildLayerStyleSelectionReview(live.document, live.selectedLayerIds, live.customLayerStylePresets);
      visit.phase = 'ready';
      setPresentation((old) => old?.token === visit.token ? { ...old, phase: 'ready', review: visit.review,
        workspace: module.LayerStyleSelectionWorkspace } : old);
    }, () => {
      if (visitRef.current !== visit || visit.departed) return;
      visit.owner = null; visit.presetOwner = null; visit.consumed = true; visit.dispose(); visit.phase = 'refused';
      setPresentation((old) => old?.token === visit.token ? { ...old, phase: 'refused', loadFailed: true } : old);
    });
  };
  const bindContent = (node: HTMLElement | null) => {
    const visit = visitRef.current;
    if (visit && visit.token === presentation?.token && node) visit.content = new WeakRef(node);
  };
  const onPresent = () => {
    const visit = visitRef.current;
    if (!visit || visit.token !== presentation?.token || visit.departed || visit.consumed || !visit.content?.deref()) return false;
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
    if (!visit || !presentation || visit.token !== presentation.token || visit.review !== presentation.review || visit.departed || visit.consumed || visit.dispatch || !visit.presented || visit.phase !== 'ready' || !visit.module) return null;
    visit.drain();
    if (visit.departed || !current(visit.owner, useEditorStore.getState()) || !presetMatches(visit, useEditorStore.getState())) { retire(visit); return null; }
    return visit;
  };
  const choose = (choice: LayerStyleSelectionChoice) => {
    const visit = admitted(), state = useEditorStore.getState();
    if (!visit?.module || !visit.review) return;
    const review = visit.module.chooseLayerStyleSelectionPreset(visit.review, choice, state.customLayerStylePresets);
    const preset = visit.module.resolveLayerStyleSelectionPreset(choice, state.customLayerStylePresets);
    if (!review || !preset) { finish(visit, 'refused', COPY.refused); return; }
    visit.presetOwner = new WeakRef(preset); visit.review = review;
    publish(visit);
  };
  const apply = () => {
    const visit = admitted(), before = useEditorStore.getState();
    const owner = visit?.owner, review = visit?.review, module = visit?.module, document = before.document;
    const preset = visit?.presetOwner?.deref();
    if (!visit || !owner || !review || review.reason || !module || !document || !preset || !review.choice || !review.preset) return;
    if (!module.layerStyleSelectionReviewMatches(document, review)) { finish(visit, 'refused', COPY.refused); return; }
    if (review.preset.styles.length === 0) { finish(visit, 'unchanged', COPY.noChange); return; }
    try { before.assertDocumentTransitionIdle(); before.assertDocumentMutationAuthority(); }
    catch { finish(visit, 'refused', COPY.refused); return; }
    visit.drain();
    if (visit.departed || !current(owner, useEditorStore.getState()) || !presetMatches(visit, useEditorStore.getState())) { retire(visit); return; }
    const definition = review.preset;
    const previousWitness = commandPublishedForDocument(document);
    const trace: { step: number; last: Context; published: Document | null } = { step: 0, last: before, published: null };
    const successorContext = (next: Context) => contextMatches(owner, next)
      && next.activeLayerId === owner.activeId && sameTarget(owner.editTarget, next.activeEditTarget)
      && sameIds(owner.selectedIds, next.selectedLayerIds) && next.selectedEffectId === owner.selectedEffectId;
    // Consume admission before dispatch; both native publications and their witness settle the result.
    visit.phase = 'uncertain';
    visit.dispatch = (next, previous, live) => {
      if (previous !== trace.last || live !== next || !contextMatches(owner, next)) return false;
      if (trace.step === 0 && next.document !== document) {
        if (!next.document || next.history !== before.history || !successorContext(next)
          || !module.layerStyleSelectionSuccessorMatches(document, next.document, review.memberIds, definition)) return false;
        trace.published = next.document; trace.step = 1;
      } else if (trace.step === 1 && next.document === trace.published && freshHistory(owner, next.history, module.LAYER_STYLE_SELECTION_COMMAND_LABEL)) {
        if (!successorContext(next) || next.selectedLayerIds !== trace.last.selectedLayerIds) return false;
        trace.step = 2;
      } else if (next.document !== trace.last.document || next.history !== trace.last.history
        || (trace.step === 0 ? !current(owner, next) : !successorContext(next) || next.selectedLayerIds !== trace.last.selectedLayerIds)) return false;
      trace.last = next;
      return true;
    };
    try { before.applyLayerStyleSelection({ expectedDocument: document, expectedHistory: before.history,
      expectedEpoch: owner.epoch, expectedBridge: before.resourceBridge, expectedSelection: before.selectedLayerIds,
      expectedActiveId: owner.activeId, expectedEditTarget: owner.editTarget, expectedEffectId: owner.selectedEffectId,
      memberIds: review.memberIds, choice: review.choice, definition, expectedPreset: preset }); }
    catch { /* Exact publication evidence settles notification failures without retry. */ }
    visit.drain();
    const after = useEditorStore.getState(), newest = after.history.undoStack.at(-1);
    const proven = !visit.departed && trace.step === 2 && trace.last === after && trace.published === after.document
      && newest !== undefined && newest !== previousWitness && commandPublishedForDocument(after.document) === newest
      && successorContext(after) && freshHistory(owner, after.history, module.LAYER_STYLE_SELECTION_COMMAND_LABEL);
    const unchanged = !visit.departed && current(owner, after);
    visit.dispatch = null;
    if (proven) settle(visit, before, COPY.applied(review.memberIds.length));
    else if (!visit.departed) finish(visit, unchanged ? 'refused' : 'uncertain', unchanged ? COPY.refused : COPY.uncertain);
  };
  return { presentation, launcherRef, open, close, bindContent, onPresent, choose, apply };
}
