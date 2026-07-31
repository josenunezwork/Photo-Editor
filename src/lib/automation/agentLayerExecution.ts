import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { useEditorStore, type DocumentCommitWitness } from '@/state/editorStore';

import {
  buildAgentSetLayerPropertiesMutationPlanV1,
  type AgentLayerBindingV1,
  type AgentSetLayerPropertiesMutationPlanV1,
} from './agentDocumentGraph';
import { isExactAgentCommitWitnessV1 } from './agentCommitWitness';
import { AutomationExecutionUnavailableError, automationExecutionGate, type AutomationExecutionGate } from './executionGate';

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
  const layer = before.layers.find((candidate) => candidate.id === plan.layerId);
  if (!layer || !canApplyPlan(layer, plan)) return null;
  const nextLayer = layerAfterPlan(layer, plan);
  if (
    nextLayer.visible === layer.visible
    && nextLayer.opacity === layer.opacity
    && nextLayer.blendMode === layer.blendMode
  ) return before;

  // These fields cannot alter hierarchy/clipping invariants.  Keep the source
  // revision here: commitDocumentChange publishes exactly one new revision.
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

/** A failed commit witness must not hide a document/history publication. */
function publicationMayHaveOccurred(
  before: Document,
  historyBefore: ReturnType<typeof useEditorStore.getState>['history'],
): boolean {
  try {
    const state = useEditorStore.getState();
    return state.document !== before || state.history !== historyBefore;
  } catch {
    return true;
  }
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

  try {
    return await (options.gate ?? automationExecutionGate).runExclusive(() => {
      if (!executionIsActive(options)) return result('cancelled');
      const before = useEditorStore.getState().document;
      if (!before) return result('document-missing');
      if (before !== initial || (options.expectedDocument && before !== options.expectedDocument)) return result('document-changed');
      const plan = buildAgentSetLayerPropertiesMutationPlanV1(before, binding, properties);
      if (plan === null) return result('invalid-properties');
      if (!('layerId' in plan)) return resolutionResult(plan);
      const after = buildAfterDocument(before, plan);
      if (after === null) return result('semantic-constraint');
      if (after === before) return result('no-op');
      let historyBefore: ReturnType<typeof useEditorStore.getState>['history'] | undefined;
      try {
        if (!executionIsActive(options)) return result('cancelled');
        historyBefore = useEditorStore.getState().history;
        const witness = useEditorStore.getState().commitDocumentChange('Set Layer Properties', before, after);
        const state = useEditorStore.getState();
        if (!isExactAgentCommitWitnessV1({
          witness: witness as DocumentCommitWitness | null | undefined,
          before, after, historyBefore, published: state.document, historyAfter: state.history, label: 'Set Layer Properties',
        })) return result(publicationMayHaveOccurred(before, historyBefore) ? 'commit-state-uncertain' : 'commit-failed');
        return result('committed', frozenRecord({ documentId: before.id, revisionBefore: before.revision, revisionAfter: before.revision + 1 }));
      } catch { return result(!historyBefore || !publicationMayHaveOccurred(before, historyBefore) ? 'commit-failed' : 'commit-state-uncertain'); }
    }, { signal: options.signal });
  } catch (error) {
    if (!executionIsActive(options) || (error instanceof Error && error.name === 'AbortError')) return result('cancelled');
    return error instanceof AutomationExecutionUnavailableError ? result('lock-unavailable') : result('commit-failed');
  }
}
