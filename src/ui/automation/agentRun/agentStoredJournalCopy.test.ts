import { describe, expect, it } from 'vitest';

import {
  AGENT_STORED_JOURNAL_ERROR_COPY,
  AGENT_STORED_JOURNAL_SUMMARY_COPY,
  agentStoredJournalSummary,
} from './agentStoredJournalCopy';

type JournalRow = Parameters<typeof agentStoredJournalSummary>[0];

function row(overrides: Record<string, unknown> = {}): JournalRow {
  return {
    turn: 1,
    kind: 'execution',
    tool: 'gimpshop.add_adjustment',
    outcome: 'ok',
    sideEffect: 'mutation',
    revisionBefore: 3,
    revisionAfter: 4,
    summaryCode: 'executed',
    errorCode: null,
    ...overrides,
  } as unknown as JournalRow;
}

describe('agentStoredJournalSummary', () => {
  it('keeps a known edit summary while treating unsupported tool scalars as an unnamed edit', () => {
    expect(agentStoredJournalSummary(row())).toBe(AGENT_STORED_JOURNAL_SUMMARY_COPY.editApplied('add adjustment'));
    for (const tool of [null, 17, false]) {
      expect(agentStoredJournalSummary(row({ tool }))).toBe(AGENT_STORED_JOURNAL_SUMMARY_COPY.unnamedEdit);
    }
    const { tool: _tool, ...withoutTool } = row();
    expect(agentStoredJournalSummary(withoutTool as JournalRow)).toBe(AGENT_STORED_JOURNAL_SUMMARY_COPY.unnamedEdit);
  });

  it.each(['constructor', 'toString', '__proto__'])(
    'uses a generic status for an unknown outcome named %s',
    (outcome) => {
      expect(agentStoredJournalSummary(row({ outcome }))).toBe(AGENT_STORED_JOURNAL_SUMMARY_COPY.incomplete);
    },
  );

  it.each(['constructor', 'toString', '__proto__'])(
    'ignores an unknown error code named %s',
    (errorCode) => {
      expect(agentStoredJournalSummary(row({ outcome: 'failed', errorCode }))).toBe(AGENT_STORED_JOURNAL_SUMMARY_COPY.failed);
    },
  );

  it('retains the known error explanation', () => {
    expect(agentStoredJournalSummary(row({ outcome: 'failed', errorCode: 'validation-failed' })))
      .toBe(`${AGENT_STORED_JOURNAL_SUMMARY_COPY.failed} ${AGENT_STORED_JOURNAL_ERROR_COPY['validation-failed']}`);
  });
});
