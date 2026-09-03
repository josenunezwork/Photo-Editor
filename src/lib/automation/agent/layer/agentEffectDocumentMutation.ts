import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { createAdjustmentLayer, findLayerById } from '@/model/Layer';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';
import { agentEffectParamsForNodeV1, type AgentEffectDocumentBindingV1, type AgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';

/**
 * The store-free `manage-effect` after-shape, extracted verbatim from
 * `agentEffectExecution.ts` so the checked executor and the review-time canvas
 * preview derive the same `Document` from the same parsed proposal.
 *
 * This module owns no authority: it reads no store, mints no history, holds no
 * lock, and imports no executor. Its callers decide what to do with the shape
 * it returns — one publishes it under the exact command, the other renders it
 * as an uncommitted frame.
 */

/** The closed rejection subset these mutation helpers can return. */
export const AGENT_EFFECT_MUTATION_REJECTION_CODES = [
  'document-missing',
  'document-changed',
  'revision-changed',
  'handle-invalid',
  'target-locked',
  'target-incompatible',
  'no-op',
] as const;

export type AgentEffectMutationRejectionCodeV1 = typeof AGENT_EFFECT_MUTATION_REJECTION_CODES[number];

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

export function agentEffectDocumentBindingFailureV1(document: Document, binding: AgentEffectDocumentBindingV1 | unknown): AgentEffectMutationRejectionCodeV1 | null {
  const source = exactDataBinding(binding, ['documentId', 'revision']);
  if (!source || typeof source.documentId !== 'string' || source.documentId !== document.id) return 'document-changed';
  return typeof source.revision === 'number' && Number.isSafeInteger(source.revision) && source.revision === document.revision ? null : 'revision-changed';
}

export function agentEffectTargetLayerV1(document: Document, binding: AgentLayerBindingV1 | unknown, effect: AgentManageEffectV1): Layer | AgentEffectMutationRejectionCodeV1 {
  if (effect.target !== 'layer') return 'target-incompatible'; const safeBinding = exactDataBinding(binding, ['documentId', 'revision', 'handle']);
  if (!safeBinding || typeof safeBinding.documentId !== 'string' || !Number.isSafeInteger(safeBinding.revision) || typeof safeBinding.handle !== 'string' || safeBinding.handle !== effect.layer) return 'handle-invalid';
  const resolved = resolveAgentLayerHandleV1(document, safeBinding); if (!resolved.ok) return resolved.reason;
  const layer = findLayerById(document.layers, resolved.layerId); if (!layer) return 'handle-invalid';
  if (layer.locked) return 'target-locked'; return layer.type === 'raster' || layer.type === 'group' || layer.type === 'adjustment' ? layer : 'target-incompatible';
}

export function agentEffectAfterDocumentV1(before: Document, binding: AgentLayerBindingV1 | unknown, effect: AgentManageEffectV1): Document | AgentEffectMutationRejectionCodeV1 {
  if (effect.action === 'add' && effect.target === 'document') { const node = createAdjustmentNode(effect.op); node.params = { ...node.params, ...agentEffectParamsForNodeV1(effect) }; node.opacity = (effect.opacityBps ?? 10_000) / 10_000; return { ...before, layers: [...before.layers, createAdjustmentLayer({ name: 'Agent Effect', width: before.width, height: before.height, effects: [node] })] }; }
  const layer = agentEffectTargetLayerV1(before, binding, effect); if (typeof layer === 'string') return layer;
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

export function agentEffectPlannedDocumentIsValidV1(before: Document, after: Document): boolean {
  try { return after !== before && after.id === before.id && after.revision === before.revision; } catch { return false; }
}
