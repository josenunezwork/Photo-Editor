import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { createAdjustmentLayer } from '@/model/Layer';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from './agentDocumentGraph';
import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';
import { agentEffectParamsForNodeV1, parseAgentManageEffectV1, type AgentEffectDocumentBindingV1, type AgentManageEffectV1 } from './agentEffect';
import { AutomationExecutionUnavailableError, automationExecutionGate, type AutomationExecutionGate } from './executionGate';

export const AGENT_EFFECT_EXECUTION_CODES = ['committed', 'document-missing', 'document-changed', 'revision-changed', 'handle-invalid', 'invalid-effect', 'target-locked', 'target-incompatible', 'selection-active', 'no-op', 'cancelled', 'lock-unavailable', 'commit-failed', 'commit-state-uncertain'] as const;
export type AgentEffectExecutionCodeV1 = typeof AGENT_EFFECT_EXECUTION_CODES[number];
export interface AgentEffectExecutionReceiptV1 { readonly action: AgentManageEffectV1['action']; readonly op: AgentManageEffectV1['op']; readonly target: AgentManageEffectV1['target']; readonly revisionBefore: number; readonly revisionAfter: number; }
export interface AgentEffectExecutionResultV1 { readonly code: AgentEffectExecutionCodeV1; readonly receipt?: AgentEffectExecutionReceiptV1; }
export interface ExecuteAgentManageEffectOptionsV1 { readonly expectedDocument?: Document; readonly gate?: AutomationExecutionGate; readonly assertActive?: () => boolean; readonly signal?: AbortSignal; }
function freeze<T extends object>(value: T): Readonly<T> { return Object.freeze(Object.assign(Object.create(null), value)) as Readonly<T>; }
function result(code: AgentEffectExecutionCodeV1, receipt?: AgentEffectExecutionReceiptV1): AgentEffectExecutionResultV1 { return freeze({ code, ...(receipt ? { receipt } : {}) }); }
function active(options: ExecuteAgentManageEffectOptionsV1): boolean { try { return !options.signal?.aborted && (options.assertActive?.() ?? true); } catch { return false; } }
function exactDataBinding(source: unknown, keys: readonly string[]): Record<string, unknown> | null {
  try {
    if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
    const prototype = Object.getPrototypeOf(source);
    if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(source).length !== 0) return null;
    const actual = Object.keys(source); const names = Object.getOwnPropertyNames(source);
    if (actual.length !== keys.length || names.length !== keys.length || !keys.every((key) => actual.includes(key) && names.includes(key))) return null;
    const output: Record<string, unknown> = Object.create(null);
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(source, key);
      if (!descriptor || !descriptor.enumerable || !('value' in descriptor)) return null;
      output[key] = descriptor.value;
    }
    return output;
  } catch { return null; }
}
function documentBinding(document: Document, binding: AgentEffectDocumentBindingV1 | unknown): AgentEffectExecutionCodeV1 | null {
  const source = exactDataBinding(binding, ['documentId', 'revision']);
  if (!source || typeof source.documentId !== 'string' || source.documentId !== document.id) return 'document-changed';
  return typeof source.revision === 'number' && Number.isSafeInteger(source.revision) && source.revision === document.revision ? null : 'revision-changed';
}
function target(document: Document, binding: AgentLayerBindingV1 | unknown, effect: AgentManageEffectV1): Layer | AgentEffectExecutionCodeV1 {
  if (effect.target !== 'layer') return 'target-incompatible'; const safeBinding = exactDataBinding(binding, ['documentId', 'revision', 'handle']);
  if (!safeBinding || typeof safeBinding.documentId !== 'string' || !Number.isSafeInteger(safeBinding.revision) || typeof safeBinding.handle !== 'string' || safeBinding.handle !== effect.layer) return 'handle-invalid';
  const resolved = resolveAgentLayerHandleV1(document, safeBinding); if (!resolved.ok) return resolved.reason;
  const layer = document.layers.find((entry) => entry.id === resolved.layerId); if (!layer) return 'handle-invalid';
  if (layer.locked) return 'target-locked'; return layer.type === 'raster' || layer.type === 'group' || layer.type === 'adjustment' ? layer : 'target-incompatible';
}
function afterDocument(before: Document, binding: AgentLayerBindingV1 | unknown, effect: AgentManageEffectV1): Document | AgentEffectExecutionCodeV1 {
  if (effect.action === 'add' && effect.target === 'document') { const node = createAdjustmentNode(effect.op); node.params = { ...node.params, ...agentEffectParamsForNodeV1(effect) }; node.opacity = (effect.opacityBps ?? 10_000) / 10_000; return { ...before, layers: [...before.layers, createAdjustmentLayer({ name: 'Agent Effect', width: before.width, height: before.height, effects: [node] })] }; }
  const layer = target(before, binding, effect); if (typeof layer === 'string') return layer;
  if (effect.action === 'add') { const node = createAdjustmentNode(effect.op); node.params = { ...node.params, ...agentEffectParamsForNodeV1(effect) }; node.opacity = (effect.opacityBps ?? 10_000) / 10_000; return { ...before, layers: before.layers.map((entry) => entry.id === layer.id ? { ...entry, effects: [...entry.effects, node] } : entry) }; }
  const index = effect.effectIndex!; const node = layer.effects[index]; if (!node || node.type !== effect.op) return 'handle-invalid';
  let next: typeof node | null = node;
  if (effect.action === 'update') {
    const params = agentEffectParamsForNodeV1(effect);
    const paramsChanged = Object.keys(params).some((key) => node.params[key] !== params[key]);
    const opacity = effect.opacityBps === undefined ? node.opacity : effect.opacityBps / 10_000;
    if (!paramsChanged && opacity === node.opacity) return 'no-op';
    next = { ...node, params: { ...node.params, ...params }, opacity };
  } else if (effect.action === 'toggle') {
    // The DTO carries a desired state, so a replay cannot invert a newer edit.
    if (node.enabled === effect.enabled) return 'no-op';
    next = { ...node, enabled: effect.enabled! };
  }
  else next = null;
  const effects = next === null ? layer.effects.filter((_, current) => current !== index) : layer.effects.map((current, position) => position === index ? next! : current);
  return { ...before, layers: before.layers.map((entry) => entry.id === layer.id ? { ...entry, effects } : entry) };
}
function exact(witness: DocumentCommitWitness | null | undefined, before: Document, after: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): witness is DocumentCommitWitness { return isExactAgentCommitWitnessV1({ witness, before, after, historyBefore, published: useEditorStore.getState().document, historyAfter: useEditorStore.getState().history, label: 'Manage Agent Effect' }); }
/** A failed witness must never conceal a state publication that may have completed. */
function publicationMayHaveOccurred(before: Document, historyBefore: ReturnType<typeof useEditorStore.getState>['history']): boolean {
  try { const state = useEditorStore.getState(); return state.document !== before || state.history !== historyBefore; } catch { return true; }
}
function validPlannedDocument(before: Document, after: Document): boolean {
  try { return after !== before && after.id === before.id && after.revision === before.revision; } catch { return false; }
}

export async function executeAgentManageEffectV1(documentBindingValue: AgentEffectDocumentBindingV1 | unknown, layerBinding: AgentLayerBindingV1 | unknown, input: unknown, options: ExecuteAgentManageEffectOptionsV1 = {}): Promise<AgentEffectExecutionResultV1> {
  const effect = parseAgentManageEffectV1(input); if (!effect) return result('invalid-effect'); if (!active(options)) return result('cancelled');
  const observed = useEditorStore.getState().document; if (!observed) return result('document-missing'); if (options.expectedDocument && observed !== options.expectedDocument) return result('document-changed'); const bindFailure = documentBinding(observed, documentBindingValue); if (bindFailure) return result(bindFailure);
  try { return await (options.gate ?? automationExecutionGate).runExclusive(() => { if (!active(options)) return result('cancelled'); const before = useEditorStore.getState().document; if (!before) return result('document-missing'); if (before !== observed || options.expectedDocument && before !== options.expectedDocument) return result('document-changed'); const currentBindFailure = documentBinding(before, documentBindingValue); if (currentBindFailure) return result(currentBindFailure); if (before.selection !== null) return result('selection-active'); const after = afterDocument(before, layerBinding, effect); if (typeof after === 'string') return result(after); if (after === before) return result('no-op'); if (!validPlannedDocument(before, after)) return result('commit-failed'); if (!active(options)) return result('cancelled'); let historyBefore: ReturnType<typeof useEditorStore.getState>['history'] | undefined; try { historyBefore = useEditorStore.getState().history; const witness = useEditorStore.getState().commitDocumentChange('Manage Agent Effect', before, after); if (!exact(witness, before, after, historyBefore)) return result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed'); return result('committed', freeze({ action: effect.action, op: effect.op, target: effect.target, revisionBefore: before.revision, revisionAfter: witness.revision })); } catch { return result(!historyBefore || !publicationMayHaveOccurred(before, historyBefore) ? 'commit-failed' : 'commit-state-uncertain'); } }, { signal: options.signal }); } catch (error) { if (!active(options) || error instanceof Error && error.name === 'AbortError') return result('cancelled'); return error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed'); }
}
