import { useSyncExternalStore } from 'react';

import { cloneParamValue, createNewAdjustmentNode, getOpDefinition, hasOp, type OpCategory, opDisplayLabel, opFindsItsArea } from '@/engine/ops/registry';
import { bindHistoryRecipeMintWitnessPlanV1, createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import type { PhotoBlur } from '@/lib/photoBlurShape';
import type { AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { addAdjustments } from '@/model/AdjustmentArea';
import type { Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { hasPhotoLayer, NO_PHOTO_LAYER_REASON, requestSmoothSkin } from '@/lib/shell/smoothSkinRequest';
import { requestRepeatRecoverDetail } from '@/lib/shell/recoverDetailState';
import { useEditorStore } from '@/state/editorStore';

/** The Filter menu's categories: the effects Filter ▸ Repeat (Cmd/Ctrl+F) can repeat, beside the filter dialogs. */
export const REPEATABLE_FILTER_CATEGORIES: ReadonlySet<OpCategory> = new Set<OpCategory>(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']);

/** The last Filter-menu filter a person applied or adjusted, with the settings it had when that History step was made. */
interface LastAppliedEffectV1 {
  readonly kind: 'effect';
  readonly type: AdjustmentOpType;
  /** The filter's menu name, e.g. "Gaussian Blur". */
  readonly label: string;
  readonly params: Readonly<Record<string, AdjustmentParamValue>>;
  readonly opacity: number;
}

/** The last filter dialog a person applied: a whole-layer photo action, run again through the canvas. */
interface LastAppliedPhotoActionV1 {
  readonly kind: 'photo-action';
  readonly method: string;
  /** The dialog's heading, e.g. "Surface Blur". */
  readonly label: string;
  readonly params: EditorCommandParameters;
}

/** The last Recover Detail apply: carries the blur it was made with so repeating it gives the same result again. */
interface LastAppliedRecoverDetailV1 {
  readonly kind: 'recover-detail';
  readonly label: string;
  readonly blur: PhotoBlur;
  readonly amount: number;
  readonly strength: number;
}

export type LastAppliedFilterV1 = LastAppliedEffectV1 | LastAppliedPhotoActionV1 | LastAppliedRecoverDetailV1;

/** The canvas actions Repeat needs, structurally, so this file does not import the canvas. */
export type RepeatFilterCanvasActions = Readonly<{ showToast?: (message: string, tone: 'info') => void }> | null | undefined;
type PhotoActionRunner = (options: undefined, params: EditorCommandParameters, scope: 'selection') => unknown;

export const REPEAT_LAST_FILTER_COPY = {
  idle: 'Repeat Last Filter',
  recent: 'Recent',
  noFilter: 'Apply a filter first',
  noLayer: 'Select a non-group layer first',
  noPhotoLayer: 'Pick an unlocked photo layer',
} as const;

export function repeatLastFilterLabel(last: LastAppliedFilterV1 | null): string {
  return last ? 'Repeat ' + last.label : REPEAT_LAST_FILTER_COPY.idle;
}

type EditorSnapshot = ReturnType<typeof useEditorStore.getState>;

/** One entry per filter, newest first: the one Repeat repeats, then the three the Filter menu lists under it. */
const RECENT_FILTER_LIMIT = 4;
let recent: readonly LastAppliedFilterV1[] = [];
let tracking = false;
const listeners = new Set<() => void>();

function isRepeatableFilter(type: string): type is AdjustmentOpType {
  return hasOp(type) && REPEATABLE_FILTER_CATEGORIES.has(getOpDefinition(type).category);
}

function cloneParams(params: Readonly<Record<string, AdjustmentParamValue>>): Record<string, AdjustmentParamValue> {
  return Object.fromEntries(Object.entries(params).map(([name, value]) => [name, cloneParamValue(value)]));
}

/** The newest filter node the change added or edited; nodes are compared by identity, layer by layer. */
function changedFilter(before: Document | null, after: Document | null): AdjustmentNode | null {
  if (!after || !before || before.id !== after.id || before === after) return null;
  const was = new Map<string, AdjustmentNode>();
  for (const layer of before.layers) for (const node of layer.effects) was.set(node.id, node);
  let found = null as AdjustmentNode | null;
  for (const layer of after.layers) {
    for (const node of layer.effects) {
      if (was.get(node.id) !== node && node.enabled !== false && isRepeatableFilter(node.type)) found = node;
    }
  }
  return found;
}

function filterKey(filter: LastAppliedFilterV1): string {
  if (filter.kind === 'effect') return 'effect:' + filter.type;
  if (filter.kind === 'recover-detail') return 'recover-detail';
  return 'photo-action:' + filter.method;
}

function remember(filter: LastAppliedFilterV1): void {
  const key = filterKey(filter);
  recent = [Object.freeze(filter), ...recent.filter((other) => filterKey(other) !== key)].slice(0, RECENT_FILTER_LIMIT);
  listeners.forEach((listener) => listener());
}

function record(node: AdjustmentNode): void {
  remember({
    kind: 'effect',
    type: node.type,
    label: opDisplayLabel(node.type),
    params: Object.freeze(cloneParams(node.params)),
    opacity: node.opacity ?? 1,
  });
}

/** Call once a filter dialog's Apply has changed the photo; a cancelled or refused run is not what Repeat repeats. */
export function recordAppliedPhotoAction(method: string, label: string, params: EditorCommandParameters): void {
  remember({ kind: 'photo-action', method, label, params: Object.freeze({ ...params }) });
}

/** Call once Recover Detail has changed the photo; carries the blur it was made with so repeating gives the same result. */
export function recordAppliedRecoverDetail(blur: PhotoBlur, amount: number, strength: number): void {
  remember({
    kind: 'recover-detail',
    label: 'Recover Detail',
    blur: Object.freeze({ ...blur }),
    amount,
    strength,
  });
}

/**
 * One store observer. A command publishes its document before its History entry, and a live
 * Inspector drag changes the document without History, so the change is measured from the
 * document at the previous History change to the document when a new command lands. Undo and
 * Redo move History without recording.
 */
function track(): void {
  if (tracking) return;
  tracking = true;
  let baseline = useEditorStore.getState().document;
  useEditorStore.subscribe((next: EditorSnapshot, previous: EditorSnapshot) => {
    if (next.history === previous.history) return;
    const newest = next.history.undoStack.at(-1);
    const pushed = newest !== undefined && !previous.history.undoStack.includes(newest) && !previous.history.redoStack.includes(newest);
    const node = pushed ? changedFilter(baseline, next.document) : null;
    baseline = next.document;
    if (node) record(node);
  });
}

export function getLastAppliedFilter(): LastAppliedFilterV1 | null {
  return getRecentFilters()[0] ?? null;
}

export function getRecentFilters(): readonly LastAppliedFilterV1[] {
  track();
  return recent;
}

export function subscribeLastAppliedFilter(listener: () => void): () => void {
  track();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useRecentFilters(): readonly LastAppliedFilterV1[] {
  return useSyncExternalStore(subscribeLastAppliedFilter, getRecentFilters, getRecentFilters);
}

/** Why Repeat cannot run now, or null when it can. */
export function repeatLastFilterBlockReason(
  state: EditorSnapshot = useEditorStore.getState(),
  filter: LastAppliedFilterV1 | null = getLastAppliedFilter(),
): string | null {
  const layer = activeLayerOf(state.document);
  if (!state.document) return 'Open or create a document first';
  if (filter?.kind === 'photo-action' || filter?.kind === 'recover-detail') {
    // The canvas itself refuses a live text, vector or smart-object layer, with the words that say what to do.
    return layer?.type === 'raster' && !layer.locked ? null : REPEAT_LAST_FILTER_COPY.noPhotoLayer;
  }
  if (filter && opFindsItsArea(filter.type)) return hasPhotoLayer(state.document) ? null : NO_PHOTO_LAYER_REASON;
  if (!layer || layer.type === 'group') return REPEAT_LAST_FILTER_COPY.noLayer;
  if (!filter) return REPEAT_LAST_FILTER_COPY.noFilter;
  return null;
}

/**
 * Filter ▸ Repeat and Cmd/Ctrl+F: a fresh copy of the last filter, same settings and opacity, on the
 * active layer as one History step. A filter dialog's last Apply runs again with its settings, inside the selection
 * where that filter can be. The Filter menu's recent rows pass the older `filter` they name. Returns false (with a toast when it can) when nothing was started.
 */
export function repeatLastFilter(actions?: RepeatFilterCanvasActions, filter: LastAppliedFilterV1 | null = getLastAppliedFilter()): boolean {
  const showToast = actions?.showToast;
  const state = useEditorStore.getState();
  const reason = repeatLastFilterBlockReason(state, filter);
  if (reason || !filter) {
    if (reason && showToast) showToast(reason, 'info');
    return false;
  }
  if (state.effectDraft || state.opacityDraft || state.automationDocumentIsolationActive || state.automationIsolationQuarantine) return false;
  const blocked = fullResolutionBlockReason(state.document?.id);
  if (blocked) {
    showToast?.(blocked, 'info');
    return false;
  }
  if (filter.kind === 'recover-detail') {
    return requestRepeatRecoverDetail({ blur: filter.blur, amount: filter.amount, strength: filter.strength });
  }
  if (filter.kind === 'photo-action') {
    const run = (actions as Readonly<Record<string, unknown>> | null | undefined)?.[filter.method] as PhotoActionRunner | undefined;
    if (!run) return false;
    void run(undefined, filter.params, 'selection');
    return true;
  }
  // It finds the skin of the photo in hand anew: the last photo's area, or none, would smooth the wrong places.
  if (opFindsItsArea(filter.type)) {
    requestSmoothSkin({ amount: Number(filter.params.amount), opacity: filter.opacity });
    return true;
  }
  const before = state.document!;
  const layer = activeLayerOf(before)!;
  const node: AdjustmentNode = { ...createNewAdjustmentNode(filter.type), params: cloneParams(filter.params), opacity: filter.opacity };
  // The completed-command boundary owns the one committed revision.
  const added = addAdjustments(before, layer.id, [node]);
  if (!added.ok) {
    showToast?.(added.message, 'info');
    return false;
  }
  const after = { ...added.document, revision: before.revision };
  const witness = bindHistoryRecipeMintWitnessPlanV1(createExactHistoryRecipeMintWitnessV1({
    type: 'minted-effect-add', op: node.type, scope: 'layer',
    params: cloneParams(node.params) as unknown as AutomationMintedStepParams, opacityBps: Math.round(filter.opacity * 10_000),
  }, { producer: 'operator-add-effect', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null, supersedesKey: node.id }, before), before, after);
  if (!state.commitDocumentChange('Add ' + filter.label, before, after, witness ? { recipeMintWitness: witness } : undefined)) return false;
  useEditorStore.getState().selectEffect(node.id);
  return true;
}
