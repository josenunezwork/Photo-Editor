import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, generalImageQuietSpend, generalImageRepairNote, generalImageResultHeadline, generalImageWorkStep } from './generalImageCanvasResultCopy';

describe('the compact result copy', () => {
  it('shows only the review’s first sentence, falling back when it has none', () => {
    expect(generalImageResultHeadline('  Added a balloon.  Checked the edges. ', 'Other')).toBe('Added a balloon.');
    expect(generalImageResultHeadline('', 'Added a balloon')).toBe('Added a balloon');
    expect(generalImageResultHeadline('', '')).toBe(COPY.resultReady);
    expect(generalImageResultHeadline('x'.repeat(300), '')).toBe('x'.repeat(300));
  });
  it('hides an unused allowance and keeps model and image reservations separate', () => {
    expect(generalImageQuietSpend(0, 1_500_000, 0, 1_000_000)).toBeNull();
    expect(generalImageQuietSpend(210_000, 1_500_000, 0, null)).toBe('Up to $0.21 of your $1.50 limit');
    expect(generalImageQuietSpend(0, 1_500_000, 400_000, 1_000_000)).toBe('Reserved or spent: $0.40 of your $1.00 image limit');
    expect(generalImageQuietSpend(210_000, 1_500_000, 400_000, 1_000_000)).toContain(' · ');
    expect(generalImageQuietSpend(0, 1_500_000, 400_000, null)).toBeNull();
  });
});


describe('person-facing verdicts without invented content', () => {
  it.each([
    ['The candidate visibly adds a red balloon beside her, while preserving the portrait and background.', 'Added a red balloon beside her, while preserving the portrait and background.'],
    ['The result removes the cable.', 'Removed the cable.'],
    ['The edit replaces the sky; which meets the stated requirements.', 'Replaced the sky.'],
    ['Candidate 2 changes the wall to blue, as confirmed by the evidence.', 'Changed the wall to blue.'],
    ['The candidate preserves her face.', 'Preserved her face.'],
    ['The result keeps the texture, based on the provided evidence.', 'Kept the texture.'],
    ['The edit recolors the chair red.', 'Recolored the chair red.'],
    ['Candidate 12 recolours the coat green, after 3 attempts.', 'Recoloured the coat green.'],
    ['The candidate brightens the shadows but leaves the corner dark.', 'Brightened the shadows but leaves the corner dark.'],
    ['The result softens the background; the hair has a visible halo.', 'Softened the background; the hair has a visible halo.'],
    ['The edit reduces the glare, but not completely.', 'Reduced the glare, but not completely.'],
    ['The candidate has added a shadow.', 'Added a shadow.'],
  ])('rewrites %s', (verdict, expected) => expect(generalImageResultHeadline(verdict, '')).toBe(expected));
  it.each([
    'Added a red balloon beside her; the portrait and background are unchanged.',
    'The candidate may have removed the cable.',
    'The result does not preserve the face.',
    'The edit appears to brighten the wall.',
    'Candidate 3 failed to remove the cable.',
    'The candidate is missing the requested balloon.',
    'The result cannot add the requested detail.',
    'Your photo is brighter, but the edges still need work.',
  ])('keeps uncertainty, negation and already plain text: %s', verdict => expect(generalImageResultHeadline(verdict, '')).toBe(verdict));
});

it('maps actual task phases and leaves unknown or non-compute phases at Working', () => {
  expect(generalImageWorkStep('planning')).toBe('planning');
  expect(generalImageWorkStep('experimenting')).toBe('editing');
  expect(generalImageWorkStep('reviewing')).toBe('checking');
  for (const phase of ['future-stage', 'publishing', 'idle', 'held']) expect(generalImageWorkStep(phase)).toBe('working');
});

it('keeps a visual limitation following a review clause', () => {
  expect(generalImageResultHeadline('The candidate adds a balloon, after 3 attempts, but the hair is damaged.', '')).toBe('Added a balloon, after 3 attempts, but the hair is damaged.');
});

it('foregrounds local fallback provenance even when the model calls it a photographic success', () => {
  expect(generalImageResultHeadline('Added a convincing photographic lemon.', 'Added a ripe lemon.', true)).toBe(COPY.localFallback);
});

describe('spend labels', () => {
  it('names the spend and the tries used, and shows nothing at $0', async () => {
    const { generalImageSettledSpendPill, generalImageEnhancedToggleLabel } = await import('./generalImageCanvasResultCopy');
    expect(generalImageSettledSpendPill(130_000, 1)).toBe('$0.13 image generation · 1 try used');
    expect(generalImageSettledSpendPill(130_000, 2)).toBe('$0.13 image generation · 2 tries used');
    expect(generalImageSettledSpendPill(130_000, 0)).toBe('$0.13 image generation');
    expect(generalImageSettledSpendPill(0, 1)).toBeNull();
    expect(generalImageEnhancedToggleLabel(40_000, 130_000)).toBe('Enhanced · $0.04');
    expect(generalImageEnhancedToggleLabel(0, 130_000)).toBe('Enhanced · about $0.13');
    expect(generalImageEnhancedToggleLabel(0, null)).toBe(COPY.enhancedDraftReady);
  });
});

it('names the engine’s fix in one plain line, with the full finding in its accessible name', () => {
  expect(generalImageRepairNote('  A seam   shows near the strap.  ')).toBe('A seam shows near the strap');
  expect(COPY.repairOne('A seam shows near the strap.')).toBe('Fix: A seam shows near the strap');
  expect(COPY.repairMany(2)).toBe('Fix 2 Issues');
  expect(COPY.repairName('Refine this highlighted area', 'A seam shows.', 1)).toBe('Fix: A seam shows (Refine this highlighted area)');
  expect(COPY.repairName('Refine this edit step', 'A seam shows.', 2)).toBe('Fix 2 Issues, starting with: A seam shows (Refine this edit step)');
});
