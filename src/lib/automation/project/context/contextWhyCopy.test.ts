import { describe, expect, it } from 'vitest';
import { CONTEXT_HOLD_REASONS } from './contextTypes';
import { contextWhySentence, holdReasonPhrase, reasonPhrase } from './contextWhyCopy';

describe('contextWhyCopy reason names', () => {
  it('gives the check reasons their own plain words, never "a check"', () => {
    expect(reasonPhrase('product-body-altered')).toBe('a change to the product itself');
    expect(reasonPhrase('method-check-failed')).toBe('a look step that did not pass');
    expect(reasonPhrase('failed-checks')).toBe('a result that did not pass its checks');
  });

  it('names cutout, marks, tone and size holds, and keeps margin text and size as they were', () => {
    expect(reasonPhrase('not-separated')).toBe('the cutout');
    expect(reasonPhrase('logo-differs')).toBe('logos or text');
    expect(reasonPhrase('shadow-policy-conflict')).toBe('tone');
    expect(reasonPhrase('margin-text')).toBe('margin text');
    expect(reasonPhrase('source-enlargement-required')).toBe('size');
  });

  it('falls back to "a check" only for a reason with no plain name', () => {
    for (const reason of CONTEXT_HOLD_REASONS) {
      expect(reasonPhrase(reason)).toBe(holdReasonPhrase(reason) ?? 'a check');
      expect(reasonPhrase(reason)).not.toMatch(/[a-z]+-[a-z]+/u);
    }
    expect(reasonPhrase('duplicate-helper')).toBe('a check');
  });

  it('uses the shared name in an adjustment sentence', () => {
    expect(contextWhySentence({ outcome: 'keep-size', reason: 'not-separated', photos: 2, runs: 1, tighten: true }))
      .toBe('Checking these first: 2 photos held for the cutout were fixed by hand or in Ask after they were released, in the last run.');
  });
});
