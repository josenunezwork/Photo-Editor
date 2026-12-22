import {
  AGENT_CONVERSATION_VERSION,
  type AgentConversationInputV1,
  type AgentConversationStepV1,
} from '@/lib/automation/agent/run/agentConversation';
import {
  proposalConsumesMutationV1,
  type AgentProposalV1,
} from '@/lib/automation/agent/agentRunProtocol';
import type { ProposalPreviewableRequestV1 } from '@/automationRuntime/proposalPreviewCoordinator';
import type { Document as EditorDocument } from '@/model/Document';
import type { AgentProposalParameterDelta } from '@/ui/automation/agentRun/agentProposalHumanization';
import {
  PROPOSAL_TARGETING_KEYS,
  agentAdjustmentProposalTitle,
  agentProposalParameterLabel,
  agentProposalScalarValue,
  humanizeAgentCode as humanize,
} from '@/ui/automation/agentRun/agentProposalHumanization';

import type { ProposalReviewDetails } from '@/ui/automation/agentRun/workspace/types';

/**
 * Provider proposals are parsed into bounded, own-data structures. Read their
 * arrays and records through descriptors anyway: proposal review must not rely
 * on an inherited method or invoke a value accessor while it is only rendering
 * an approval summary.
 */
function reviewedOwnDataValue(record: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(record, key);
  return descriptor && descriptor.enumerable && 'value' in descriptor
    ? descriptor.value
    : undefined;
}

function reviewedArrayLength(value: readonly unknown[]): number {
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  return descriptor &&
    'value' in descriptor &&
    typeof descriptor.value === 'number'
    ? Math.min(descriptor.value, 32)
    : 0;
}

function reviewedValue(value: unknown): string {
  if (value === null) return 'none';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean')
    return String(value);
  if (Array.isArray(value)) {
    let rendered = '';
    const length = reviewedArrayLength(value);
    for (let index = 0; index < length; index += 1) {
      if (index > 0) rendered += ', ';
      rendered += reviewedValue(reviewedOwnDataValue(value, String(index)));
    }
    return `[${rendered}]`;
  }
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{ ${Object.keys(record)
      .sort()
      .map(
        (key) => `${key}: ${reviewedValue(reviewedOwnDataValue(record, key))}`,
      )
      .join(', ')} }`;
  }
  return 'unavailable';
}

function reviewedArgumentValue(key: string, value: unknown): string {
  if (
    value === null ||
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  )
    return agentProposalScalarValue(key, value);
  if (
    key === 'params' &&
    value &&
    typeof value === 'object' &&
    !Array.isArray(value)
  ) {
    return Object.keys(value as Record<string, unknown>)
      .sort()
      .map(
        (parameter) =>
          `${humanize(parameter)}: ${reviewedValue(reviewedOwnDataValue(value, parameter))}`,
      )
      .join('; ');
  }
  if (key === 'steps' && Array.isArray(value)) {
    let rendered = '';
    const length = reviewedArrayLength(value);
    for (let index = 0; index < length; index += 1) {
      const step = reviewedOwnDataValue(value, String(index));
      const action =
        step &&
        typeof step === 'object' &&
        typeof reviewedOwnDataValue(step, 'action') === 'string'
          ? humanize(reviewedOwnDataValue(step, 'action') as string)
          : 'validated action';
      if (index > 0) rendered += '; ';
      rendered += `Step ${index + 1}: ${action}`;
    }
    return rendered;
  }
  return reviewedValue(value);
}

export function proposalReviewDetails(
  proposal: AgentProposalV1,
  document: EditorDocument | null,
): ProposalReviewDetails | null {
  if (proposal.kind !== 'tool-call' || !proposalConsumesMutationV1(proposal))
    return null;
  const args = proposal.args;
  const layer = typeof args.layer === 'string' ? args.layer : null;
  const layerOrdinal = layer && /^layer-([1-9][0-9]{0,2})$/.exec(layer);
  const targetLayer =
    layerOrdinal && document
      ? document.layers[Number(layerOrdinal[1]) - 1]
      : null;
  const target = targetLayer
    ? `${document?.activeLayerId === targetLayer.id ? 'Active layer' : `Layer ${layerOrdinal?.[1]}`} “${targetLayer.name}”`
    : layer
      ? `Observed layer ${layerOrdinal?.[1] ?? ''}`.trim()
      : args.target === 'layer'
        ? 'Active layer'
        : proposal.tool === 'gimpshop.manage_selection'
          ? 'Document selection'
          : proposal.tool === 'gimpshop.resize_canvas'
            ? 'Document canvas'
            : proposal.tool === 'gimpshop.add_text_layer'
              ? 'Document layer stack'
              : 'Current document';
  const operationRaw =
    typeof args.action === 'string'
      ? args.action
      : typeof args.operation === 'string'
        ? args.operation
        : typeof args.op === 'string'
          ? args.op
          : proposal.tool === 'gimpshop.apply_recipe'
            ? 'apply validated recipe'
            : proposal.tool === 'gimpshop.revert_last_agent_change'
              ? 'revert last Agent Run edit'
              : humanize(proposal.tool);
  const titleByTool: Partial<
    Record<Extract<AgentProposalV1, { kind: 'tool-call' }>['tool'], string>
  > = {
    'gimpshop.set_layer_properties': 'Change Layer Properties',
    'gimpshop.add_adjustment': 'Add Non-destructive Adjustment',
    'gimpshop.transform_layer': 'Transform Active Layer',
    'gimpshop.transform_raster_layer': 'Flip Active Raster Layer',
    'gimpshop.resize_canvas': 'Resize Canvas',
    'gimpshop.apply_portable_look': 'Apply Portable Look',
    'gimpshop.add_text_layer': 'Add Text Layer',
    'gimpshop.manage_effect': 'Manage Non-destructive Effect',
    'gimpshop.manage_selection': 'Change Selection',
    'gimpshop.manage_layer_stack': 'Change Layer Stack',
    'gimpshop.apply_recipe': 'Apply Closed Recipe',
    'gimpshop.revert_last_agent_change': 'Revert Last Agent Run Edit',
  };
  const adjustmentTitle =
    proposal.tool === 'gimpshop.add_adjustment'
      ? agentAdjustmentProposalTitle(reviewedOwnDataValue(args, 'op'))
      : null;
  const values = Object.keys(args)
    .sort()
    .filter((key) => !PROPOSAL_TARGETING_KEYS.has(key))
    .map((key) =>
      Object.freeze({
        label: agentProposalParameterLabel(key),
        value: reviewedArgumentValue(key, args[key]),
      }),
    );
  return Object.freeze({
    title: adjustmentTitle ?? titleByTool[proposal.tool] ?? 'Apply Reviewed Local Edit',
    target,
    operation: humanize(operationRaw),
    values: Object.freeze(values),
  });
}

/**
 * Validated scalar values from an already-parsed proposal, as the diff
 * viewer's caption model. The viewer humanizes each entry with the exact
 * proposal-review-card rules; targeting keys never become caption lines and
 * non-scalar values are dropped rather than rendered.
 */
export function proposalParameterDeltas(
  proposal: AgentProposalV1,
): readonly AgentProposalParameterDelta[] {
  if (proposal.kind !== 'tool-call') return Object.freeze([]);
  const args = proposal.args;
  const deltas: AgentProposalParameterDelta[] = [];
  const pushScalar = (parameter: string, value: unknown) => {
    if (
      value === null ||
      typeof value === 'string' ||
      typeof value === 'number' ||
      typeof value === 'boolean'
    )
      deltas.push(Object.freeze({ parameter, afterValue: value }));
  };
  for (const key of Object.keys(args).sort()) {
    if (PROPOSAL_TARGETING_KEYS.has(key)) continue;
    const value = reviewedOwnDataValue(args, key);
    if (
      key === 'params' &&
      value &&
      typeof value === 'object' &&
      !Array.isArray(value)
    ) {
      for (const parameter of Object.keys(
        value as Record<string, unknown>,
      ).sort())
        pushScalar(parameter, reviewedOwnDataValue(value, parameter));
      continue;
    }
    pushScalar(key, value);
  }
  return Object.freeze(deltas.slice(0, 16));
}

/**
 * Maps a reviewed proposal onto the preview coordinator's closed previewable
 * request families with the same local bindings the checked executors use.
 * Every other family returns null, which removes the Preview affordance.
 */
export function proposalPreviewableRequest(
  proposal: AgentProposalV1,
  document: EditorDocument,
): ProposalPreviewableRequestV1 | null {
  if (proposal.kind !== 'tool-call') return null;
  const revision = document.revision;
  const layer =
    typeof proposal.args.layer === 'string' ? proposal.args.layer : '';
  if (proposal.tool === 'gimpshop.manage_effect')
    return Object.freeze({
      family: 'manage-effect' as const,
      documentBinding: { documentId: document.id, revision },
      layerBinding: { documentId: document.id, handle: layer, revision },
      proposal: proposal.args,
    });
  if (proposal.tool === 'gimpshop.add_adjustment')
    return Object.freeze({
      family: 'add-adjustment' as const,
      documentBinding: { documentId: document.id, revision },
      layerBinding: layer
        ? { documentId: document.id, handle: layer, revision }
        : null,
      proposal: proposal.args,
    });
  if (proposal.tool === 'gimpshop.set_layer_properties')
    return Object.freeze({
      family: 'set-layer-properties' as const,
      layerBinding: { documentId: document.id, handle: layer, revision },
      proposal: proposal.args,
    });
  return null;
}

function proposalConversationStep(
  proposal: AgentProposalV1,
): AgentConversationStepV1 {
  if (proposal.kind === 'local-region-review')
    return {
      kind: 'local-region-review',
      predictedEffect: 'open-local-region-review',
      reviewReason: 'human-region-choice-required',
    };
  if (proposal.kind !== 'tool-call')
    return {
      kind: 'inspect',
      predictedEffect: 'inspect-current-document',
      reviewReason: 'no-document-change',
    };
  if (
    proposal.tool === 'gimpshop.manage_effect' ||
    proposal.tool === 'gimpshop.apply_recipe'
  )
    return {
      kind: 'effect',
      predictedEffect: 'add-or-change-effect',
      reviewReason: 'one-reversible-local-edit',
    };
  if (proposal.tool === 'gimpshop.transform_raster_layer')
    return {
      kind: 'transform',
      predictedEffect: 'transform-active-layer',
      reviewReason: 'one-reversible-local-edit',
    };
  if (proposal.tool === 'gimpshop.manage_selection')
    return {
      kind: 'selection',
      predictedEffect: 'change-selection',
      reviewReason: 'one-reversible-local-edit',
    };
  if (proposal.tool === 'gimpshop.manage_layer_stack')
    return {
      kind: 'layer-stack',
      predictedEffect: 'change-layer-order',
      reviewReason: 'one-reversible-local-edit',
    };
  return proposalConsumesMutationV1(proposal)
    ? {
        kind: 'adjust',
        predictedEffect: 'change-active-layer',
        reviewReason: 'one-reversible-local-edit',
      }
    : {
        kind: 'inspect',
        predictedEffect: 'inspect-current-document',
        reviewReason: 'no-document-change',
      };
}

export function proposalConversation(
  goal: string,
  proposal: AgentProposalV1,
  agentIntent: string | null,
): AgentConversationInputV1 {
  const conversation: AgentConversationInputV1 = {
    version: AGENT_CONVERSATION_VERSION,
    goal: goal.slice(0, 800),
    state: {
      phase: 'proposal-review',
      hydrated: false,
      actions: {
        approve: true,
        revise: true,
        stop: true,
        keepResult: false,
        revert: false,
        undo: false,
        continueFreshSegment: false,
      },
    },
    proposal: [proposalConversationStep(proposal)],
    milestone: null,
    receipt: { status: 'pending', mutationCount: 0, undoAvailable: false },
    capabilityGap: null,
    lintHints: [],
    agentIntent,
  };
  return Object.freeze(conversation);
}
