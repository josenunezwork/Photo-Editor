import type { AgentRunReceiptV1 } from '@/lib/automation/agent/run/agentRunReceipt';
import { humanizeAgentCode } from './agentProposalHumanization';

type JournalRow = AgentRunReceiptV1['journal'][number];

export const AGENT_STORED_JOURNAL_TECHNICAL_DETAILS_COPY = 'Technical details';

export const AGENT_STORED_JOURNAL_SUMMARY_COPY = Object.freeze({
  rejected: 'Step rejected.',
  failed: 'Step failed.',
  skipped: 'Step skipped.',
  incomplete: 'Step did not complete.',
  unnamedEdit: 'An edit was applied.',
  editApplied: (tool: string): string => `Edit applied: ${tool}.`,
});

export const AGENT_STORED_JOURNAL_ERROR_COPY: Readonly<Record<string, string>> = Object.freeze({
  'invalid-observation': 'The observation was invalid.',
  'budget-exhausted': 'The run reached a limit.',
  'validation-failed': 'The step did not pass validation.',
  'execution-failed': 'The step failed during execution.',
  'capability-gap': 'The requested action was unavailable.',
});

/** Closed journal facts only; unknown codes keep an honest generic status. */
export function agentStoredJournalSummary(row: JournalRow): string {
  if (row.outcome !== 'ok') {
    const status = row.outcome === 'rejected'
      ? AGENT_STORED_JOURNAL_SUMMARY_COPY.rejected
      : row.outcome === 'failed'
        ? AGENT_STORED_JOURNAL_SUMMARY_COPY.failed
        : row.outcome === 'skipped'
          ? AGENT_STORED_JOURNAL_SUMMARY_COPY.skipped
          : AGENT_STORED_JOURNAL_SUMMARY_COPY.incomplete;
    const reason = typeof row.errorCode === 'string' && Object.hasOwn(AGENT_STORED_JOURNAL_ERROR_COPY, row.errorCode)
      ? AGENT_STORED_JOURNAL_ERROR_COPY[row.errorCode]
      : undefined;
    return reason ? `${status} ${reason}` : status;
  }

  if (row.summaryCode === 'repair-attempt-reverted')
    return 'A repair attempt was reverted.';
  if (row.tool === 'gimpshop.revert_last_agent_change' && row.sideEffect === 'mutation')
    return 'The last Agent Run edit was reverted.';
  if (row.sideEffect === 'mutation')
    return typeof row.tool === 'string' && row.tool.trim().length > 0
      ? AGENT_STORED_JOURNAL_SUMMARY_COPY.editApplied(humanizeAgentCode(row.tool))
      : AGENT_STORED_JOURNAL_SUMMARY_COPY.unnamedEdit;
  if (row.sideEffect === 'visual-observation')
    return 'Visual review was required.';
  if (row.sideEffect === 'local-region-review')
    return 'Region review was required.';
  if (row.summaryCode === 'review-required')
    return 'Review was required before continuing.';
  if (row.summaryCode === 'no-safe-action')
    return 'No safe action was available.';
  if (row.kind === 'proposal') return 'A step was proposed.';
  if (row.kind === 'observation') return 'Document status was recorded.';
  if (row.summaryCode === 'validated') return 'A recipe step was validated.';
  if (row.tool === 'gimpshop.inspect_image' || row.tool === 'gimpshop.inspect_rect')
    return 'An image measurement was recorded.';
  if (row.tool === 'gimpshop.get_status') return 'Document status was read.';
  return 'A local step completed.';
}
