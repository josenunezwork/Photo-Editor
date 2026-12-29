import { afterEach, expect, it, vi } from 'vitest';

const host = vi.hoisted(() => ({ files: null as null | { arrived: (request: unknown) => Promise<unknown> } }));
vi.mock('@/lib/platform/host/platformHost', () => ({ getPlatformHost: () => host }));
const started = vi.hoisted(() => [] as number[]);
vi.mock('./exportFormats', () => ({ downloadBlob: () => { started.push(Date.now()); return 'blob:app/1'; } }));

import { exportDeliveryReason } from './exportDeliveryOutcome';
import { saveToDownloads } from './saveToDownloads';

afterEach(() => { host.files = null; });

it('settles in a browser once the download was asked for', async () => {
  await expect(saveToDownloads(new Blob(['abc']), 'mug.png')).resolves.toBeUndefined();
});

it('settles in the Mac app only when the whole file arrived', async () => {
  const arrived = vi.fn(async (): Promise<unknown> => ({ ok: true, value: { state: 'saved' } }));
  host.files = { arrived };
  await saveToDownloads(new Blob(['abc']), 'mug.png');
  expect(arrived).toHaveBeenCalledWith({ url: 'blob:app/1', bytes: 3 });

  for (const state of ['stopped', 'missing', 'incomplete', 'unknown']) {
    arrived.mockResolvedValueOnce({ ok: true, value: { state } });
    const error: unknown = await saveToDownloads(new Blob(['abc']), 'mug.png').catch((cause: unknown) => cause);
    expect(error).toMatchObject({ shortfall: state });
    // The export window shows this reason, whatever stage the export had reached.
    expect(exportDeliveryReason(error, 'request-unconfirmed')).toBe((error as Error).message);
  }
  arrived.mockResolvedValueOnce({ ok: false, code: 'unavailable' });
  await expect(saveToDownloads(new Blob(['abc']), 'mug.png')).rejects.toMatchObject({ shortfall: 'unknown' });
});

it('starts no more than ten downloads in any second: the browser drops the others without a word', async () => {
  vi.useFakeTimers({ now: Date.now() + 60_000 });
  try {
    started.length = 0;
    const all = (async () => { for (let at = 0; at < 40; at++) await saveToDownloads(new Blob(['abc']), `${String(at)}.png`); })();
    await vi.advanceTimersByTimeAsync(10_000);
    await all;
    expect(started).toHaveLength(40);
    expect(started.some((at, index) => (started[index + 10] ?? Infinity) - at < 1000)).toBe(false);
  } finally { vi.useRealTimers(); }
});
