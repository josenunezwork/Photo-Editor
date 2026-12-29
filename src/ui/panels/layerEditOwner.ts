import type { Document } from '@/model/Document';
import type { ActiveEditTarget, EditorState, LayerResourceBridge } from '@/state/editorStore';
import { planPushCommand, retainedUndoStackAfterSinglePush, type Command, type HistoryState } from '@/state/history';

/** What the editor was when a layer review opened. Weak, so a review left open keeps no pixels alive. */
export interface LayerEditOwner {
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
  readonly activeTool: EditorState['activeTool'];
  readonly experience: EditorState['experienceMode'];
  readonly essential: EditorState['activeEssentialPanel'];
  readonly panelCollapsed: boolean;
  readonly methods: readonly (readonly [keyof EditorState, WeakRef<object>])[];
}

/** The canvas shows something other than the document while one of these is "true". */
export const CANVAS_PREVIEW_ATTRIBUTES = ['data-effect-comparison-active', 'data-effect-solo-active', 'data-look-preview-active', 'data-transient-document-preview-active', 'data-history-scrub-active', 'data-wand-preview-active'];

export function sameIds(before: readonly string[], after: readonly string[]): boolean {
  return before.length === after.length && before.every((id, index) => id === after[index]);
}
export function sameEditTarget(before: ActiveEditTarget | null, after: ActiveEditTarget | null): boolean {
  return before?.kind === after?.kind && before?.layerId === after?.layerId;
}
function layersAreEditable(state: EditorState): boolean {
  return !state.hubOpen && !state.zenMode && state.showPanels && !state.quickMaskActive
    && !state.effectDraft && !state.opacityDraft && !state.effectSoloTarget
    && !state.compareEffectsEnabled && !state.compareEffectsPeek
    && !state.automationDocumentIsolationActive && !state.automationIsolationQuarantine
    && !state.studioPublicationTransitionQuarantine;
}
/** `methods` name the store actions the review will call: a replaced action ends the review like a changed layer does. */
export function captureLayerEditOwner(state: EditorState, methods: readonly (keyof EditorState)[]): LayerEditOwner | null {
  const { document, history, activeLayerId } = state;
  const guarded = [...methods, 'assertDocumentTransitionIdle', 'assertDocumentMutationAuthority'] as const;
  if (!document || !activeLayerId || document.activeLayerId !== activeLayerId || !layersAreEditable(state)
    || guarded.some((name) => typeof state[name] !== 'function')) return null;
  return {
    document: new WeakRef(document), history: new WeakRef(history),
    bridge: state.resourceBridge ? new WeakRef(state.resourceBridge) : null,
    epoch: state.documentReplacementEpoch, revision: document.revision,
    maxDepth: history.maxDepth, maxMemoryBytes: history.maxMemoryBytes, activeId: activeLayerId,
    editTarget: state.activeEditTarget ? { ...state.activeEditTarget } : null,
    selection: new WeakRef(state.selectedLayerIds), selectedIds: [...state.selectedLayerIds],
    undo: history.undoStack.map((command) => new WeakRef(command)), redo: history.redoStack.map((command) => new WeakRef(command)),
    selectedEffectId: state.selectedEffectId, activeTool: state.activeTool, experience: state.experienceMode,
    essential: state.activeEssentialPanel, panelCollapsed: state.collapsedPanels.layers,
    methods: guarded.map((name) => [name, new WeakRef(state[name] as object)] as const),
  };
}
/** The surroundings alone; an edit of the layers may move the document, History, selection and active layer. */
export function sameSurroundings(owner: LayerEditOwner, state: EditorState): boolean {
  return layersAreEditable(state) && state.documentReplacementEpoch === owner.epoch
    && (owner.bridge ? state.resourceBridge === owner.bridge.deref() : state.resourceBridge === null) && state.activeTool === owner.activeTool
    && state.experienceMode === owner.experience && state.activeEssentialPanel === owner.essential
    && state.collapsedPanels.layers === owner.panelCollapsed && owner.methods.every(([name, method]) => state[name] === method.deref());
}
/** Surroundings, and still the same layers chosen. */
export function sameLayersChosen(owner: LayerEditOwner, state: EditorState): boolean {
  return sameSurroundings(owner, state) && state.activeLayerId === owner.activeId && sameEditTarget(owner.editTarget, state.activeEditTarget)
    && sameIds(owner.selectedIds, state.selectedLayerIds) && state.selectedEffectId === owner.selectedEffectId;
}
/** Nothing at all has moved since the review opened, not even away and back. */
export function layerEditOwnerIsCurrent(owner: LayerEditOwner | null, state: EditorState): boolean {
  return owner !== null && sameLayersChosen(owner, state) && state.document === owner.document.deref()
    && state.selectedLayerIds === owner.selection.deref()
    && state.document?.revision === owner.revision && state.history === owner.history.deref()
    && state.history.maxDepth === owner.maxDepth && state.history.maxMemoryBytes === owner.maxMemoryBytes
    && owner.undo.length === state.history.undoStack.length && owner.redo.length === state.history.redoStack.length
    && owner.undo.every((command, index) => command.deref() === state.history.undoStack[index])
    && owner.redo.every((command, index) => command.deref() === state.history.redoStack[index]);
}
/** One new step called `label` on top of the old ones, keeping whatever History's own push kept. */
export function historyGainedOneStep(owner: LayerEditOwner, history: HistoryState, label: string): boolean {
  const before = owner.history.deref(), newest = history.undoStack.at(-1);
  return before !== undefined && history !== before && newest !== undefined && newest.label === label
    && before.undoStack.length === owner.undo.length && before.redoStack.length === owner.redo.length
    && owner.undo.every((command, index) => command.deref() === before.undoStack[index])
    && owner.redo.every((command, index) => command.deref() === before.redoStack[index])
    && history.maxDepth === owner.maxDepth && history.maxMemoryBytes === owner.maxMemoryBytes
    && retainedUndoStackAfterSinglePush(before, history, newest) !== null;
}
/** As above, and every other field of History is what pushing that one step gives. */
export function historyIsExactlyOneStepOn(owner: LayerEditOwner, history: HistoryState, label: string): boolean {
  const before = owner.history.deref(), newest = history.undoStack.at(-1);
  if (!before || !newest || newest.coalesceKey || !historyGainedOneStep(owner, history, label)) return false;
  const expected = planPushCommand(before, newest).history;
  const keys = Reflect.ownKeys(expected);
  return keys.length === Reflect.ownKeys(history).length && keys.every((key) => Object.hasOwn(history, key)
    && (key === 'undoStack' || key === 'redoStack' || Object.is(Reflect.get(expected, key), Reflect.get(history, key))))
    && sameSteps(expected.undoStack, history.undoStack);
}
function sameSteps(before: readonly Command[], after: readonly Command[]): boolean {
  return before.length === after.length && before.every((command, index) => command === after[index]);
}
export function isOnScreen(element: HTMLElement): boolean {
  if (!element.isConnected || element.getClientRects().length === 0) return false;
  for (let node: HTMLElement | null = element; node; node = node.parentElement) {
    if (node.hidden) return false;
    const style = node.ownerDocument.defaultView?.getComputedStyle(node);
    if (style?.display === 'none' || style?.visibility === 'hidden' || style?.visibility === 'collapse') return false;
  }
  return true;
}
/** On screen, and neither made inert nor in a side panel that is shut. */
export function isInUse(element: HTMLElement): boolean {
  return isOnScreen(element) && !element.closest('[inert],[data-narrow-panel-sheet="closed"]');
}
