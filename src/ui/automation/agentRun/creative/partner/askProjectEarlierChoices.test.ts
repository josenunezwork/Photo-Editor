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

  it('names Keep Size, counting decisions against decisions', () => {
    const events = [...decisions('source-enlargement-required', 'original', 1, 100), ...decisions('source-enlargement-required', 'keep-size', 11)];
    expect(lineFor(note('source-enlargement-required'), events))
      .toBe('Earlier in this project you chose Keep Size for 11 of 12 photos that needed you for size.');
  });

  it('names Smaller Result', () => {
    expect(lineFor(note('source-enlargement-required'), decisions('source-enlargement-required', 'smaller-result', 3)))
      .toBe('Earlier in this project you chose Smaller Result for 3 of 3 photos that needed you for size.');
  });

  it('names Leave Out for margin text', () => {
    const events = [...decisions('margin-text', 'omit', 1, 50), ...decisions('margin-text', 'margin-text-leave-out', 4)];
    expect(lineFor(note('margin-text'), events))
      .toBe('Earlier in this project you chose Leave Out for 4 of 5 photos that needed you for margin text.');
  });

  it('counts every decision, not distinct photos', () => {
    // One photo decided three times in one run, another once in a second run: four decisions, two photos.
    const events = [event('job-a', 0, 'margin-text', 'margin-text-leave-out'), event('job-a', 0, 'margin-text', 'margin-text-leave-out'),
      event('job-a', 0, 'margin-text', 'margin-text-leave-out'), event('job-b', 1, 'margin-text', 'margin-text-leave-out')];
    expect(lineFor(note('margin-text'), events)).toBe('Earlier in this project you chose Leave Out for 4 of 4 photos that needed you for margin text.');
  });

  it('says nothing for a photo with no note', () => {
    expect(lineFor(null, decisions('source-enlargement-required', 'keep-size', 6))).toBeNull();
  });

  it('says nothing for a note held for another reason', () => {
    expect(lineFor(note('margin-text'), decisions('source-enlargement-required', 'keep-size', 6))).toBeNull();
  });

  it('says nothing under the bar: too few decisions, or one run only', () => {
    expect(lineFor(note('source-enlargement-required'), decisions('source-enlargement-required', 'keep-size', 2))).toBeNull();
    const oneRun = Array.from({ length: 5 }, (_, i) => event('job-a', i, 'source-enlargement-required', 'keep-size'));
    expect(lineFor(note('source-enlargement-required'), oneRun)).toBeNull();
  });

  it('says nothing without a clear majority', () => {
    const events = [...decisions('source-enlargement-required', 'keep-size', 2), ...decisions('source-enlargement-required', 'smaller-result', 2, 10)];
    expect(lineFor(note('source-enlargement-required'), events)).toBeNull();
  });

  it.each(['person-or-animal', 'logo-uncertain', 'mark-overlap', 'product-print-changed', 'unknown'] as const)('never speaks for %s', reason => {
    // `product-print-changed` is not a closed token, so it reaches the record as 'unknown'; both stay silent.
    const held = (reason === 'product-print-changed' ? 'unknown' : reason) as ContextHoldReason;
    expect(lineFor(note(held), decisions(reason, 'original', 8))).toBeNull();
  });
});

describe('AskConversation earlier-choices line', () => {
  const line = () => document.querySelector('[data-ask-project-earlier]');

  it('sits directly under Ask reply once Ask has replied', () => {
    render(createElement(AskConversation, { view: creativeAssignmentViewFixtureV1(),
      messages: [{ id: 'u1', role: 'user', text: 'make it bigger' }], reply: 'Made it bigger.' }));
    const shown = line();
    expect(shown?.textContent).toBe('Earlier in this project you chose Keep Size for 3 of 3 photos that needed you for size.');
    expect(shown?.previousElementSibling?.getAttribute('data-ask-thread-row')).toBe('reply');
  });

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
