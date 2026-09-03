import type { Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

import {
  buildAgentSetLayerPropertiesMutationPlanV1,
  parseAgentSetLayerPropertiesV1,
  type AgentLayerBindingV1,
  type AgentSetLayerPropertiesMutationPlanV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import { type AutomationExecutionGate } from '@/lib/automation/recipe/executionGate';
import { executeExactAgentDocumentCommand, type ExactAgentPublication } from '@/lib/automation/agent/execution/agentExactStoreCommand';
import { createExactHistoryRecipeMintWitnessV1 } from '@/lib/automation/recipe/historyRecipeMintWitness';

/** The deliberately small, closed result surface for a local layer-property edit. */
export const AGENT_LAYER_EXECUTION_CODES = [
  'committed',
  'document-missing',
  'document-changed',
  'revision-changed',
  'handle-invalid',
  'invalid-properties',
  'semantic-constraint',
  'no-op',
  'commit-failed',
  'commit-state-uncertain',
  'lock-unavailable',
  'cancelled',
] as const;

export type AgentLayerExecutionCode = typeof AGENT_LAYER_EXECUTION_CODES[number];

/** No local layer identifier is ever included in this provider-returnable receipt. */
export interface AgentLayerExecutionReceiptV1 {
  readonly documentId: string;
  readonly revisionBefore: number;
  readonly revisionAfter: number;
}

export interface AgentLayerExecutionResultV1 {
  readonly code: AgentLayerExecutionCode;
  readonly receipt?: AgentLayerExecutionReceiptV1;
}

export interface ExecuteAgentSetLayerPropertiesOptionsV1 {
  readonly expectedDocument?: Document;
  readonly gate?: AutomationExecutionGate;
  readonly signal?: AbortSignal;
  readonly assertActive?: () => boolean;
  readonly onExactPublication?: (publication: ExactAgentPublication) => void;
}

type ResolutionFailure = Exclude<ReturnType<typeof buildAgentSetLayerPropertiesMutationPlanV1>, AgentSetLayerPropertiesMutationPlanV1 | null>;

function frozenRecord<T extends object>(properties: T): Readonly<T> {
  return Object.freeze(Object.assign(Object.create(null), properties)) as Readonly<T>;
}

function result(code: AgentLayerExecutionCode, receipt?: AgentLayerExecutionReceiptV1): AgentLayerExecutionResultV1 {
  return frozenRecord({ code, ...(receipt ? { receipt } : {}) });
}

function resolutionResult(value: ResolutionFailure): AgentLayerExecutionResultV1 {
  return result(value.reason);
}

function layerAfterPlan(layer: Layer, plan: AgentSetLayerPropertiesMutationPlanV1): Layer {
  return {
    ...layer,
    ...(plan.visible !== undefined ? { visible: plan.visible } : {}),
    ...(plan.opacity !== undefined ? { opacity: plan.opacity } : {}),
    ...(plan.blendMode !== undefined ? { blendMode: plan.blendMode } : {}),
  };
}

function canApplyPlan(layer: Layer, plan: AgentSetLayerPropertiesMutationPlanV1): boolean {
  if (plan.blendMode === undefined) return true;
  return layer.type !== 'adjustment' && !(plan.blendMode === 'pass-through' && layer.type !== 'group');
}

function buildAfterDocument(before: Document, plan: AgentSetLayerPropertiesMutationPlanV1): Document | null {
  const layer = findLayerById(before.layers, plan.layerId);
  if (!layer || !canApplyPlan(layer, plan)) return null;
  const nextLayer = layerAfterPlan(layer, plan);
  if (
    nextLayer.visible === layer.visible
    && nextLayer.opacity === layer.opacity
    && nextLayer.blendMode === layer.blendMode
  ) return before;

  // These fields cannot alter hierarchy/clipping invariants.  Keep the source
  // The exact executor publishes exactly one new revision.
  return { ...before, layers: before.layers.map((candidate) => candidate.id === layer.id ? nextLayer : candidate) };
}

/**
 * Executes the opaque-handle `gimpshop.set_layer_properties` primitive locally.
 * The provider DTO is parsed and resolved twice; the second resolution is the
 * exact state used to build and commit the single reversible document command.
 */
function executionIsActive(options: ExecuteAgentSetLayerPropertiesOptionsV1): boolean {
  try { return options.signal?.aborted !== true && options.assertActive?.() !== false; } catch { return false; }
}

export async function executeAgentSetLayerPropertiesV1(
  binding: AgentLayerBindingV1 | unknown,
  properties: unknown,
  options: ExecuteAgentSetLayerPropertiesOptionsV1 = {},
): Promise<AgentLayerExecutionResultV1> {
  if (!executionIsActive(options)) return result('cancelled');
  const initial = useEditorStore.getState().document;
  if (!initial) return result('document-missing');
  if (options.expectedDocument && initial !== options.expectedDocument) return result('document-changed');

  // Validate once before doing any local work.  The fresh pass below remains
  // authoritative because callers/subscribers may have changed editor state.
  const initialPlan = buildAgentSetLayerPropertiesMutationPlanV1(initial, binding, properties);
  if (initialPlan === null) return result('invalid-properties');
  if (!('layerId' in initialPlan)) return resolutionResult(initialPlan);
  const exactProperties = parseAgentSetLayerPropertiesV1(properties);
  if (!exactProperties) return result('invalid-properties');

  const exact = await executeExactAgentDocumentCommand<AgentLayerExecutionReceiptV1, AgentLayerExecutionCode>({
    expectedDocument: initial,
    label: 'Set Layer Properties',
    gate: options.gate,
    signal: options.signal,
    assertActive: options.assertActive,
    onExactPublication: options.onExactPublication,
    historyRecipeMintWitness: createExactHistoryRecipeMintWitnessV1({ type: 'minted-layer-property', ...(exactProperties.visible !== undefined ? { visible: exactProperties.visible } : {}), ...(exactProperties.opacityBps !== undefined ? { opacityBps: exactProperties.opacityBps } : {}), ...(exactProperties.blendMode !== undefined ? { blendMode: exactProperties.blendMode } : {}) }, { parentRecipeDigest: null, parentRecipeId: null, producer: 'agent-layer-properties', stepIndex: null }, initial),
    rejectionCodes: ['invalid-properties', 'revision-changed', 'handle-invalid', 'semantic-constraint'] as const,
    build: (before) => {
      const plan = buildAgentSetLayerPropertiesMutationPlanV1(before, binding, properties);
      if (plan === null) return { ok: false, code: 'invalid-properties' };
      if (!('layerId' in plan)) return { ok: false, code: plan.reason };
      const after = buildAfterDocument(before, plan);
      if (after === null) return { ok: false, code: 'semantic-constraint' };
      return { ok: true, after, receipt: { documentId: before.id, revisionBefore: before.revision, revisionAfter: before.revision + 1 } };
    },
  });
  return result(exact.code === 'plan-rejected' ? 'commit-failed' : exact.code, exact.receipt);
}
