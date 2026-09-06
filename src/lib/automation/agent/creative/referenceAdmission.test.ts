import { describe, expect, it, vi } from 'vitest';
import { admitCreativeLocalReferenceV1, CREATIVE_REFERENCE_SOURCE_BYTES_V1 } from './referenceAdmission';
import type { CreativeReferenceAdmissionInputV1, CreativeReferenceAdmissionPortV1 } from './creativeSessionTypes';

function input(): CreativeReferenceAdmissionInputV1 {
  return { referenceId: 'selected', generation: 1, blob: new Blob(['pixels'], { type: 'image/png' }), signal: new AbortController().signal, isCurrent: () => true };
}
function port(): CreativeReferenceAdmissionPortV1 {
  return { inspect: vi.fn(async () => ({ width: 10, height: 20 })), decode: vi.fn(async () => ({ width: 10, height: 20, release: vi.fn() })), digest: vi.fn(async () => 'a'.repeat(64)) };
}

describe('local reference admission', () => {
  it('admits bounded selected bytes and exposes once-only resource release', async () => {
    const selected = input();
    const ports = port();
    const release = vi.fn();
    ports.decode = vi.fn(async () => ({ width: 10, height: 20, release }));
    const result = await admitCreativeLocalReferenceV1(selected, ports);
    expect(result.code).toBe('admitted');
    if (result.code !== 'admitted') throw new Error('Expected selected reference');
    expect(result.reference).toEqual({ id: 'selected', generation: 1, sha256: 'a'.repeat(64), width: 10, height: 20, byteLength: 6, decodedByteLength: 800, mime: 'image/png' });
    expect(release).not.toHaveBeenCalled();
    result.release(); result.release();
    expect(release).toHaveBeenCalledOnce();
  });

  it('refuses oversized source and decoded dimensions before decoder allocation', async () => {
    const ports = port();
    await expect(admitCreativeLocalReferenceV1({ ...input(), blob: new Blob([new Uint8Array(CREATIVE_REFERENCE_SOURCE_BYTES_V1 + 1)], { type: 'image/png' }) }, ports)).resolves.toEqual({ code: 'refused', reason: 'capacity-refused' });
    expect(ports.inspect).not.toHaveBeenCalled();
    ports.inspect = vi.fn(async () => ({ width: 100000, height: 100000 }));
    await expect(admitCreativeLocalReferenceV1(input(), ports)).resolves.toEqual({ code: 'refused', reason: 'capacity-refused' });
    expect(ports.decode).not.toHaveBeenCalled();
  });

  it('releases a decode that completes after selection cancellation', async () => {
    const abort = new AbortController();
    const release = vi.fn();
    const ports = port();
    ports.decode = vi.fn(async () => { abort.abort(); return { width: 10, height: 20, release }; });
    await expect(admitCreativeLocalReferenceV1({ ...input(), signal: abort.signal }, ports)).resolves.toEqual({ code: 'refused', reason: 'cancelled' });
    expect(release).toHaveBeenCalledOnce();
    expect(ports.digest).not.toHaveBeenCalled();
  });

  it('releases on wrong decoded dimensions, invalid digest and digest failure', async () => {
    for (const failure of ['dimensions', 'digest', 'throw']) {
      const release = vi.fn();
      const ports = port();
      ports.decode = vi.fn(async () => ({ width: failure === 'dimensions' ? 11 : 10, height: 20, release }));
      ports.digest = vi.fn(async () => { if (failure === 'throw') throw new Error('private'); return 'invalid'; });
      await expect(admitCreativeLocalReferenceV1(input(), ports)).resolves.toEqual({ code: 'refused', reason: 'invalid-input' });
      expect(release).toHaveBeenCalledOnce();
    }
  });
});
