import { useSyncExternalStore } from 'react';

import { cloneParamValue, createNewAdjustmentNode, getOpDefinition, hasOp, type OpCategory } from '@/engine/ops/registry';
import { bindHistoryRecipeMintWitnessPlanV1, createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';
import type { AutomationMintedStepParams } from '@/lib/automation/recipe/recipeTypes';
import { fullResolutionBlockReason } from '@/lib/image/fullResolution';
import type { AdjustmentNode, AdjustmentOpType, AdjustmentParamValue } from '@/model/AdjustmentNode';
import { updateLayer, type Document } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

/** The Filter menu's categories: what Filter ▸ Repeat (Cmd/Ctrl+F) can repeat. */
export const REPEATABLE_FILTER_CATEGORIES: ReadonlySet<OpCategory> = new Set<OpCategory>(['Blur', 'Sharpen', 'Noise', 'Pixel', 'Stylize', 'Distort']);

/** The last filter a person applied or adjusted, with the settings it had when that History step was made. */
export interface LastAppliedFilterV1 {
  readonly type: AdjustmentOpType;
  /** The filter's menu name, e.g. "Gaussian Blur". */
  readonly label: string;
  readonly params: Readonly<Record<string, AdjustmentParamValue>>;
  readonly opacity: number;
}

export const REPEAT_LAST_FILTER_COPY = {
  idle: 'Repeat Last Filter',
  noFilter: 'Apply a filter first; this repeats it with the same settings',
  noLayer: 'Pick a layer that is not a group',
} as const;

export function repeatLastFilterLabel(last: LastAppliedFilterV1 | null): string {
  return last ? 'Repeat ' + last.label : REPEAT_LAST_FILTER_COPY.idle;
}

type EditorSnapshot = ReturnType<typeof useEditorStore.getState>;

let last: LastAppliedFilterV1 | null = null;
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

function record(node: AdjustmentNode): void {
  last = Object.freeze({
    type: node.type,
    label: getOpDefinition(node.type).label,
    params: Object.freeze(cloneParams(node.params)),
    opacity: node.opacity ?? 1,
  });
  listeners.forEach((listener) => listener());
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
  track();
  return last;
}

export function subscribeLastAppliedFilter(listener: () => void): () => void {
  track();
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useLastAppliedFilter(): LastAppliedFilterV1 | null {
  return useSyncExternalStore(subscribeLastAppliedFilter, getLastAppliedFilter, getLastAppliedFilter);
}

/** Why Repeat cannot run now, or null when it can. */
export function repeatLastFilterBlockReason(state: EditorSnapshot = useEditorStore.getState()): string | null {
  const layer = activeLayerOf(state.document);
  if (!state.document) return 'Open or create a document first';
  if (!layer || layer.type === 'group') return REPEAT_LAST_FILTER_COPY.noLayer;
  if (!getLastAppliedFilter()) return REPEAT_LAST_FILTER_COPY.noFilter;
  return null;
}

/**
 * Filter ▸ Repeat and Cmd/Ctrl+F: a fresh copy of the last filter, same settings and opacity, on the
 * active layer as one History step. Returns false (with a toast when given) when nothing was added.
 */
export function repeatLastFilter(showToast?: (message: string, tone: 'info') => void): boolean {
  const state = useEditorStore.getState();
  const reason = repeatLastFilterBlockReason(state);
  const filter = getLastAppliedFilter();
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
  const before = state.document!;
  const layer = activeLayerOf(before)!;
  const node: AdjustmentNode = { ...createNewAdjustmentNode(filter.type), params: cloneParams(filter.params), opacity: filter.opacity };
  // The completed-command boundary owns the one committed revision.
  const after = { ...updateLayer(before, layer.id, (current) => ({ ...current, effects: [...current.effects, node] })), revision: before.revision };
  const witness = bindHistoryRecipeMintWitnessPlanV1(createExactHistoryRecipeMintWitnessV1({
    type: 'minted-effect-add', op: node.type, scope: 'layer',
    params: cloneParams(node.params) as unknown as AutomationMintedStepParams, opacityBps: Math.round(filter.opacity * 10_000),
  }, { producer: 'operator-add-effect', parentRecipeDigest: null, parentRecipeId: null, stepIndex: null, supersedesKey: node.id }, before), before, after);
  if (!state.commitDocumentChange('Add ' + filter.label, before, after, witness ? { recipeMintWitness: witness } : undefined)) return false;
  useEditorStore.getState().selectEffect(node.id);
  return true;
}
