import { afterEach, describe, expect, it, vi } from 'vitest';
import { decodeStoredCandidate, encodeStoredCandidate } from './projectMethodCandidateCodec';
import type { ProjectMethodCandidateRecord } from './projectMethodTypes';

type Candidate = ProjectMethodCandidateRecord['candidate'];

function noisy(length: number, seed: number): Uint8Array {
  const out = new Uint8Array(length);
  let x = seed >>> 0 || 1;
  for (let i = 0; i < length; i += 1) { x ^= x << 13; x ^= x >>> 17; x ^= x << 5; out[i] = x & 255; }
  return out;
}

/** A record whose source plane is exactly 8 MiB: a noisy subject square on a flat background. */
function eightMiBRecord(): ProjectMethodCandidateRecord {
  const width = 2048, height = 1024, pixels = width * height;
  const rgba = new Uint8Array(pixels * 4).fill(240);
  const mask = new Uint8Array(pixels);
  const noise = noisy(pixels, 7);
  for (let y = height >> 2; y < (3 * height) >> 2; y += 1) {
    for (let x = width >> 2; x < (3 * width) >> 2; x += 1) {
      const i = y * width + x;
      mask[i] = 255;
      rgba.set([noise[i]!, noise[(i + 1) % pixels]!, noise[(i + 2) % pixels]!, 255], i * 4);
    }
  }
  const candidate: Candidate = {
    source: { width, height, rgba, identity: 'photo-a', revision: 'r1', decoder: 'png', orientation: 1, profile: 'srgb' },
    width, height, mask,
    transform: { scale: 1, x: 0, y: 0 } as unknown as Candidate['transform'],
    background: [255, 255, 255], shadow: 'none', shadowAlpha: null, effects: [],
    preview: { width: 8, height: 8, rgba: noisy(256, 5) },
  };
  return {
    id: 'method:job:0', jobId: 'job', ordinal: 0, candidate, nativePixels: null,
    receipt: { pixelDigest: 'a'.repeat(64), checks: [], failures: [] } as unknown as ProjectMethodCandidateRecord['receipt'],
    payloadDigest: 'b'.repeat(64),
  };
}

afterEach(() => { vi.restoreAllMocks(); });

describe('encoding in the run worker', () => {
  it('an 8 MiB plane encoded without slice waits makes no timer call and stores the same bytes as the yielding path', async () => {
    const record = eightMiBRecord();
    expect(record.candidate.source.rgba.byteLength).toBe(8 << 20);
    const timer = vi.spyOn(globalThis, 'setTimeout');
    const worker = await encodeStoredCandidate(record, { yieldBetweenSlices: false });
    expect(timer).not.toHaveBeenCalled();
    const yielding = await encodeStoredCandidate(record);
    // The default (main-thread fallback) still waits after every 1 MiB slice.
    expect(timer.mock.calls.length).toBeGreaterThanOrEqual(8);
    expect(worker.storedBytes).toBe(yielding.storedBytes);
    expect(worker.row.candidate.source.rgba.byteLength).toBe(yielding.row.candidate.source.rgba.byteLength);
    expect(Buffer.from(worker.row.candidate.source.rgba.deflateRaw).equals(Buffer.from(yielding.row.candidate.source.rgba.deflateRaw))).toBe(true);
    expect(Buffer.from(worker.row.candidate.mask.deflateRaw).equals(Buffer.from(yielding.row.candidate.mask.deflateRaw))).toBe(true);
    const decoded = await decodeStoredCandidate(structuredClone(worker.row));
    expect(decoded).not.toBeNull();
    expect(Buffer.from(decoded!.candidate.source.rgba).equals(Buffer.from(record.candidate.source.rgba))).toBe(true);
    expect(Buffer.from(decoded!.candidate.mask).equals(Buffer.from(record.candidate.mask))).toBe(true);
  });
});
