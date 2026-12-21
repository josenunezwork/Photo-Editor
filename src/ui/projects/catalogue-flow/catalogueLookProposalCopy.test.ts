import { expect, it } from 'vitest';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';

it('says All only when the look runs on every photo', () => {
  expect(COPY.applyTo(200, 200)).toBe('Use This Look on All 200');
  expect(COPY.applyTo(164, 200)).toBe('Use This Look on 164');
  expect(COPY.applyTo(1, 6)).toBe('Use This Look on 1');
});

it('promises under the primary only what is true: using a look makes drafts, keeping changes photos', () => {
  expect(COPY.untilKept).toBe('Nothing changes until you keep.');
  expect(Object.keys(COPY)).not.toContain('untilUsed');
  expect(Object.keys(COPY)).not.toContain('applyToAll');
});

it('says "that needs you" / "that need you" when a chip change leaves samples needing you', () => {
  expect(COPY.changeLeftChecks(1)).toBe('This change left 1 sample that needs you. Undo Change goes back.');
  expect(COPY.changeLeftChecks(2)).toBe('This change left 2 samples that need you. Undo Change goes back.');
});
