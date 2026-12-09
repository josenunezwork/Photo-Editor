import { describe, expect, it, vi } from 'vitest';
import { createPaidPatchCache } from './paidPatchCache';

function request() {
  const width = 256, height = 256;
  return {
    sourceSha256: 'a'.repeat(64),
    recipient: 'provider:model:revision',
    source: { generative: { prompt: 'Continue the surface.', refs: [] } },
    crop: { width, height, roi: { x: 12, y: 16, width, height }, data: new Uint8Array(width * height * 4).fill(96) },
    alpha: new Uint8Array(width * height).fill(255),
    ring: new Uint8Array(width * height),
    isCurrent: () => true,
  };
}

describe('session paid patches', () => {
  it('returns two zero-dispatch copies after one checked result', async () => {
    const cache = createPaidPatchCache();
    const input = request();
    const result = { ...input.crop, data: input.crop.data.map(value => value + 1) };
    const send = vi.fn(async () => result);
    expect(await cache.run(input, send)).toEqual(result);
    await expect(cache.run(input)).rejects.toThrow('no longer cached');
    cache.accept(input.source);

    const times: number[] = [];
    for (let step = 0; step < 2; step++) {
      const start = performance.now();
      const hit = await cache.run(request());
      times.push(performance.now() - start);
      expect(hit).toEqual(result);
      hit.data.fill(0);
    }
    expect(send).toHaveBeenCalledTimes(1);
    console.info('Paid patch memo reached=3 triggered=2 adversarialRejected=1', { hitMs: times });
  });

  it('refuses a miss when the source, scope, prompt, reference or recipient changes', async () => {
    const cache = createPaidPatchCache();
    const input = request();
    await cache.run(input, () => input.crop);
    cache.accept(input.source);

    const patches = [
      { sourceSha256: 'b'.repeat(64) },
      { recipient: 'provider:model:new-revision' },
      { crop: { ...input.crop, data: input.crop.data.slice().fill(3, 0, 1) } },
      { crop: { ...input.crop, roi: { ...input.crop.roi, x: input.crop.roi.x + 1 } } },
      { alpha: input.alpha.slice().fill(0, 0, 1) },
      { ring: input.ring.slice().fill(255, 0, 1) },
      { source: { generative: { ...input.source.generative, prompt: 'Remove another label.' } } },
      { source: { generative: { ...input.source.generative, refs: ['reference'] } } },
    ];
    for (const patch of patches) {
      await expect(cache.run({ ...input, ...patch })).rejects.toThrow('no longer cached');
    }
    await expect(createPaidPatchCache().run(input)).rejects.toThrow('no longer cached');
    console.info('Paid patch cache isolation reached=9 triggered=9 adversarialRejected=9');
  });

  it('settles a superseded request without making its pixels reusable', async () => {
    const cache = createPaidPatchCache();
    const input = request();
    let current = true;
    const dispatch = vi.fn(async () => {
      current = false;
      return input.crop;
    });
    await expect(cache.run({ ...input, isCurrent: () => current }, dispatch)).rejects.toThrow('no longer current');
    expect(dispatch).toHaveBeenCalledTimes(1);
    expect(cache.isAccepted(input.source)).toBe(false);
    await expect(cache.run(input)).rejects.toThrow('no longer cached');
    await expect(cache.run({ ...input, isCurrent: () => current }, dispatch)).rejects.toThrow('no longer current');
    expect(dispatch).toHaveBeenCalledTimes(1);
    console.info('Paid patch epoch reached=2 triggered=2 adversarialRejected=2');
  });
});

describe('surgical claim', () => {
  it('claims once per photo and layer id, and reading the claim never claims', () => {
    const cache = createPaidPatchCache();
    const sha = 'a'.repeat(64);
    expect(cache.hasSurgicalAttempt(sha, 'L1')).toBe(false);
    expect(cache.hasSurgicalAttempt(sha, 'L1')).toBe(false);
    expect(cache.claimSurgicalAttempt(sha, 'L1')).toBe(true);
    expect(cache.claimSurgicalAttempt(sha, 'L1')).toBe(false);
    expect(cache.hasSurgicalAttempt(sha, 'L1')).toBe(true);
    // A different layer id, or the same id on another photo, keeps its own one claim.
    expect(cache.claimSurgicalAttempt(sha, 'L1b')).toBe(true);
    expect(cache.claimSurgicalAttempt('b'.repeat(64), 'L1')).toBe(true);
  });
});
