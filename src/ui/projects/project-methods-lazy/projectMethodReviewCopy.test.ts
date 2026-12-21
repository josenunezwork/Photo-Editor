import { expect, it } from 'vitest';
import { PROJECT_METHOD_REVIEW_COPY as COPY } from './projectMethodReviewCopy';

it('calls the person\'s own hold "set aside", the name the project page uses', () => {
  expect([COPY.hold, COPY.held, COPY.heldBadge]).toEqual(['Set Aside', 'Set aside', 'Set aside']);
  expect(COPY.ready(2, 2)).toBe('Ready (2) · 2 set aside');
  expect(COPY.showHeld(2)).toBe('Show Set Aside (2)');
  expect(COPY.heldSegment(2)).toBe('Set Aside (2)');
  expect(COPY.selectHeldInProject).toBe('Select Set Aside in Project');
  expect(COPY.tryHeldAgain).toBe('Try Set Aside Again with Other Settings…');
  expect(COPY.holdDiffering(4)).toBe('Set Aside the 4 That Differ');
  expect(COPY.unresolvedStatus(2, 3)).toBe('2 set aside · 3 need you');
  expect(COPY.holdNotSaved).toBe('Set-aside not saved');
  expect(COPY.holdsUnreadable).toBe('Saved set-asides could not be read');
});

it('uses "Apply" for putting a look on photos, and keeps "run" for the batch itself', () => {
  expect(COPY.runRest(6)).toBe('Apply to the 6 Left');
  expect(COPY.runRestHelp).toBe('Open Apply for only the photos this run did not reach.');
});
