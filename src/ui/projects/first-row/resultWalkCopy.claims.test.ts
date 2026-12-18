import { describe, expect, it } from 'vitest';
import { RESULT_WALK_COPY } from './resultWalkCopy';

const NEVER_WORDS = ['kind', 'rule', 'taught', 'learned', 'proof', 'proven', 'held', 'brief', 'delivery', 'step', 'tool', 'computed',
  'generated', 'free', 'confidence', 'shelf', 'stale', 'unlike', 'different', 'outlier'];

/** Every string the walk can draw, with the counted forms filled in at their edges. */
function everyString(): string[] {
  const out: string[] = [];
  for (const value of Object.values(RESULT_WALK_COPY)) {
    if (typeof value === 'string') out.push(value);
    else for (const [i, n] of [[1, 1], [4, 13], [12, 146], [500, 500]] as const) out.push(value(i, n));
  }
  return out;
}

describe('result walk copy', () => {
  it('has none of the never-words and no per cent', () => {
    for (const text of everyString()) {
      for (const word of NEVER_WORDS) expect(text.toLowerCase(), text).not.toMatch(new RegExp(`\\b${word}`));
      expect(text).not.toContain('%');
    }
  });

  it('says check only inside Spot check', () => {
    for (const text of everyString()) {
      expect(text.replace(/Spot check/g, '').toLowerCase(), text).not.toContain('check');
    }
    expect(RESULT_WALK_COPY.spotCheck(4, 13)).toBe('Spot check 4 of 13');
  });

  it('says nothing about how many were right', () => {
    for (const text of everyString()) expect(text.toLowerCase()).not.toMatch(/\b(right|wrong|correct|accura|rate|well done|mistake)/);
  });
});
