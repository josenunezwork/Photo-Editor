import { expect, it, vi } from 'vitest';

import type { PlatformAskWaySection } from '@/lib/platform/host/platformHost';

import { looksByKey } from './askByKey';

/** What the desk does with an answer that did not come is told by these marks (askDesk/takeDesk.ts), whichever way was asked. */
it.each([['failed', true, undefined], ['timeout', true, undefined], ['too-long', undefined, true], ['limit', undefined, undefined], ['no-credit', undefined, undefined]] as const)('marks “%s” for whoever asks again', async (why, isPassing, isCut) => {
  const onSpent = vi.fn(), shell = { ask: vi.fn(() => Promise.resolve({ ok: true, value: { why, usd: 0.02 } })), cancel: vi.fn(() => Promise.resolve({ ok: true, value: null })) } as unknown as PlatformAskWaySection;
  const error = await looksByKey(shell, { wish: 'one', mostUsd: 0.5, once: false, onSpent })({ for: 'desk', model: 'large', page: 'The page.', words: 'A step.', pictures: [] }, new AbortController().signal).then(() => null, (one: unknown) => one as { isPassing?: true; isCut?: true; usd: number });
  expect([error?.isPassing, error?.isCut, error?.usd]).toEqual([isPassing, isCut, 0.02]);
  expect(onSpent).toHaveBeenCalledWith(0.02);
});
