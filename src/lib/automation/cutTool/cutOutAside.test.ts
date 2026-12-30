import { expect, it, vi } from 'vitest';

import type { Pixels } from '@/lib/automation/askChain/types';

import { cutOut } from './cutOut';
import { cutOutAside, type CutWorker } from './cutOutAside';

const WIDE = 240, TALL = 180;
const isCup = (x: number, y: number): boolean => x >= 80 && x < 150 && y >= 50 && y < 140;
const photo: Pixels = { width: WIDE, height: TALL, data: Uint8ClampedArray.from({ length: WIDE * TALL * 4 }, (_, i) => { const p = i >> 2; return i % 4 === 3 ? 255 : isCup(p % WIDE, Math.floor(p / WIDE)) ? [170, 40, 40][i % 4]! : 228; }) };
/** What is not the gray ground, wherever the part lies. */
const find = vi.fn(({ data, height, width }: Pixels): Promise<Uint8Array> => Promise.resolve(Uint8Array.from({ length: width * height }, (_, p) => (data[p * 4 + 1]! < 128 ? 255 : 0))));
const ask = { photo, thing: 'the cup', box: { left: 78, top: 48, right: 152, bottom: 142 }, find };

/** The real worker's code on this side, with everything copied on its way as between two threads. */
async function worker(): Promise<CutWorker & { readonly isEnded: () => boolean }> {
  vi.resetModules();
  const inside: { onmessage: ((event: { data: unknown }) => void) | null; postMessage: (said: unknown) => void } = { onmessage: null, postMessage: (said) => { const data = structuredClone(said); queueMicrotask(() => { if (!isEnded) outside.onmessage?.call(outside as never, { data } as MessageEvent); }); } };
  let isEnded = false;
  const outside: CutWorker = { onmessage: null, onerror: null, terminate: () => { isEnded = true; }, postMessage: (said: unknown) => { const data = structuredClone(said); queueMicrotask(() => inside.onmessage?.({ data })); } };
  vi.stubGlobal('self', inside);
  await import('./cutOut.worker');
  return Object.assign(outside, { isEnded: () => isEnded });
}

it('gives the very cut that the page itself would make, and ends its worker', async () => {
  const one = await worker(), aside = await cutOutAside(() => one)(ask, new AbortController().signal), here = await cutOut(ask, new AbortController().signal);
  expect(aside).toEqual(here); expect(aside.ok).toBe(true); expect(one.isEnded()).toBe(true);
});
it('hands the error of a finder on as it was, so that whoever tells unsent from paid still can', async () => {
  const lost = new TypeError('gone'), one = await worker();
  await expect(cutOutAside(() => one)({ ...ask, find: () => Promise.reject(lost) }, new AbortController().signal)).rejects.toBe(lost);
  expect(one.isEnded()).toBe(true);
});
it('ends at once when it is stopped', async () => {
  const stop = new AbortController(), one = await worker(), cut = cutOutAside(() => one)({ ...ask, find: () => { stop.abort(); return new Promise(() => undefined); } }, stop.signal);
  await expect(cut).rejects.toThrow(); expect(one.isEnded()).toBe(true);
});
