import { afterEach, expect, it, vi } from 'vitest';
import decode from 'jpeg-js/lib/decoder.js';
import { decodeSource } from './admission';
import { decodeJpeg, jpegReservation, JPEG_ALLOCATION } from './jpegDecode';
import { LIMITS } from './contract';
vi.mock('jpeg-js/lib/decoder.js', () => ({ default: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.resetAllMocks(); });
function workerRealm() { class Scope {} vi.stubGlobal('WorkerGlobalScope', Scope); vi.stubGlobal('self', new Scope()); }
it('refuses unsupported and overbound inputs without invoking the decoder', async () => {
  workerRealm();
  await expect(decodeSource(new Uint8Array([255, 216, 255, 217]))).rejects.toThrow('jpeg-trailing-or-empty');
  expect(decode).not.toHaveBeenCalled();
  expect(() => jpegReservation(LIMITS.sourceBytes + 1, { width: 1, height: 1 })).toThrow('source-bytes-limit');
  expect(() => jpegReservation(12, { width: 3000, height: 3000 })).toThrow('source-dimensions-limit');
  expect(jpegReservation(LIMITS.sourceBytes, { width: 4000, height: 2000 })).toBe(JPEG_ALLOCATION.decoderBytes + 2 * LIMITS.sourceBytes + 32_000_000);
  expect(LIMITS.retainedBytes).toBe(64 * 1024 ** 2);
});
it('uses the exact CLI options with the narrower source cap and reports allocation refusal', () => {
  workerRealm(); vi.mocked(decode).mockImplementation(() => { throw new Error('maxMemoryUsageInMB limit exceeded by at least 1MB'); });
  const bytes = new Uint8Array(12);
  expect(() => decodeJpeg(bytes, { width: 1, height: 1 })).toThrow('jpeg-memory-limit');
  expect(decode).toHaveBeenCalledExactlyOnceWith(bytes, { useTArray: true, formatAsRGBA: true, tolerantDecoding: false, maxResolutionInMP: 8, maxMemoryUsageInMB: 256 });
});
it('does not enter the synchronous decoder on the UI thread', () => {
  expect(() => decodeJpeg(new Uint8Array(12), { width: 1, height: 1 })).toThrow('jpeg-worker-required');
  expect(decode).not.toHaveBeenCalled();
});
it('reports decoder allocation refusal as held outcomes for every requested JPEG size', async () => {
  workerRealm();
  const jpeg = await import('jpeg-js');
  const { processPack } = await import('./process');
  const data = new Uint8Array(16 * 16 * 4).fill(255);
  const bytes = jpeg.encode({ width: 16, height: 16, data }, 90).data;
  vi.mocked(decode).mockImplementation(() => { throw new RangeError('allocation refused'); });
  const replies: Parameters<Parameters<typeof processPack>[1]>[0][] = [];
  await processPack({ generation: 'allocation', srgb: true, files: [new File([new Uint8Array(bytes)], 'baseline.jpg')],
    targets: [{ name: 'square', width: 8, height: 8 }, { name: 'portrait', width: 8, height: 12 }] }, reply => replies.push(reply));
  expect(replies).toMatchObject([{ outcome: { state: 'held', reason: 'jpeg-memory-limit' } },
    { outcome: { state: 'held', reason: 'jpeg-memory-limit' } }, { done: true }]);
  expect(decode).toHaveBeenCalledOnce();
});
