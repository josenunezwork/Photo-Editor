import { describe, expect, it } from 'vitest';
import { ASK_COPY, ASK_REQUEST_DRAFT_REFUSAL_COPY } from '@/ui/automation/agentRun/creative/partner/askCopy';
import { ASK_DRAFT_REPLACEMENT_COPY as COPY } from './askDraftReplacementCopy';

describe('unsent words are always called words, never a draft', () => {
  it('names the earlier-words controls in words', () => {
    expect([COPY.replaceTitle, COPY.restoreTitle, COPY.previousWords, COPY.replace, COPY.restore, COPY.reviewRestore, COPY.discard, COPY.empty])
      .toEqual(['Replace Your Words?', 'Bring Back Earlier Words?', 'Earlier Words', 'Replace Words', 'Bring Back Earlier Words', 'Bring Back…', 'Discard Earlier Words', 'No unsent words.']);
    expect(ASK_COPY.useAsDraft).toBe('Put in Box');
    expect(ASK_REQUEST_DRAFT_REFUSAL_COPY.unavailable).toBe('These words can’t go in the box here.');
  });

  it('says no "draft" anywhere in the replacement copy; the photo’s draft keeps its own name', () => {
    for (const line of Object.values(COPY)) expect(line).not.toMatch(/draft/iu);
    expect(ASK_COPY.useCurrentDraft).toBe('Use on Current Draft');
  });
});
