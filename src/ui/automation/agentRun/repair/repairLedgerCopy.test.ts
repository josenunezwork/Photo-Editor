import { describe, expect, it } from 'vitest';

import {
  AGENT_REPAIR_TERMINAL_OUTCOMES,
  type AgentRepairTerminalOutcomeV1,
} from '@/lib/automation/agent/review/agentRepairLoop';
import {
  REPAIR_ACCOUNTING_NEUTRAL_HEADING_COPY,
  REPAIR_TERMINAL_PRESENTATION_COPY,
  repairAccountingPresentationV1,
} from './repairLedgerCopy';

const statusFor = (
  outcome: AgentRepairTerminalOutcomeV1,
): keyof typeof REPAIR_TERMINAL_PRESENTATION_COPY => `repair-${outcome}`;

describe('repair ledger copy', () => {
  it('pins every repair terminal outcome to an explicit honest disposition', () => {
    const expectedStatuses = AGENT_REPAIR_TERMINAL_OUTCOMES.map(statusFor).sort();
    expect(Object.keys(REPAIR_TERMINAL_PRESENTATION_COPY).sort()).toEqual(
      expectedStatuses,
    );

    for (const outcome of AGENT_REPAIR_TERMINAL_OUTCOMES) {
      const copy = REPAIR_TERMINAL_PRESENTATION_COPY[statusFor(outcome)];
      const expectedDisposition =
        outcome === 'repaired'
          ? 'repaired'
          : outcome === 'revert-failed'
            ? 'attention'
            : 'gave-up';
      expect(copy.disposition).toBe(expectedDisposition);
      if (outcome !== 'repaired') {
        expect(copy.heading).not.toMatch(/\brepaired\b/i);
        expect(copy.heading).not.toMatch(/\bcompleted\b/i);
      }
    }
  });

  it('keeps every give-up diagnosis distinct in words', () => {
    const giveUpHeadings = AGENT_REPAIR_TERMINAL_OUTCOMES.filter(
      (outcome) => outcome !== 'repaired',
    ).map((outcome) => REPAIR_TERMINAL_PRESENTATION_COPY[statusFor(outcome)].heading);
    expect(new Set(giveUpHeadings).size).toBe(giveUpHeadings.length);
  });

  it('lets unknown and future statuses inherit only neutral accounting', () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 2,
      mutationAuthorityRefunded: 2,
      outcomeVerdict: 'pass',
      terminalStatus: 'future-terminal-state',
    });
    expect(copy.state).toBe('recorded');
    expect(copy.heading).toBe(REPAIR_ACCOUNTING_NEUTRAL_HEADING_COPY);
    expect(copy.badge).not.toMatch(/\brepaired\b/i);
    expect(copy.badge).not.toMatch(/\bcompleted\b/i);
  });

  it('requires persisted pass evidence before a completed or kept run reads as repaired', () => {
    for (const terminalStatus of [
      'agent-completed',
      'local-agent-completed',
      'result-kept',
    ]) {
      const withoutOutcome = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        terminalStatus,
      });
      const failedOutcome = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        outcomeVerdict: 'fail',
        terminalStatus,
      });
      const passedOutcome = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        outcomeVerdict: 'pass',
        terminalStatus,
      });
      expect(withoutOutcome.state).toBe('recorded');
      expect(failedOutcome.state).toBe('recorded');
      expect(passedOutcome.state).toBe('repaired');
    }
  });

  it('fails closed when an explicit repaired status contradicts the outcome', () => {
    for (const outcomeVerdict of ['fail', 'unverifiable'] as const) {
      const copy = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        outcomeVerdict,
        terminalStatus: 'repair-repaired',
      });
      expect(copy.state).toBe('recorded');
      expect(copy.heading).toBe(REPAIR_ACCOUNTING_NEUTRAL_HEADING_COPY);
    }
  });

  it('lets every explicit repair failure override a sibling pass verdict', () => {
    for (const [terminalStatus, terminalCopy] of Object.entries(
      REPAIR_TERMINAL_PRESENTATION_COPY,
    )) {
      if (terminalCopy.disposition === 'repaired') continue;
      const copy = repairAccountingPresentationV1({
        attemptsReverted: 2,
        mutationAuthorityRefunded: 2,
        outcomeVerdict: 'pass',
        terminalStatus,
      });
      expect(copy.state).toBe(terminalCopy.disposition);
      expect(copy.heading).toBe(terminalCopy.heading);
    }
  });

  it('reports a missing legacy refund count as unavailable', () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 2,
    });
    expect(copy.figures).not.toContain('undefined');
    expect(copy.figures).toMatch(/allowance count unavailable/i);
  });

  it('marks an unverified undo as attention and tells the operator what to do', () => {
    const copy = repairAccountingPresentationV1({
      attemptsReverted: 1,
      mutationAuthorityRefunded: 1,
      terminalStatus: 'repair-revert-failed',
    });
    expect(copy.state).toBe('attention');
    expect(copy.recovery).toBe(
      REPAIR_TERMINAL_PRESENTATION_COPY['repair-revert-failed'].recovery,
    );
    expect(copy.recovery).toMatch(/check the document/i);
  });
});
