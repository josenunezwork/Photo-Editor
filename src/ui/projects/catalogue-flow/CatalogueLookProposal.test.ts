import { expect, it } from 'vitest';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { lookSummary, plainLookSummary } from './CatalogueLookProposal';

const settings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.25, size: { width: 4000, height: 3000 } } as HandBuiltMethodSettings;

it('names the photos\' own size instead of a bare large number', () => {
  expect(lookSummary(settings, true)).toBe('White background · Original size (4000 × 3000 px) · 25% margin');
  expect(lookSummary(settings)).toBe('White background · 4000 × 3000 px · 25% margin');
});

it('says the look in plain words, with no pixels or percentages', () => {
  const square = { ...settings, margin: 0.075, size: { width: 2000, height: 2000 } };
  expect(plainLookSummary(square)).toBe('White background · Square · Product fills most of the frame');
  expect(plainLookSummary(settings, true)).toBe('White background · Landscape (sample size) · Product with plenty of room around it');
  expect(plainLookSummary({ ...settings, size: { width: 1024, height: 1536 } }, true)).toBe('White background · Portrait (sample size) · Product with plenty of room around it');
  expect(plainLookSummary({ ...settings, margin: 0.15 })).toBe('White background · Landscape · Product with room around it');
  expect(plainLookSummary({ ...square, shadow: 'add' })).toBe('White background · Square · Product fills most of the frame · soft shadow');
});

it('keeps the reassurance out of the panel (the band says it once)', () => {
  expect(Object.values(COPY).filter(value => typeof value === 'string').join(' ')).not.toMatch(/Nothing is sent|until you use it/);
});
