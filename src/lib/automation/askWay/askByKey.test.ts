import { expect, it, vi } from 'vitest';

import type { PlatformAskWaySection } from '@/lib/platform/host/platformHost';

import { looksByKey } from './askByKey';

let atOnce = 0, most = 0;
vi.mock('@/lib/export/exportFormats', () => ({ encodePixelsToBlob: async ({ width }: { width: number }) => { atOnce += 1; most = Math.max(most, atOnce); await new Promise((done) => { setTimeout(done, 40 - width * 10); }); atOnce -= 1; return new Blob([new Uint8Array([width])]); } }));

/** What the desk does with an answer that did not come is told by these marks (askDesk/takeDesk.ts), whichever way was asked. */
it.each([['failed', true, undefined], ['timeout', true, undefined], ['too-long', undefined, true], ['limit', undefined, undefined], ['no-credit', undefined, undefined]] as const)('marks “%s” for whoever asks again', async (why, isPassing, isCut) => {
  const onSpent = vi.fn(), shell = { ask: vi.fn(() => Promise.resolve({ ok: true, value: { why, usd: 0.02 } })), cancel: vi.fn(() => Promise.resolve({ ok: true, value: null })) } as unknown as PlatformAskWaySection;
  const error = await looksByKey(shell, { wish: 'one', mostUsd: 0.5, once: false, onSpent })({ for: 'desk', model: 'large', page: 'The page.', words: 'A step.', pictures: [] }, new AbortController().signal).then(() => null, (one: unknown) => one as { isPassing?: true; isCut?: true; usd: number });
  expect([error?.isPassing, error?.isCut, error?.usd]).toEqual([isPassing, isCut, 0.02]);
  expect(onSpent).toHaveBeenCalledWith(0.02);
});

it('packs the pictures of a question side by side, and sends them in their order', async () => {
  const ask = vi.fn((_question: { readonly images?: readonly Uint8Array[] }) => Promise.resolve({ ok: true, value: { text: 'Fine.', usd: 0.001 } })), shell = { ask, cancel: vi.fn() } as unknown as PlatformAskWaySection;
  // The first takes longest.
  await looksByKey(shell, { wish: 'one', mostUsd: 0.5, once: false, onSpent: vi.fn() })({ for: 'result', model: 'small', page: 'The page.', words: 'Look.', pictures: [1, 2, 3].map((width) => ({ width, height: 1, data: new Uint8ClampedArray(width * 4) })) }, new AbortController().signal);
  expect([ask.mock.calls[0]![0].images?.map(([first]) => first), most]).toEqual([[1, 2, 3], 3]);
});
