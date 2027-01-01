import { expect, it, vi } from 'vitest';
import { writePsdUint8Array, type Psd } from 'ag-psd';
import { writePhotoshopApart, type PhotoshopWriteWorker } from './photoshopWriteApart';

const options = { compress: false, generateThumbnail: false, logMissingFeatures: false, noBackground: true };
const pixels = (seed: number) => ({ width: 40, height: 30, data: Uint8ClampedArray.from({ length: 4800 }, (_, i) => (i * seed) & 255) });
const file = (): Psd => {
  const shared = pixels(7);
  return { width: 40, height: 30, imageData: pixels(3), children: [
    { name: 'Group', children: [{ name: 'A', left: 0, top: 0, imageData: shared }] },
    { name: 'B', left: 0, top: 0, imageData: shared, mask: { left: 0, top: 0, imageData: pixels(5) } },
  ] };
};
/** The worker's own half, run here, with pixels that really move over. */
function worker(): PhotoshopWriteWorker {
  const self: PhotoshopWriteWorker = { onmessage: null, onerror: null, terminate: vi.fn(),
    postMessage: (message: unknown, transfer?: unknown) => {
      const { psd, options: how } = structuredClone(message, { transfer: transfer as ArrayBuffer[] }) as { psd: Psd; options: typeof options };
      queueMicrotask(() => self.onmessage?.call(self as Worker, { data: { data: writePsdUint8Array(psd, how) } } as MessageEvent));
    } };
  queueMicrotask(() => self.onmessage?.call(self as Worker, { data: { ready: true } } as MessageEvent));
  return self;
}

it('writes the same bytes as the page would', async () => {
  const wanted = writePsdUint8Array(file(), options), given = file();
  expect(Buffer.compare(await writePhotoshopApart(given, options, undefined, worker), wanted)).toBe(0);
  expect(given.imageData!.data.length).toBe(0);
});

it('writes here when no worker starts', async () => {
  const wanted = writePsdUint8Array(file(), options);
  expect(Buffer.compare(await writePhotoshopApart(file(), options, undefined, () => { throw new Error('refused'); }), wanted)).toBe(0);
});

it('ends the worker when the person stops', async () => {
  const stop = new AbortController(), silent: PhotoshopWriteWorker = { onmessage: null, onerror: null, terminate: vi.fn(), postMessage: vi.fn() };
  const written = writePhotoshopApart(file(), options, stop.signal, () => silent);
  stop.abort();
  await expect(written).rejects.toMatchObject({ name: 'AbortError' });
  expect(silent.terminate).toHaveBeenCalledOnce();
});
