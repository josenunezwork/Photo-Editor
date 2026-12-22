// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { creativeAssignmentViewFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { ContextHoldReason, ContextNoteV1, ContextOutcomeKind } from '@/lib/automation/project/context/contextTypes';
import { buildProjectContext, type ProjectContextEvent } from '@/lib/automation/project/context/projectContext';
import { inferProjectAdjustments, MIN_PHOTOS_TO_RELAX, MIN_RUNS_TO_RELAX } from '@/lib/automation/project/context/projectInference';
import { AskConversation } from './AskConversation';
import { ASK_EARLIER_MIN_DECISIONS, ASK_EARLIER_MIN_RUNS, askProjectEarlierLine } from './askProjectEarlierChoices';

vi.mock('./useAskProjectEarlierChoices', () => ({
  useAskProjectEarlierChoices: (enabled: boolean) => (enabled ? 'Earlier in this project you chose Keep Size for 3 of 3 photos that needed you for size.' : null),
}));

afterEach(cleanup);

const NOW = 1_000_000;
let at = 1;
const event = (jobId: string, ordinal: number, reason: string, outcome: ContextOutcomeKind): ProjectContextEvent =>
  ({ jobId, ordinal, reason, outcome, at: at++ });

const note = (holdReason: ContextHoldReason): ContextNoteV1 => ({
  jobId: 'job-new', ordinal: 0, holdReason, wouldApply: 'none',
  why: { sentence: '', evidence: { outcome: 'original', reason: holdReason, photos: 0, runs: 0 } },
});

function lineFor(photoNote: ContextNoteV1 | null, events: readonly ProjectContextEvent[]): string | null {
  const context = buildProjectContext(events, NOW);
  return askProjectEarlierLine({ photoNote, context, adjustments: inferProjectAdjustments(context) });
}

/** `n` decisions with `outcome` for `reason`, spread over two runs. */
const decisions = (reason: string, outcome: ContextOutcomeKind, n: number, from = 0) =>
  Array.from({ length: n }, (_, i) => event(i % 2 ? 'job-a' : 'job-b', from + i, reason, outcome));

describe('askProjectEarlierLine', () => {
  it('uses the same bar as projectInference', () => {
    expect(ASK_EARLIER_MIN_DECISIONS).toBe(MIN_PHOTOS_TO_RELAX);
    expect(ASK_EARLIER_MIN_RUNS).toBe(MIN_RUNS_TO_RELAX);
  });

  it.each(['person-or-animal', 'logo-uncertain', 'mark-overlap', 'product-print-changed', 'unknown'] as const)('never speaks for %s', reason => {
    // `product-print-changed` is not a closed token, so it reaches the record as 'unknown'; both stay silent.
    const held = (reason === 'product-print-changed' ? 'unknown' : reason) as ContextHoldReason;
    expect(lineFor(note(held), decisions(reason, 'original', 8))).toBeNull();
  });
});

describe('AskConversation earlier-choices line', () => {
  const line = () => document.querySelector('[data-ask-project-earlier]');

  it('is absent before the first reply', () => {
    render(createElement(AskConversation, { view: creativeAssignmentViewFixtureV1(),
      messages: [{ id: 'u1', role: 'user', text: 'make it bigger' }], reply: null }));
    expect(line()).toBeNull();
  });

  it('is hidden while Ask works or asks a question', () => {
    const view = creativeAssignmentViewFixtureV1();
    const messages = [{ id: 'u1', role: 'user' as const, text: 'make it bigger', reply: 'Made it bigger.' }];
    const { unmount } = render(createElement(AskConversation, { view, messages, reply: 'Made it bigger.', working: { line: 'Working', action: null } }));
    expect(line()).toBeNull();
    unmount();
    render(createElement(AskConversation, { view, messages, reply: 'Made it bigger.', question: 'Which one?' }));
    expect(line()).toBeNull();
  });
});
