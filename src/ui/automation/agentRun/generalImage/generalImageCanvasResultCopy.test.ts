import { describe, expect, it } from 'vitest';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, generalImageQuietSpend, generalImageResultHeadline } from './generalImageCanvasResultCopy';

describe('the compact result copy', () => {
  it('shows only the review’s first sentence, falling back when it has none', () => {
    expect(generalImageResultHeadline('  Added a balloon.  Checked the edges. ', 'Other')).toBe('Added a balloon.');
    expect(generalImageResultHeadline('', 'Added a balloon')).toBe('Added a balloon');
    expect(generalImageResultHeadline('', '')).toBe(COPY.resultReady);
    expect(generalImageResultHeadline('x'.repeat(300), '')).toHaveLength(218);
  });
  it('hides an unused allowance and keeps model and image reservations separate', () => {
    expect(generalImageQuietSpend(0, 1_500_000, 0, 1_000_000)).toBeNull();
    expect(generalImageQuietSpend(210_000, 1_500_000, 0, null)).toBe('Up to $0.21 of your $1.50 limit');
    expect(generalImageQuietSpend(0, 1_500_000, 400_000, 1_000_000)).toBe('Up to $0.40 of your $1.00 image limit');
    expect(generalImageQuietSpend(210_000, 1_500_000, 400_000, 1_000_000)).toContain(' · ');
    expect(generalImageQuietSpend(0, 1_500_000, 400_000, null)).toBeNull();
  });
});
