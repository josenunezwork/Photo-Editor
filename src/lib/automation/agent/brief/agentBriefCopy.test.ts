import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

import { AGENT_BRIEF_QUEUE_COPY } from './agentBriefCopy';

const REGION_SOURCE = readFileSync(
  new URL(
    '../../../../ui/automation/runWorkspace/run/AgentRunHistoryRegion.tsx',
    import.meta.url,
  ),
  'utf8',
);

describe('agent brief queue copy', () => {
  it('every sentence says nothing started and never implies unattended pickup', () => {
    for (const sentence of Object.values(AGENT_BRIEF_QUEUE_COPY)) {
      expect(sentence).toMatch(/Nothing started/);
      expect(sentence.endsWith('.')).toBe(true);
      expect(sentence).not.toContain('...');
      expect(sentence).not.toMatch(/\bwill (?:start|run|begin|execute)\b/i);
    }
  });

  it('the queued-while-live sentence is rendered by the history region, so it is not dead copy', () => {
    // The same discipline `copy.checkpoint.policy.test.ts` applies to
    // `CHECKPOINT_STATUS_COPY`, applied locally to this lane-owned table.
    expect(REGION_SOURCE).toMatch(
      /AGENT_BRIEF_QUEUE_COPY\[["'`]goal-queued-while-run-live["'`]\]/,
    );
  });

  it('names the composer and the run end as the conditions, not an approval', () => {
    const sentence = AGENT_BRIEF_QUEUE_COPY['goal-queued-while-run-live'];
    expect(sentence).toMatch(/brief inbox/);
    expect(sentence).toMatch(/composer is empty/);
    expect(sentence).not.toMatch(/approv|consent|start(?:s|ed)? the run/i);
  });
});
