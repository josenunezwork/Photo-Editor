import { describe, expect, it } from 'vitest';
import { creativeAssignmentAttemptFixtureV1, creativeAssignmentRegionFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createCreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { createCreativePartnerStreamedPreservationV1, type CreativePartnerPreservationProfileV1, type CreativePartnerPreservationTileV1 } from './streamedPreservation';
import type { CreativePartnerNativeStorageV1, CreativePartnerTileRectV1 } from './tileCoverage';
function setup(storage: CreativePartnerNativeStorageV1 = 'rgba16f-float32', profile: CreativePartnerPreservationProfileV1 = 'preserve-unit', width = 9, height = 5, polarity: 'edit-inside' | 'protect-inside' = 'edit-inside') {
  const fixture = creativeAssignmentAttemptFixtureV1(); const attempt = { ...fixture, source: { ...fixture.source, width, height } };
  const frame: CreativeAssignmentFrameV1 = { frameId: 'frame-2', branchId: 'branch-2', graphDigest: 'b'.repeat(64), attempt, renderGeneration: 2, quality: 'exact' };
  const region = { ...creativeAssignmentRegionFixtureV1(), source: { ...attempt.source }, width, height, maskDigest: `a8:${width}x${height}:${width * height}:1:2`, polarity };
  const pool = createCreativePartnerProofBufferPoolV1()!, controller = new AbortController(); let live = true;
  const input = { frame, region, profile, storage, pool, signal: controller.signal, isCurrent: () => live };
  const stream = createCreativePartnerStreamedPreservationV1(input)!;
  return { stream, pool, controller, input, stale: () => { live = false; } };
}
/** Independent analytic fixture: upper rows protected, lower rows edited, one feathered column. */
function tileData(tile: CreativePartnerTileRectV1, storage: CreativePartnerNativeStorageV1, profile: CreativePartnerPreservationProfileV1, polarity: 'edit-inside' | 'protect-inside' = 'edit-inside'): CreativePartnerPreservationTileV1 {
  const length = tile.width * tile.height * 4;
  const make = () => storage === 'rgba8' ? new Uint8Array(length) : new Float32Array(length);
  const reference = make(), baseline = make(), edited = make(), candidate = make(), mask = new Uint8Array(length / 4);
  const scale = storage === 'rgba8' ? 255 : 1;
  for (let y = 0; y < tile.height; y += 1) for (let x = 0; x < tile.width; x += 1) {
    const alpha = y < Math.floor(tile.height / 2) ? 0 : x === 0 ? 128 : 255;
    mask[y * tile.width + x] = polarity === 'edit-inside' ? alpha : 255 - alpha;
    const nativeIndex = ((tile.height - 1 - y) * tile.width + x) * 4;
    for (let channel = 0; channel < 4; channel += 1) {
      const r = channel === 3 ? 1 : 0.2, b = channel === 3 ? 1 : profile === 'composition-hdr' ? 0.4 : r, e = channel === 3 ? 1 : 0.8;
      const store = (value: number) => storage === 'rgba8' ? Math.round(value * scale) : value;
      reference[nativeIndex + channel] = store(r); baseline[nativeIndex + channel] = store(b); edited[nativeIndex + channel] = store(e);
      const outside = profile === 'composition-hdr' ? b : r;
      candidate[nativeIndex + channel] = store(outside + alpha / 255 * (e - outside));
    }
  }
  return { tile, reference, baseline, edited, candidate, mask };
}
describe('streamed exhaustive preservation evidence', () => {
  it.each(['rgba8', 'rgba16f-float32'] as const)('checks every channel, partial tiles and orientation in %s', storage => {
    for (const profile of ['preserve-unit', 'preserve-hdr', 'composition-hdr'] as const) {
      const { stream, pool } = setup(storage, profile, 257, 259);
      while (stream.next()) expect(stream.consume(tileData(stream.next()!, storage, profile))).toBe(true);
      const report = stream.finish()!;
      expect(report.examinedPixels).toBe(257 * 259); expect(report.examinedChannels).toBe(257 * 259 * 4);
      expect(report.protectedChannels).toBeGreaterThan(0); expect(report.correlationDigest).toMatch(/^cp-numerical-tiles-v2:/);
      expect(pool.snapshot().reservedBytes).toBe(0); expect(stream.finish()).toBeNull();
    }
  });
  it('applies protect polarity once and snapshots caller metadata and pixels', () => {
    const { stream, input } = setup('rgba8', 'preserve-unit', 9, 5, 'protect-inside');
    const data = tileData(stream.next()!, 'rgba8', 'preserve-unit', 'protect-inside');
    expect(stream.consume(data)).toBe(true); data.candidate.fill(0); data.mask.fill(0);
    Object.defineProperty(input.frame.attempt.source, 'width', { value: 1 });
    const report = stream.finish()!; expect(report.frame.attempt.source.width).toBe(9); expect(report.examinedChannels).toBe(180);
  });
  it('correlates all native words even when a role does not affect the editable output', () => {
    const digests = [];
    for (const role of [null, 'reference', 'baseline'] as const) {
      const { stream } = setup(); const data = tileData(stream.next()!, 'rgba16f-float32', 'preserve-unit');
      // Bottom native row, second pixel is fully edited, so reference/parent may differ there.
      if (role) data[role][4] = 0.2000001;
      expect(stream.consume(data)).toBe(true); digests.push(stream.finish()!.correlationDigest);
    }
    expect(new Set(digests).size).toBe(3);
  });
  it('requires all tiles and permanently rejects repeated or misplaced tiles', () => {
    const missing = setup('rgba8', 'preserve-unit', 257, 1); expect(missing.stream.finish()).toBeNull(); expect(missing.pool.snapshot().reservedBytes).toBe(0);
    const repeated = setup('rgba8', 'preserve-unit', 257, 1); const data = tileData(repeated.stream.next()!, 'rgba8', 'preserve-unit');
    expect(repeated.stream.consume(data)).toBe(true); expect(repeated.stream.consume(data)).toBe(false); expect(repeated.stream.finish()).toBeNull();
  });
  it('requires exact protected channels and an unchanged protected parent', () => {
    for (const role of ['baseline', 'candidate'] as const) {
      const { stream } = setup(); const data = tileData(stream.next()!, 'rgba16f-float32', 'preserve-unit');
      data[role][(5 - 1) * 9 * 4] += 0.00001;
      expect(stream.consume(data)).toBe(false); expect(stream.snapshot().failure).toBe('protected-mismatch');
    }
  });
  it('rejects hidden nonfinite, out-of-envelope, nonopaque and wrong native format values', () => {
    for (const bad of [NaN, Infinity, -1, 2]) {
      const { stream } = setup(); const data = tileData(stream.next()!, 'rgba16f-float32', 'preserve-unit'); data.reference[0] = bad;
      expect(stream.consume(data)).toBe(false); expect(stream.snapshot().failure).toBe('native-values');
    }
    const alpha = setup(); const data = tileData(alpha.stream.next()!, 'rgba16f-float32', 'preserve-unit'); data.reference[3] = 0.9;
    expect(alpha.stream.consume(data)).toBe(false);
    const format = setup(); expect(format.stream.consume(tileData(format.stream.next()!, 'rgba8', 'preserve-unit'))).toBe(false);
  });
  it('rejects incorrect feather blends and altered mask orientation', () => {
    const feather = setup(); const data = tileData(feather.stream.next()!, 'rgba16f-float32', 'preserve-unit'); data.candidate[0] = 0.2;
    expect(feather.stream.consume(data)).toBe(false); expect(feather.stream.snapshot().failure).toBe('blend-mismatch');
    const orientation = setup(); const wrong = tileData(orientation.stream.next()!, 'rgba16f-float32', 'preserve-unit'); wrong.mask.reverse();
    expect(orientation.stream.consume(wrong)).toBe(false);
  });
  it('releases reservations on cancellation, source drift, pool loss and explicit disposal', () => {
    const abort = setup(); abort.controller.abort(); expect(abort.pool.snapshot().reservedBytes).toBe(0); expect(abort.stream.next()).toBeNull(); expect(abort.stream.snapshot().failure).toBe('cancelled');
    const stale = setup(); stale.stale(); expect(stale.stream.next()).toBeNull(); expect(stale.stream.snapshot().failure).toBe('stale');
    const disposed = setup(); disposed.stream.dispose(); expect(disposed.stream.next()).toBeNull();
    const lost = setup(); lost.pool.dispose(); expect(lost.stream.finish()).toBeNull();
    for (const value of [abort, stale, disposed, lost]) expect(value.pool.snapshot().reservedBytes).toBe(0);
  });
  it('rechecks a resource revocation triggered by the host currentness callback', () => {
    const { input, stream, pool } = setup(); stream.dispose(); let revoke = false;
    const consumer = createCreativePartnerStreamedPreservationV1({ ...input, isCurrent: () => { if (revoke) pool.dispose(); return true; } })!;
    expect(consumer.consume(tileData(consumer.next()!, 'rgba16f-float32', 'preserve-unit'))).toBe(true);
    revoke = true; expect(consumer.finish()).toBeNull(); expect(consumer.snapshot().failure).toBe('released');
  });
  it('refuses progressive evidence and reserves only one reusable tile', () => {
    const { input, stream, pool } = setup('rgba16f-float32', 'composition-hdr', 6000, 4000);
    expect(stream.snapshot().privateBytes).toBe(256 * 256 * 65); stream.dispose();
    expect(createCreativePartnerStreamedPreservationV1({ ...input, frame: { ...input.frame, quality: 'progressive' } })).toBeNull();
    expect(pool.snapshot().reservedBytes).toBe(0);
  });
});
