import type { AgentRepairTerminalOutcomeV1 } from '@/lib/automation/agent/review/agentRepairLoop';
import type { AgentOutcomeVerdictV1 } from '@/lib/automation/agent/agentOutcomeAssertion';

/**
 * The repair loop's closed terminal vocabulary, projected into operator copy.
 *
 * This is intentionally keyed by the decision-layer union rather than by a
 * loose string. Adding a seventh repair outcome is therefore a compile error
 * until its honest presentation is chosen. Statuses outside this vocabulary
 * fall back to neutral reverted-attempt accounting; they never inherit a
 * success claim.
 */
export type AgentRepairTerminalStatusV1 =
  `repair-${AgentRepairTerminalOutcomeV1}`;

export type RepairTerminalDispositionV1 =
  | 'repaired'
  | 'gave-up'
  | 'attention';

export interface RepairTerminalPresentationCopyV1 {
  readonly disposition: RepairTerminalDispositionV1;
  readonly heading: string;
  readonly badgeLead: string;
  readonly recovery: string | null;
}

function terminalCopy(
  disposition: RepairTerminalDispositionV1,
  heading: string,
  recovery: string | null = null,
): Readonly<RepairTerminalPresentationCopyV1> {
  return Object.freeze({ disposition, heading, badgeLead: heading, recovery });
}

export const REPAIR_TERMINAL_PRESENTATION_COPY = Object.freeze({
  'repair-repaired': terminalCopy('repaired', 'Repair matched expectation'),
  'repair-non-converging': terminalCopy(
    'gave-up',
    'Repair stopped — no progress',
  ),
  'repair-retry-budget-exhausted': terminalCopy(
    'gave-up',
    'Repair attempts exhausted',
  ),
  'repair-refund-cap-reached': terminalCopy(
    'gave-up',
    'Revert allowance exhausted',
  ),
  'repair-revert-failed': terminalCopy(
    'attention',
    'Repair stopped — document state unverified',
    'The latest edit may still be present. Check the document before continuing.',
  ),
  'repair-not-retry-eligible': terminalCopy(
    'gave-up',
    'Automatic repair unavailable',
  ),
} satisfies Readonly<
  Record<AgentRepairTerminalStatusV1, RepairTerminalPresentationCopyV1>
>);

export const REPAIR_ACCOUNTING_NEUTRAL_HEADING_COPY =
  'Reverted repair attempts';

export type RepairAccountingStateV1 =
  | RepairTerminalDispositionV1
  | 'recorded';

export interface RepairAccountingPresentationV1 {
  readonly state: RepairAccountingStateV1;
  readonly heading: string;
  readonly badge: string;
  readonly figures: string;
  readonly recovery: string | null;
}

const REPAIR_SUCCESS_EVIDENCE_TERMINAL_STATUSES: ReadonlySet<string> = new Set([
  'agent-completed',
  'local-agent-completed',
  'result-kept',
]);

function copyForTerminalStatus(
  terminalStatus: string | null | undefined,
): Readonly<RepairTerminalPresentationCopyV1> | null {
  if (
    !terminalStatus ||
    !Object.prototype.hasOwnProperty.call(
      REPAIR_TERMINAL_PRESENTATION_COPY,
      terminalStatus,
    )
  ) {
    return null;
  }
  return REPAIR_TERMINAL_PRESENTATION_COPY[
    terminalStatus as AgentRepairTerminalStatusV1
  ];
}

export function repairAccountingPresentationV1(input: {
  readonly attemptsReverted: number;
  readonly mutationAuthorityRefunded?: number | null;
  readonly outcomeVerdict?: AgentOutcomeVerdictV1 | null;
  readonly terminalStatus?: string | null;
}): Readonly<RepairAccountingPresentationV1> {
  const explicitTerminal = copyForTerminalStatus(input.terminalStatus);
  const explicitSuccessContradicted =
    explicitTerminal?.disposition === 'repaired' &&
    input.outcomeVerdict !== undefined &&
    input.outcomeVerdict !== null &&
    input.outcomeVerdict !== 'pass';
  const terminal =
    (explicitSuccessContradicted ? null : explicitTerminal) ??
    (input.outcomeVerdict === 'pass' &&
    input.terminalStatus !== undefined &&
    input.terminalStatus !== null &&
    REPAIR_SUCCESS_EVIDENCE_TERMINAL_STATUSES.has(input.terminalStatus)
      ? REPAIR_TERMINAL_PRESENTATION_COPY['repair-repaired']
      : null);
  const attemptLabel = `${input.attemptsReverted} reverted ${
    input.attemptsReverted === 1 ? 'attempt' : 'attempts'
  }`;
  const allowanceClause =
    input.mutationAuthorityRefunded === undefined ||
    input.mutationAuthorityRefunded === null
      ? '; returned edit allowance count unavailable'
      : `, ${input.mutationAuthorityRefunded} edit ${
          input.mutationAuthorityRefunded === 1 ? 'allowance' : 'allowances'
        } returned`;
  return Object.freeze({
    state: terminal?.disposition ?? 'recorded',
    heading: terminal?.heading ?? REPAIR_ACCOUNTING_NEUTRAL_HEADING_COPY,
    badge: terminal ? `${terminal.badgeLead} · ${attemptLabel}` : attemptLabel,
    figures: `Repair attempts: ${attemptLabel}${allowanceClause}. Each counted attempt was proven undone; its record remains in the journal.`,
    recovery: terminal?.recovery ?? null,
  });
}
