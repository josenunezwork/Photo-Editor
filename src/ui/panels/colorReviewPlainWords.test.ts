import { describe, expect, it } from 'vitest';
import { CAPTURED_COLOR_COMPARISON_COPY } from './color-comparison-lazy/capturedColorComparisonCopy';
import { EFFECT_COLOR_EDITOR_COPY } from './effect-color-review-lazy/effectColorReviewCopy';
import { RAMP_EDITOR_COPY } from './gradient-ramp-lazy/gradientRampReviewCopy';
import { EFFECT_COLOR_REVIEW_COPY } from './properties/effectColorReviewCopy';
import { GRADIENT_RAMP_REVIEW_COPY } from './properties/gradientRampReviewCopy';

// The ramp, effect-color and captured-color dialogs use the same plain words as the layer and Properties panels:
// no engineering terms, and one name for each button and each kind of saved color.
const JARGON = /\b(native|retired?|retires|explicitly|dispatched|metadata|normali[sz]\w*|readback|eligible|qualif\w*|members?|candidate|no longer current|ancestry|detached|readouts?|snapshots?|retained|coverage)\b/i;

// One argument that reads as a string, a role and a captured color, so every copy function can run.
const SAMPLE = Object.assign(new String('text'), { name: 'Sky', hex: '#3b82f6', ratioText: '4.5:1', rating: 'AA' });

/** Every string value, plus what each copy function returns for sample arguments. */
function strings(copy: Record<string, unknown>): string[] {
  return Object.values(copy).flatMap(value => {
    if (typeof value === 'string') return [value];
    if (typeof value === 'function') return [String((value as (...a: unknown[]) => unknown)(SAMPLE, SAMPLE, SAMPLE))];
    if (value && typeof value === 'object') return strings(value as Record<string, unknown>);
    return [];
  });
}

describe('color review plain words', () => {
  it('the ramp and effect-color dialogs use plain words', () => {
    const all = [RAMP_EDITOR_COPY, GRADIENT_RAMP_REVIEW_COPY, EFFECT_COLOR_EDITOR_COPY, EFFECT_COLOR_REVIEW_COPY].flatMap(strings);
    expect(all.length).toBeGreaterThan(50);
    expect(all.filter(line => JARGON.test(line))).toEqual([]);
    expect(EFFECT_COLOR_REVIEW_COPY.pinned(2)).toBe('Saved pick 2');
  });

  it('the captured-color comparison uses plain words', () => {
    const all = strings(CAPTURED_COLOR_COMPARISON_COPY);
    expect(all.filter(line => JARGON.test(line))).toEqual([]);
    expect(CAPTURED_COLOR_COMPARISON_COPY.pinned).toBe('Saved pick');
  });

  it('the swatches read Original / New', () => {
    expect([EFFECT_COLOR_EDITOR_COPY.original, EFFECT_COLOR_EDITOR_COPY.candidate]).toEqual(['Original', 'New']);
    expect([RAMP_EDITOR_COPY.original, RAMP_EDITOR_COPY.candidate]).toEqual(['Original Ramp', 'New Ramp']);
    expect(EFFECT_COLOR_EDITOR_COPY.groups.captured).toBe('Picked Colors');
  });

  it('each dialog dismiss button keeps one name while loading and once open', () => {
    expect(GRADIENT_RAMP_REVIEW_COPY.closeLoading).toBe(RAMP_EDITOR_COPY.cancel);
    expect(EFFECT_COLOR_REVIEW_COPY.closeLoading).toBe(EFFECT_COLOR_EDITOR_COPY.cancel);
    expect(RAMP_EDITOR_COPY.cancel).toBe('Cancel');
  });
});
