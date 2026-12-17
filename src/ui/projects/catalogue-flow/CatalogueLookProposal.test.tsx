import { expect, it } from 'vitest';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { lookSummary, plainLookSummary } from './CatalogueLookProposal';

const settings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.25, size: { width: 4000, height: 3000 } } as HandBuiltMethodSettings;

it('names the photos\' own size instead of a bare large number', () => {
  expect(lookSummary(settings, true)).toBe('White background · Original size (4000 × 3000 px) · 25% margin');
  expect(lookSummary(settings)).toBe('White background · 4000 × 3000 px · 25% margin');
});

it('says the look in a word or two per part, with no pixels or percentages', () => {
  const square = { ...settings, margin: 0.075, size: { width: 2000, height: 2000 } };
  expect(plainLookSummary(square)).toBe('White · Square · Tight framing');
  expect(plainLookSummary(settings)).toBe('White · Landscape · Roomy framing');
  expect(plainLookSummary({ ...settings, size: { width: 1024, height: 1536 } })).toBe('White · Portrait · Roomy framing');
  expect(plainLookSummary({ ...settings, margin: 0.15 })).toBe('White · Landscape · Medium framing');
  expect(plainLookSummary({ ...square, shadow: 'add' })).toBe('White · Square · Tight framing · soft shadow');
});

it('keeps the status lines short and counts the photos it found a product in', () => {
  expect(COPY.marginWidened(21)).toBe('Margin 21%, so nothing is enlarged');
  expect(COPY.tooFew(0)).toBe('Found a product in no photos. Use Change… to pick samples.');
  expect(COPY.tooFew(1)).toBe('Found a product in only 1 photo. Use Change… to pick samples.');
  expect(COPY.tooFew(2)).toBe('Found a product in only 2 photos. Use Change… to pick samples.');
  expect(COPY.afterQueued('Vase')).toBe('Vase after, waiting');
});

it('keeps the reassurance out of the panel (the band says it once)', () => {
  expect(Object.values(COPY).filter(value => typeof value === 'string').join(' ')).not.toMatch(/Nothing is sent|until you use it/);
});
