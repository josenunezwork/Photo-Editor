import { describe, expect, it } from 'vitest';

import type { AgentJournalEntryV1 } from '@/lib/automation/agent/agentRunProtocol';
import {
  agentRunCompletedDocumentChangesSentenceV1,
} from '@/ui/automation/agentRun/workspace/copy';

import { agentRunAwayDigestV1 } from './runAwayDigest';

function entry(
  turn: number,
  overrides: Partial<AgentJournalEntryV1> = {},
): AgentJournalEntryV1 {
  return {
    turn,
    actionId: `action-${turn}`,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: turn,
    revisionAfter: turn + 1,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  };
}

function digest(
  journal: readonly AgentJournalEntryV1[],
  overrides: Partial<{
    watermarkTurn: number;
    journalCapacity: number;
  }> = {},
) {
  return agentRunAwayDigestV1({
    journal,
    journalCapacity: overrides.journalCapacity ?? 48,
    watermarkTurn: overrides.watermarkTurn ?? 0,
  });
}

describe('agentRunAwayDigestV1 — the watermark', () => {
  it('is null when the journal is empty — nothing happened at all', () => {
    expect(digest([])).toBeNull();
  });

  it('is null when the watermark is at or above the newest turn', () => {
    const journal = [entry(1), entry(2)];
    expect(digest(journal, { watermarkTurn: 2 })).toBeNull();
    expect(digest(journal, { watermarkTurn: 5 })).toBeNull();
  });

  it('counts only the steps past the watermark', () => {
    const journal = [entry(1), entry(2), entry(3)];
    const caught = digest(journal, { watermarkTurn: 1 });
    expect(caught?.sinceTurn).toBe(1);
    expect(caught?.firstTurn).toBe(2);
    expect(caught?.latestTurn).toBe(3);
    expect(caught?.turns).toBe(2);
    expect(caught?.appliedMutations).toBe(2);
  });
});

describe('agentRunAwayDigestV1 — the counts and their sentences', () => {
  it('classifies applied, failed, rejected, observed, and reverted steps', () => {
    const journal = [
      entry(1),
      entry(1, {
        outcome: 'ok',
        sideEffect: 'visual-observation',
        summaryCode: 'observed',
      }),
      entry(2, { outcome: 'failed', summaryCode: 'proposed' }),
      entry(3, { outcome: 'rejected', summaryCode: 'proposed' }),
      entry(4, {
        summaryCode: 'repair-attempt-reverted',
        tool: 'gimpshop.revert_last_agent_change',
      }),
    ];
    const caught = digest(journal);
    expect(caught?.appliedMutations).toBe(2);
    expect(caught?.failedSteps).toBe(1);
    expect(caught?.rejectedSteps).toBe(1);
    expect(caught?.observations).toBe(1);
    expect(caught?.reverted).toBe(1);
    expect(caught?.lines).toContain(
      agentRunCompletedDocumentChangesSentenceV1(2),
    );
    expect(caught?.lines).toContain('1 step failed.');
    expect(caught?.lines).toContain('1 step stopped safely.');
    expect(caught?.lines).toContain('1 visual check of the document.');
    expect(caught?.lines).toContain(
      '1 attempt proven undone, with the edit allowance returned.',
    );
  });

  it('renders no sentence for a zero count', () => {
    const caught = digest([entry(1)]);
    expect(caught?.lines).toEqual([
      agentRunCompletedDocumentChangesSentenceV1(1),
    ]);
  });

  it('never renders an unknown summary or error code into a sentence', () => {
    // The in-memory journal's codes are open strings; a code this module does
    // not know contributes to the generic counts and produces no text.
    const caught = digest([
      entry(1, { summaryCode: 'exotic-future-code', errorCode: 'novel-error' }),
    ]);
    expect(caught?.appliedMutations).toBe(1);
    expect(caught?.reverted).toBe(0);
    expect(caught?.lines.join(' ')).not.toContain('undefined');
    expect(caught?.lines.join(' ')).not.toContain('exotic-future-code');
    expect(caught?.lines.join(' ')).not.toContain('novel-error');
  });
});

describe('agentRunAwayDigestV1 — the truncation claim', () => {
  it('states the bound when the journal is at capacity, and stays silent below it', () => {
    const full = Array.from({ length: 48 }, (_, index) => entry(index + 1));
    const caught = digest(full);
    expect(caught?.truncated).toBe(true);
    expect(
      caught?.lines.some((line) => line.includes('most recent 48 steps')),
    ).toBe(true);

    const small = digest([entry(1), entry(2), entry(3)]);
    expect(small?.truncated).toBe(false);
    expect(small?.lines.join(' ')).not.toContain('most recent');
  });

  it('tracks the capacity it was given rather than hard-coding one', () => {
    const full = Array.from({ length: 4 }, (_, index) => entry(index + 1));
    const caught = digest(full, { journalCapacity: 4 });
    expect(caught?.truncated).toBe(true);
    expect(
      caught?.lines.some((line) => line.includes('most recent 4 steps')),
    ).toBe(true);
  });
});
