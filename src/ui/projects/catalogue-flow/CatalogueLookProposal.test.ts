import { expect, it } from 'vitest';
import { HAND_BUILT_DEFAULTS, type HandBuiltMethodSettings } from '@/ui/projects/project-methods-lazy/projectMethodHandBuilt';
import { CATALOGUE_LOOK_PROPOSAL_COPY as COPY } from './catalogueLookProposalCopy';
import { lookSummary } from './CatalogueLookProposal';

const settings = { ...HAND_BUILT_DEFAULTS, name: '', request: '', margin: 0.25, size: { width: 4000, height: 3000 } } as HandBuiltMethodSettings;

it('names the photos\' own size instead of a bare large number', () => {
  expect(lookSummary(settings, true)).toBe('White background · Original size (4000 × 3000 px) · 25% margin');
  expect(lookSummary(settings)).toBe('White background · 4000 × 3000 px · 25% margin');
});

it('keeps the reassurance out of the panel (the band says it once)', () => {
  expect(Object.values(COPY).filter(value => typeof value === 'string').join(' ')).not.toMatch(/Nothing is sent|until you use it/);
});
