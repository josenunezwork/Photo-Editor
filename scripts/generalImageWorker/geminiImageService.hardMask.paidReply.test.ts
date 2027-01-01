import { describe, expect, it } from 'vitest';
import { LIMIT_MS, size, target, nothing, below, drawn } from './geminiImageService.hardMask.testkit';

describe('the mask sent for a photo too large for a soft-zone picture', () => {
  const stripes = (x: number) => Math.floor(x / 24) % 2 ? 12 : -12, flat = () => 0;
  it.each([
    ['stripes', stripes, 0.1, false, 0], ['stripes', stripes, 0.12, false, 0], ['stripes', stripes, 0.12, true, 0],
    ['a plain surface', flat, 0.1, true, 1], ['a plain surface', flat, 0.4, true, 1],
  ] as const)('accepts the paid reply wherever the older mask does: $0, $2 dark, measured $3', async (_name, relief, strength, measured, tight) => {
    const { pasteZone, unmeasured, edited } = drawn([], nothing, target, below(strength, 40), measured, size, relief);
    const older = await edited(unmeasured), now = await edited(pasteZone);
    expect(older).toMatchObject({ refused: null, tight: 0 });
    expect(now).toMatchObject({ refused: null, tight });
    expect(now.sentMask === older.sentMask).toBe(tight === 0);
  }, LIMIT_MS);
});
