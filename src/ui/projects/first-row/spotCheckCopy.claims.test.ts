import { describe, expect, it } from 'vitest';
import { SPOT_CHECK_COPY } from './spotCheckCopy';

const NEVER = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed', 'generated',
  'free', 'confidence', 'shelf', 'stale', 'unavailable', 'rate', 'accuracy', 'accurate', 'correct', 'correctly', 'right', 'wrong', 'mistake', 'mistakes'];
const NEVER_WORD = new RegExp(`\\b(?:${NEVER.join('|')})s?\\b`, 'i');

function forms(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'function') return [0, 1, 13, 60].flatMap(count => forms((value as (...a: number[]) => unknown)(count, count)));
  return [];
}
const ENTRIES = Object.entries(SPOT_CHECK_COPY).map(([key, value]) => ({ key, texts: forms(value) }));

describe('spot check copy', () => {
  it('reads every sentence of the table', () => {
    expect(ENTRIES.length).toBe(Object.keys(SPOT_CHECK_COPY).length);
    for (const entry of ENTRIES) expect(entry.texts.length, entry.key).toBeGreaterThan(0);
  });

  it.each(ENTRIES)('$key says no per cent, no never-word and no "check"', ({ texts }) => {
    for (const text of texts) {
      expect(text, text).not.toMatch(/%|\bper ?cent\b/i);
      expect(NEVER_WORD.test(text), text).toBe(false);
      expect(/check/i.test(text), text).toBe(false);
    }
  });

  it('says "none" as a word when nothing was changed, and keeps the fixed 3 in the bound sentence', () => {
    expect(SPOT_CHECK_COPY.spot(13, 0)).toBe('You opened 13. You changed none.');
    expect(SPOT_CHECK_COPY.spot(13, 1)).toBe('You opened 13. You changed 1.');
    expect(SPOT_CHECK_COPY.bound(60)).toBe('None changed in 60, which points to fewer than 3 in 60.');
  });
});
