import type { Document } from '@/model/Document';

import {
  deriveAgentProposalPreviewDocumentV1,
  type AgentProposalPreviewDocumentRejectionV1,
  type ProposalPreviewableRequestV1,
} from '@/lib/automation/agent/review/agentProposalPreviewDocument';

/**
 * Derives the exact prospective `Document` for a whole reviewed *plan* — the
 * staged after-state the operator is about to approve on the plan card, one
 * revision short of committing anything.
 *
 * It is the proposal mapper folded over an ordered list of previewable
 * requests, and it adds no rule of its own: every step passes through the same
 * closed parsers, binding/target/selection/no-op checks, and the same
 * canonical-after invariant exact publication applies. A read-only step
 * contributes nothing and is simply absent from the list the caller builds.
 *
 * Why a fold is sound here: the mapper's after-shape keeps the source
 * document's `id` and `revision` (`isCanonicalAgentDocumentAfter` requires
 * both), so a request bound to the source document binds identically to every
 * intermediate shape. The caller therefore builds every request once, against
 * the one observed document, and this module never rebinds anything.
 *
 * Like its sibling it is a derivation, not an execution: no store, no
 * executor, no gate, no receipt, no witness. A rejection is terminal for
 * display — it never means "run the plan to get a picture" — and it names the
 * step that refused so the caller can say which edit could not be shown.
 */

export type AgentPlanPreviewDocumentRejectionV1 =
  | AgentProposalPreviewDocumentRejectionV1
  /** The caller offered no mutating step: there is no after-state to stage. */
  | 'no-mutating-step'
  /** Every step derived, but the staged whole is the source document. */
  | 'no-op';

export type AgentPlanPreviewDocumentResultV1 =
  | Readonly<{
      code: 'derived';
      document: Document;
      /**
       * The union of every step's affected effect nodes. A union rather than a
       * source→final diff on purpose: a node added by one step and updated by
       * the next must be invalidated, and over-invalidating a cache is safe
       * where under-invalidating is not.
       */
      affectedEffectNodeIds: readonly string[];
      /** How many mutating steps the staged shape actually folded in. */
      stagedStepCount: number;
    }>
  | Readonly<{
      code: 'rejected';
      reason: AgentPlanPreviewDocumentRejectionV1;
      /** Index into the caller's request list; `-1` when no step refused. */
      stepIndex: number;
    }>;

function rejected(
  reason: AgentPlanPreviewDocumentRejectionV1,
  stepIndex: number,
): AgentPlanPreviewDocumentResultV1 {
  return Object.freeze({ code: 'rejected' as const, reason, stepIndex });
}

/**
 * Folds the ordered mutating steps of one admitted plan into a single staged
 * `Document`. The list must already be in plan order and must contain every
 * mutating step: a partial list would show the operator fewer edits than the
 * approval grants, which is why the caller refuses to build one at all.
 */
export function deriveAgentPlanPreviewDocumentV1(
  sourceDocument: Document,
  requests: readonly ProposalPreviewableRequestV1[],
): AgentPlanPreviewDocumentResultV1 {
  if (requests.length === 0) return rejected('no-mutating-step', -1);
  const affected = new Set<string>();
  let staged = sourceDocument;
  for (let index = 0; index < requests.length; index += 1) {
    const step = deriveAgentProposalPreviewDocumentV1(staged, requests[index]!);
    if (step.code !== 'derived') return rejected(step.reason, index);
    for (const nodeId of step.affectedEffectNodeIds) affected.add(nodeId);
    staged = step.document;
  }
  // Each step already refuses its own no-op, so this can only fire if a later
  // step exactly undid an earlier one. Showing "the canvas is the plan" over
  // pixels identical to the committed document would be a lie by omission.
  if (staged === sourceDocument) return rejected('no-op', -1);
  return Object.freeze({
    code: 'derived' as const,
    document: staged,
    affectedEffectNodeIds: Object.freeze([...affected]),
    stagedStepCount: requests.length,
  });
}
