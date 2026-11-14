import { describe, expect, it } from 'vitest';

import { AGENT_BRIEF_QUEUE_COPY } from './agentBriefCopy';

describe('agent brief queue copy', () => {
  it('every sentence says nothing started and never implies unattended pickup', () => {
    for (const sentence of Object.values(AGENT_BRIEF_QUEUE_COPY)) {
      expect(sentence).toMatch(/Nothing started/);
      expect(sentence.endsWith('.')).toBe(true);
      expect(sentence).not.toContain('...');
      expect(sentence).not.toMatch(/\bwill (?:start|run|begin|execute)\b/i);
    }
  });

  it('names the composer and the run end as the conditions, not an approval', () => {
    const sentence = AGENT_BRIEF_QUEUE_COPY['goal-queued-while-run-live'];
    expect(sentence).toMatch(/brief inbox/);
    expect(sentence).toMatch(/composer is empty/);
    expect(sentence).not.toMatch(/approv|consent|start(?:s|ed)? the run/i);
  });
});
