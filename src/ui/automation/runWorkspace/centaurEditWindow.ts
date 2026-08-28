import type { Document as EditorDocument } from '@/model/Document';
import type { AgentProposalV1 } from '@/lib/automation/agent/agentRunProtocol';

import type { AgentRunStage } from './types';

export type CentaurCapabilityGapReasonV1 = Extract<
  AgentProposalV1,
  { readonly kind: 'capability-gap' }
>['reasonCode'];

export interface CentaurEditWindowV1 {
  readonly runId: string;
  readonly documentId: string;
  readonly checkpointEpoch: number;
  /** Immutable witness boundary for the eventual human-step journal row. */
  readonly startedAtRevision: number;
  /** Moving monotonic fence for the next in-window publication. */
  readonly openedAtRevision: number;
  /** Exact in-memory identity. Never serialized or sent to a provider. */
  readonly openedAtDocument: EditorDocument;
  readonly humanSteps: number;
}

export interface OpenCentaurEditWindowInputV1 {
  readonly runId: string;
  readonly checkpointEpoch: number;
  readonly document: EditorDocument;
}

export interface CentaurEditWindowContextV1 {
  readonly stage: AgentRunStage;
  readonly runId: string | null;
  readonly checkpointEpoch: number;
}

export type CentaurDocumentChangeVerdictV1 =
  | 'not-in-window'
  | 'reanchor'
  | 'void-run';

/**
 * Constructs local window state without opening UI or granting authority.
 * The future caller remains responsible for requiring ADR 0066's explicit
 * human gesture before retaining this value.
 */
export function openCentaurEditWindowV1({
  runId,
  checkpointEpoch,
  document,
}: OpenCentaurEditWindowInputV1): CentaurEditWindowV1 {
  return Object.freeze({
    runId,
    documentId: document.id,
    checkpointEpoch,
    startedAtRevision: document.revision,
    openedAtRevision: document.revision,
    openedAtDocument: document,
    humanSteps: 0,
  });
}

/** ADR 0066 routes only a hands gap into the human-edit offer. */
export function centaurTurnEligibleV1(
  reasonCode: CentaurCapabilityGapReasonV1,
): boolean {
  return reasonCode === 'unsupported-command';
}

/**
 * Fail-closed scope for one live human-edit window.
 *
 * The caller may re-anchor only a strictly newer immutable publication of the
 * same document while the same paused run and checkpoint epoch still own the
 * window. A future context field cannot widen this predicate by omission:
 * everything except the complete allow-case voids the run.
 */
export function centaurDocumentChangeVerdictV1(
  window: CentaurEditWindowV1 | null,
  next: EditorDocument | null,
  context: CentaurEditWindowContextV1,
): CentaurDocumentChangeVerdictV1 {
  if (window === null) return 'not-in-window';
  if (
    context.stage === 'paused' &&
    context.runId === window.runId &&
    context.checkpointEpoch === window.checkpointEpoch &&
    next !== null &&
    next.id === window.documentId &&
    next !== window.openedAtDocument &&
    next.revision > window.openedAtRevision
  )
    return 'reanchor';
  return 'void-run';
}

/**
 * Advances the monotonic anchor after an allowed publication. Returning null
 * instead of guessing keeps callers from accidentally re-anchoring a voiding
 * change. The human-step counter is local UI evidence, never an agent budget.
 */
export function reanchorCentaurEditWindowV1(
  window: CentaurEditWindowV1,
  next: EditorDocument | null,
  context: CentaurEditWindowContextV1,
): CentaurEditWindowV1 | null {
  if (
    next === null ||
    centaurDocumentChangeVerdictV1(window, next, context) !== 'reanchor'
  )
    return null;
  return Object.freeze({
    ...window,
    openedAtDocument: next,
    openedAtRevision: next.revision,
    humanSteps: window.humanSteps + 1,
  });
}
