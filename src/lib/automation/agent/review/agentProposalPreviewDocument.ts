import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Document } from '@/model/Document';

import { parseAgentAddAdjustmentV1 } from '@/lib/automation/agent/agentAdjustment';
import {
  buildAgentSetLayerPropertiesMutationPlanV1,
  parseAgentSetLayerPropertiesV1,
  type AgentSetLayerPropertiesMutationPlanV1,
} from '@/lib/automation/agent/agentDocumentGraph';
import { parseAgentManageEffectV1 } from '@/lib/automation/agent/agentEffect';
import { isCanonicalAgentDocumentAfter } from '@/lib/automation/agent/execution/agentCanonicalDocumentAfter';
import {
  agentAdjustmentAfterDocumentV1,
  agentAdjustmentResolvedDocumentBindingV1,
  agentAdjustmentTargetLayerV1,
} from '@/lib/automation/agent/layer/agentAdjustmentDocumentMutation';
import {
  agentEffectAfterDocumentV1,
  agentEffectDocumentBindingFailureV1,
  agentEffectPlannedDocumentIsValidV1,
} from '@/lib/automation/agent/layer/agentEffectDocumentMutation';
import { agentLayerPropertiesAfterDocumentV1 } from '@/lib/automation/agent/layer/agentLayerPropertiesDocumentMutation';

/**
 * Derives the exact prospective `Document` for a reviewed, previewable
 * proposal — the same object the checked executor would publish, one revision
 * short of committing it.
 *
 * This is a derivation, not an execution. The module reaches no store, no
 * executor, no execution gate, no transient branch, no receipt, and no witness;
 * a semantic rejection here is terminal for display and never means "run the
 * executor instead to get a picture". Every shape it returns has already passed
 * the same canonical-after invariant exact publication applies, so a frame the
 * commit path would refuse is never shown as "the exact proposal".
 */

/** The closed non-destructive proposal families a preview may render. */
export const PROPOSAL_PREVIEWABLE_FAMILIES = [
  'manage-effect',
  'add-adjustment',
  'set-layer-properties',
] as const;
export type ProposalPreviewableFamilyV1 = typeof PROPOSAL_PREVIEWABLE_FAMILIES[number];

/** A preview request narrowed to the closed previewable families. */
export type ProposalPreviewableRequestV1 =
  | Readonly<{ family: 'manage-effect'; documentBinding: unknown; layerBinding?: unknown; proposal: unknown }>
  | Readonly<{ family: 'add-adjustment'; documentBinding: unknown; layerBinding?: unknown; proposal: unknown }>
  | Readonly<{ family: 'set-layer-properties'; layerBinding: unknown; proposal: unknown }>;

export type AgentProposalPreviewDocumentRejectionV1 =
  | 'invalid-effect'
  | 'invalid-adjustment'
  | 'invalid-properties'
  | 'document-changed'
  | 'revision-changed'
  | 'handle-invalid'
  | 'target-locked'
  | 'target-incompatible'
  | 'selection-active'
  | 'semantic-constraint'
  | 'after-invalid'
  | 'no-op';

export type AgentProposalPreviewDocumentResultV1 =
  | Readonly<{
      code: 'derived';
      family: ProposalPreviewableFamilyV1;
      document: Document;
      /**
       * Every effect node whose presence or semantics differ from the source:
       * fresh nodes for `add`, the reused id for update/toggle, and the
       * departing id for remove. Same-id-different-semantics is exactly why a
       * cache invalidation cannot be limited to newly minted ids.
       */
      affectedEffectNodeIds: readonly string[];
    }>
  | Readonly<{ code: 'rejected'; reason: AgentProposalPreviewDocumentRejectionV1 }>;

function derived(
  family: ProposalPreviewableFamilyV1,
  document: Document,
  affectedEffectNodeIds: readonly string[],
): AgentProposalPreviewDocumentResultV1 {
  return Object.freeze({ code: 'derived' as const, family, document, affectedEffectNodeIds: Object.freeze([...affectedEffectNodeIds]) });
}

function rejected(reason: AgentProposalPreviewDocumentRejectionV1): AgentProposalPreviewDocumentResultV1 {
  return Object.freeze({ code: 'rejected' as const, reason });
}

/**
 * The mutation helpers publish their executors' code vocabulary. `document-missing`
 * cannot occur here (the caller already holds the source document), and the
 * honest presentation for it is still "this is not the document you bound".
 */
function rejectionForMutationCode(code: string): AgentProposalPreviewDocumentRejectionV1 {
  switch (code) {
    case 'revision-changed': return 'revision-changed';
    case 'handle-invalid': return 'handle-invalid';
    case 'target-locked': return 'target-locked';
    case 'target-incompatible': return 'target-incompatible';
    case 'no-op': return 'no-op';
    default: return 'document-changed';
  }
}

function collectEffectNodes(document: Document): Map<string, AdjustmentNode> {
  const nodes = new Map<string, AdjustmentNode>();
  for (const layer of document.layers) {
    const effects = layer.effects;
    if (!Array.isArray(effects)) continue;
    for (const node of effects) {
      if (node && typeof node.id === 'string') nodes.set(node.id, node);
    }
  }
  return nodes;
}

/**
 * Derives affectedness from the two shapes rather than from the family's
 * vocabulary: an id present in only one document, or present in both with a
 * different node object, is affected. That keeps the invalidation set honest
 * for add, update, toggle, and remove without a per-action table to drift.
 */
function affectedEffectNodeIds(before: Document, after: Document): readonly string[] {
  const beforeNodes = collectEffectNodes(before);
  const afterNodes = collectEffectNodes(after);
  const affected: string[] = [];
  for (const [id, node] of afterNodes) {
    if (beforeNodes.get(id) !== node) affected.push(id);
  }
  for (const id of beforeNodes.keys()) {
    if (!afterNodes.has(id)) affected.push(id);
  }
  return affected;
}

function finish(
  family: ProposalPreviewableFamilyV1,
  before: Document,
  after: Document,
): AgentProposalPreviewDocumentResultV1 {
  if (!isCanonicalAgentDocumentAfter(before, after)) return rejected('after-invalid');
  return derived(family, after, affectedEffectNodeIds(before, after));
}

function deriveManageEffect(
  sourceDocument: Document,
  request: Extract<ProposalPreviewableRequestV1, { family: 'manage-effect' }>,
): AgentProposalPreviewDocumentResultV1 {
  const effect = parseAgentManageEffectV1(request.proposal);
  if (!effect) return rejected('invalid-effect');
  const bindingFailure = agentEffectDocumentBindingFailureV1(sourceDocument, request.documentBinding);
  if (bindingFailure) return rejected(rejectionForMutationCode(bindingFailure));
  // The executor refuses a live selection at its final commit fence, because a
  // nominal document/layer effect would silently change scope with it.
  if (sourceDocument.selection !== null) return rejected('selection-active');
  const after = agentEffectAfterDocumentV1(sourceDocument, request.layerBinding, effect);
  if (typeof after === 'string') return rejected(rejectionForMutationCode(after));
  if (!agentEffectPlannedDocumentIsValidV1(sourceDocument, after)) return rejected('no-op');
  return finish('manage-effect', sourceDocument, after);
}

function deriveAddAdjustment(
  sourceDocument: Document,
  request: Extract<ProposalPreviewableRequestV1, { family: 'add-adjustment' }>,
): AgentProposalPreviewDocumentResultV1 {
  const adjustment = parseAgentAddAdjustmentV1(request.proposal);
  if (!adjustment) return rejected('invalid-adjustment');
  const bindingFailure = agentAdjustmentResolvedDocumentBindingV1(sourceDocument, request.documentBinding);
  if (bindingFailure) return rejected(rejectionForMutationCode(bindingFailure));
  // The executor preflights the layer target before entering the exact command,
  // so a locked or incompatible target outranks the selection refusal below.
  if (adjustment.target === 'layer') {
    const preflight = agentAdjustmentTargetLayerV1(sourceDocument, request.layerBinding, adjustment);
    if (typeof preflight === 'string') return rejected(rejectionForMutationCode(preflight));
  }
  if (sourceDocument.selection !== null) return rejected('selection-active');
  const after = agentAdjustmentAfterDocumentV1(sourceDocument, request.layerBinding, adjustment);
  if (typeof after === 'string') return rejected(rejectionForMutationCode(after));
  if (after === sourceDocument) return rejected('no-op');
  return finish('add-adjustment', sourceDocument, after);
}

function deriveSetLayerProperties(
  sourceDocument: Document,
  request: Extract<ProposalPreviewableRequestV1, { family: 'set-layer-properties' }>,
): AgentProposalPreviewDocumentResultV1 {
  const plan = buildAgentSetLayerPropertiesMutationPlanV1(sourceDocument, request.layerBinding, request.proposal);
  if (plan === null) return rejected('invalid-properties');
  if (!('layerId' in plan)) return rejected(rejectionForMutationCode(plan.reason));
  if (!parseAgentSetLayerPropertiesV1(request.proposal)) return rejected('invalid-properties');
  const after = agentLayerPropertiesAfterDocumentV1(sourceDocument, plan as AgentSetLayerPropertiesMutationPlanV1);
  // The helper's `null` is the executor's `semantic-constraint`; its returning
  // the source object unchanged is the exact executor's `no-op`.
  if (after === null) return rejected('semantic-constraint');
  if (after === sourceDocument) return rejected('no-op');
  return finish('set-layer-properties', sourceDocument, after);
}

/**
 * The one dispatcher. It repeats each family's strict parser and its
 * binding/target/selection/no-op rules exactly as that family's executor does,
 * then calls only the shared after-shape builder. It never hand-constructs a
 * node or layer, never moves `activeLayerId`, and never invents a refusal a
 * family's executor does not make.
 */
export function deriveAgentProposalPreviewDocumentV1(
  sourceDocument: Document,
  request: ProposalPreviewableRequestV1,
): AgentProposalPreviewDocumentResultV1 {
  try {
    switch (request.family) {
      case 'manage-effect': return deriveManageEffect(sourceDocument, request);
      case 'add-adjustment': return deriveAddAdjustment(sourceDocument, request);
      case 'set-layer-properties': return deriveSetLayerProperties(sourceDocument, request);
      default: return rejected('after-invalid');
    }
  } catch {
    // Hostile getters, poisoned prototypes, and exotic proxies fail closed
    // through the validators above; anything that still throws is not shown.
    return rejected('after-invalid');
  }
}
