import { createAdjustmentNode } from '@/engine/ops/registry';
import type { Document } from '@/model/Document';
import { createAdjustmentLayer, findLayerById, type Layer } from '@/model/Layer';

import {
  agentAdjustmentParamsForNodeV1,
  type AgentAddAdjustmentV1,
  type AgentAdjustmentDocumentBindingV1,
} from '@/lib/automation/agent/agentAdjustment';
import { resolveAgentLayerHandleV1, type AgentLayerBindingV1 } from '@/lib/automation/agent/agentDocumentGraph';

/**
 * The store-free `add-adjustment` after-shape, extracted verbatim from
 * `agentAdjustmentExecution.ts` so the checked executor and the review-time
 * canvas preview derive the same `Document` from the same parsed proposal.
 *
 * The binding validators deliberately stay separate from the effect family's:
 * that one checks own names as well as enumerable keys, this one has its own
 * descriptor shape, and merging them could retarget hostile or stale input.
 */

/** The closed rejection subset these mutation helpers can return. */
export const AGENT_ADJUSTMENT_MUTATION_REJECTION_CODES = [
  'document-missing',
  'document-changed',
  'revision-changed',
  'handle-invalid',
  'target-locked',
  'target-incompatible',
] as const;

export type AgentAdjustmentMutationRejectionCodeV1 = typeof AGENT_ADJUSTMENT_MUTATION_REJECTION_CODES[number];

function frozen<T extends object>(properties: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), properties)) as Readonly<T>;
}

export function agentAdjustmentResolvedDocumentBindingV1(document: Document, binding: AgentAdjustmentDocumentBindingV1 | unknown): AgentAdjustmentMutationRejectionCodeV1 | null {
  try {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return 'document-changed';
    const source = binding as Record<string, unknown>;
    const prototype = Object.getPrototypeOf(source);
    if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(source).length !== 0) return 'document-changed';
    const keys = Object.keys(source);
    if (keys.length !== 2 || !keys.includes('documentId') || !keys.includes('revision')) return 'document-changed';
    const documentId = Object.getOwnPropertyDescriptor(source, 'documentId');
    const revision = Object.getOwnPropertyDescriptor(source, 'revision');
    if (!documentId || !revision || !('value' in documentId) || !('value' in revision)) return 'document-changed';
    if (typeof documentId.value !== 'string' || documentId.value !== document.id) return 'document-changed';
    if (!Number.isSafeInteger(revision.value) || revision.value !== document.revision) return 'revision-changed';
    return null;
  } catch {
    return 'document-changed';
  }
}

export function agentAdjustmentLayerBindingForHandleV1(binding: AgentLayerBindingV1 | unknown, handle: string): Readonly<{ documentId: unknown; revision: unknown; handle: string }> | null {
  try {
    if (!binding || typeof binding !== 'object' || Array.isArray(binding)) return null;
    const source = binding as Record<string, unknown>;
    const prototype = Object.getPrototypeOf(source);
    if (prototype !== Object.prototype && prototype !== null || Object.getOwnPropertySymbols(source).length !== 0) return null;
    const keys = Object.keys(source);
    if (keys.length !== 3 || !keys.every((key) => ['documentId', 'revision', 'handle'].includes(key))) return null;
    const documentId = Object.getOwnPropertyDescriptor(source, 'documentId');
    const revision = Object.getOwnPropertyDescriptor(source, 'revision');
    const layer = Object.getOwnPropertyDescriptor(source, 'handle');
    if (!documentId || !revision || !layer || !('value' in documentId) || !('value' in revision) || !('value' in layer)) return null;
    // The opaque graph binding is authoritative. Never substitute a tool-call
    // handle here: doing so could retarget a stale or mismatched action.
    if (typeof layer.value !== 'string' || layer.value !== handle) return null;
    return frozen({ documentId: documentId.value, revision: revision.value, handle: layer.value });
  } catch {
    return null;
  }
}

export function agentAdjustmentTargetLayerV1(document: Document, binding: AgentLayerBindingV1 | unknown, adjustment: AgentAddAdjustmentV1): Layer | AgentAdjustmentMutationRejectionCodeV1 {
  if (adjustment.target !== 'layer') return 'target-incompatible';
  const safeBinding = agentAdjustmentLayerBindingForHandleV1(binding, adjustment.layer!);
  if (!safeBinding) return 'handle-invalid';
  const resolved = resolveAgentLayerHandleV1(document, safeBinding);
  if (!resolved.ok) return resolved.reason;
  const layer = findLayerById(document.layers, resolved.layerId);
  if (!layer) return 'handle-invalid';
  if (layer.locked) return 'target-locked';
  // Adjustment layers already model document/backdrop behavior; a V1 layer
  // target is only an opaque raster/group effect-stack target.
  if (layer.type !== 'raster' && layer.type !== 'group') return 'target-incompatible';
  return layer;
}

export function agentAdjustmentAfterDocumentV1(document: Document, binding: AgentLayerBindingV1 | unknown, adjustment: AgentAddAdjustmentV1): Document | AgentAdjustmentMutationRejectionCodeV1 {
  const node = createAdjustmentNode(adjustment.op);
  node.params = { ...node.params, ...agentAdjustmentParamsForNodeV1(adjustment) };
  node.opacity = (adjustment.opacityBps ?? 10_000) / 10_000;
  if (adjustment.target === 'document') {
    const layer = createAdjustmentLayer({
      name: 'Agent ' + adjustment.op,
      width: document.width,
      height: document.height,
      effects: [node],
    });
    // The exact executor owns the single revision bump. Adding a fresh
    // root adjustment cannot invalidate parentage/clipping of existing layers.
    return { ...document, layers: [...document.layers, layer] };
  }
  const target = agentAdjustmentTargetLayerV1(document, binding, adjustment);
  if (typeof target === 'string') return target;
  return {
    ...document,
    layers: document.layers.map((layer) => layer.id === target.id ? { ...layer, effects: [...layer.effects, node] } : layer),
  };
}
