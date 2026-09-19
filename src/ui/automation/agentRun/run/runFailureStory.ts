import type { AgentRunSourceV1 } from '@/lib/automation/agent/local/agentLocalPlanner';
import type { AgentRunTelemetryUsageV1 } from '@/lib/automation/agent/run/agentRunTelemetry';

import { statusMessage } from '@/ui/automation/agentRun/workspace/copy';

/**
 * AX12 — the failure story: what happened, where the document stands, what a
 * retry costs, and whether one is offered.
 *
 * Pure: no React, no DOM, no clock, no I/O. This is a projection over facts
 * the surface already holds — the current status code, the run's applied
 * mutation count, and the telemetry turn ledger — and it composes sentences
 * that are already true rather than inventing new claims:
 *
 * - Part 1 (`what`) is `statusMessage(statusCode, { runSource })` **verbatim**.
 *   Those sentences are pinned by `copy.policy.test.ts` and the BYO-key policy
 *   suite; the story never paraphrases them.
 * - Part 2 (`documentState`) comes from the mutation count alone. The third
 *   possible sentence — "nothing is certain" — is deliberately unreachable
 *   here, because every uncertain-commit status code is outside the
 *   allow-list below and yields no story at all.
 * - Part 3 (`retryCost`) states the two costs that are true of every retry
 *   path: one turn, and a fresh exact preview with fresh consent
 *   (`docs/AUTOMATION.md` — no retry path skips either). Never a currency,
 *   token, quota, or price figure (ADR 0025).
 *
 * The kind table is an explicit allow-list keyed by status code with a
 * fail-closed default of `null` — `STATUS_COPY` is open-keyed, so an
 * exhaustive record over live status codes is impossible, and a code this
 * module does not recognize gets no story, no new chrome, and the shipped
 * behaviour unchanged. `cancelled` is excluded because the operator caused
 * it, and the uncertain-commit family is excluded because offering one-click
 * retry beside "the document may have been changed" would be a safety
 * regression, not a narrative improvement.
 */
export type AgentRunFailureKindV1 =
  | 'no-answer'
  | 'refused-by-limit'
  | 'unreachable'
  | 'unusable-answer'
  | 'stale'
  | 'not-sent'
  | 'local-step-failed';

const FAILURE_KIND_BY_STATUS: Readonly<Record<string, AgentRunFailureKindV1>> =
  Object.freeze({
    timeout: 'no-answer',
    'rate-limited': 'refused-by-limit',
    busy: 'refused-by-limit',
    'provider-unavailable': 'unreachable',
    'provider-request-failed': 'unreachable',
    // The surface a `provider-output-invalid` rejection reaches. There is no
    // distinct "the model refused" status code, and this module does not mint
    // one; it tells the truth the taxonomy supports.
    'invalid-response': 'unusable-answer',
    'invalid-plan': 'unusable-answer',
    'stale-response': 'stale',
    'invalid-request': 'not-sent',
    'local-action-failed': 'local-step-failed',
  });

export interface AgentRunFailureStoryInputV1 {
  readonly statusCode: string;
  readonly runSource: AgentRunSourceV1;
  /** Applied mutations this run has committed (the stream region's count). */
  readonly mutations: number;
  /** The telemetry turn ledger when one is live, for the retry-cost figures. */
  readonly turns: AgentRunTelemetryUsageV1 | null;
  /** Whether the prepare control is currently available. */
  readonly canRetry: boolean;
}

export interface AgentRunFailureStoryV1 {
  readonly kind: AgentRunFailureKindV1;
  readonly statusCode: string;
  /** Part 1 — the pinned status sentence, verbatim. */
  readonly what: string;
  /** Part 2 — where the document stands. */
  readonly documentState: string;
  /** Part 3 — what another attempt costs. */
  readonly retryCost: string;
  /** The standard stream action uses this to gate a fresh exact preview. */
  readonly canRetry: boolean;
}

/**
 * The story for one mechanical failure, or `null` for every status code
 * outside the allow-list — including `cancelled` and the whole
 * uncertain-commit family.
 */
export function agentRunFailureStoryV1(
  input: AgentRunFailureStoryInputV1,
): AgentRunFailureStoryV1 | null {
  const kind = FAILURE_KIND_BY_STATUS[input.statusCode];
  if (kind === undefined) return null;
  const documentState =
    input.mutations === 0
      ? 'No edits were applied to the document.'
      : `${input.mutations} ${
          input.mutations === 1 ? 'edit was' : 'edits were'
        } applied earlier in this run; ${
          input.mutations === 1 ? 'it stays' : 'they stay'
        } in History and Undo can revert ${
          input.mutations === 1 ? 'it' : 'each one'
        }.`;
  // Origin-neutral by construction: `rate-limited` is a shared code (hosted
  // quota and local companion pacing both reach it), so this sentence never
  // names a cause, never implies that waiting clears anything, and never
  // promises a retry.
  const retryCost = `Another attempt costs one turn${
    input.turns
      ? ` (${input.turns.used} of ${input.turns.cap} used so far)`
      : ''
  } and needs a fresh exact preview and fresh consent.`;
  return Object.freeze({
    kind,
    statusCode: input.statusCode,
    what: statusMessage(input.statusCode, { runSource: input.runSource }),
    documentState,
    retryCost,
    canRetry: input.canRetry,
  });
}
