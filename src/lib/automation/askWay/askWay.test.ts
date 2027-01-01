import { expect, it } from 'vitest';

import { KEY_PRICES, mostTokensIn, pictureTokens, pricesFor, usdFor } from './askWay';

const HAIKU = 'claude-haiku-5-5', SONNET = 'claude-sonnet-5-6', NONE = { fresh: 0, written: 0, read: 0, out: 0 }, MILLION = 1_000_000;

it('knows what Anthropic takes for a million tokens, new, kept, read again and answered', () => {
  const each = (model: typeof HAIKU | typeof SONNET, tokens: number): number[] => (['fresh', 'written', 'read', 'out'] as const).map((kind) => Number((usdFor(model, { ...NONE, [kind]: tokens }) * MILLION / tokens).toFixed(6)));
  expect(each(SONNET, MILLION)).toEqual([2, 2.5, 0.1, 10]);
  expect(each(HAIKU, 100_000)).toEqual([0.1, 0.125, 0.01, 0.5]);
});

it('counts all of a longer question to Haiku at the higher price, its kept part and its answer too', () => {
  const { past } = KEY_PRICES[HAIKU].long, at = { fresh: 1000, written: 9000, read: past - 10_000, out: 1000 };
  expect(usdFor(HAIKU, at)).toBeCloseTo((1000 * 0.1 + 9000 * 0.125 + 90_000 * 0.01 + 1000 * 0.5) / MILLION, 9);
  expect(usdFor(HAIKU, { ...at, read: at.read + 1 })).toBeCloseTo((1000 * 0.5 + 9000 * 0.625 + 90_001 * 0.05 + 1000 * 2.5) / MILLION, 9);
  expect([pricesFor(HAIKU, past).out, pricesFor(HAIKU, past + 1).out, pricesFor(SONNET, MILLION).out]).toEqual([0.5, 2.5, 10]);
});

it('reckons rather too many tokens than too few', () => {
  expect(mostTokensIn('abc'.repeat(100), [])).toBe(150);
  // Each digit, each sign and each byte of another script at the worst, and spaces as letters.
  expect(['[12,7]', 'a b ', 'é', 'ཀ', '红', '🧁'].map((text) => mostTokensIn(text, []))).toEqual([6, 2, 2, 3, 2, 4]);
  expect(pictureTokens({ width: 1480, height: 1480 })).toBeGreaterThanOrEqual(1480 * 1480 / 750);
});
