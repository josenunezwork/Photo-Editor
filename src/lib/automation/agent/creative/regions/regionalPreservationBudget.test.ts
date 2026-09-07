import { describe, expect, it } from 'vitest';
import { CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1 } from '@/lib/automation/agent/creativePartner/resources/resourceAdmission';
import { CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1 } from '@/lib/automation/agent/creativePartner/resources/tileCoverage';
import { CREATIVE_MAX_PROOF_BYTES_V1, CREATIVE_MAX_SOURCE_PIXELS_V1, CREATIVE_STREAMED_SOURCE_PIXELS_V1,
  creativePreservationAllocationBudgetV1, creativePreservationSourcePixelCapV1, type CreativePreservationProofPathV1 } from './regionalPreservationBudget';

/**
 * Every number below comes from one CP10 carrier-census receipt under
 * `/private/tmp/cp-claude-evidence/proof-accounting/receipts`, produced by
 * `measureCreativeProofPathV1` walking that path with the real adapter, Compositor and compiler
 * (`CP_PROOF_CENSUS=1` cells in `creativePartnerCandidateAdapter.parity.browser.test.ts`).
 *
 * `measured` is the peak simultaneously reachable CPU carrier bytes per pixel that path recorded;
 * `charged` is what the budget bills. Charged keeps the measured carrier count and rounds the
 * measured plane bytes up to the next multiple of four, so a path can never be billed less than it
 * was measured holding, and a term that drifts below its receipt fails here rather than in a browser.
 */
const RECEIPTS: readonly Readonly<{
  path: CreativePreservationProofPathV1; receipt: string; measured: Readonly<{ float: number; byte: number }>;
  charged: Readonly<{ float: number; byte: number }>; conservative?: true;
}>[] = [
  { path: 'region-registry-proof', receipt: 'region-registry-proof-2000x1500-{rgba16f,rgba8}.json',
    measured: { float: 130, byte: 34 }, charged: { float: 157, byte: 49 }, conservative: true },
  { path: 'conservative-default', receipt: 'no receipt: the pre-measurement blanket term',
    measured: { float: 130, byte: 34 }, charged: { float: 157, byte: 49 }, conservative: true },
  { path: 'region-carrier-proof', receipt: 'region-carrier-proof-2000x1500-{rgba16f,rgba8}.json',
    measured: { float: 102, byte: 30 }, charged: { float: 104, byte: 32 } },
  { path: 'masked-stage-proof', receipt: 'masked-stage-proof-{2000x1500,1400x1050}-{rgba16f,rgba8}.json',
    measured: { float: 95, byte: 35 }, charged: { float: 96, byte: 36 } },
  { path: 'frozen-protection', receipt: 'frozen-protection-1400x1050-rgba16f.json, frozen-protection-2000x1500-rgba8.json',
    measured: { float: 151, byte: 43 }, charged: { float: 152, byte: 44 } },
  { path: 'single-frame-capture', receipt: 'manual-capture-2000x1500-{rgba16f,rgba8}.json, provider-capture-2000x1500-{rgba16f,rgba8}.json',
    measured: { float: 48, byte: 12 }, charged: { float: 52, byte: 16 } },
  { path: 'bounded-sample-capture', receipt: 'comparison-capture-2000x1500-{rgba16f,rgba8}.json',
    measured: { float: 4, byte: 4 }, charged: { float: 8, byte: 8 } },
];

describe('creative evidence peak memory admission precedes allocation', () => {
  it.each(RECEIPTS)('bills $path exactly its measured carrier shape ($receipt)', ({ path, measured, charged, conservative }) => {
    for (const [storage, perPixel] of [['rgba16f-float32', charged.float], ['rgba8', charged.byte]] as const) {
      const result = creativePreservationAllocationBudgetV1(2000, 1500, storage, 0, path);
      expect(result).toEqual({ allowed: true, requiredBytes: 3_000_000 * perPixel, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    }
    // Never below the receipt. A re-derived term is also never a whole extra carrier above it; the two
    // deliberately conservative terms keep the pre-measurement blanket charge and are only bounded below.
    expect(charged.float).toBeGreaterThanOrEqual(measured.float);
    expect(charged.byte).toBeGreaterThanOrEqual(measured.byte);
    if (conservative) { expect(charged.float).toBe(157); expect(charged.byte).toBe(49); return; }
    expect(charged.float - measured.float).toBeLessThan(16);
    expect(charged.byte - measured.byte).toBeLessThan(4 + 1);
  });

  it('bills the streamed whole-photo proof its pool ceiling and no full-resolution frame', () => {
    // The census recorded 0 retained bytes and 9,240,576 B allocated at 3 MP float, none surviving the
    // next collection; the charge is the pool limit that bounds the path rather than that one sample.
    for (const storage of ['rgba16f-float32', 'rgba8'] as const) {
      expect(creativePreservationAllocationBudgetV1(2000, 1500, storage, 0, 'whole-photo-stream'))
        .toEqual({ allowed: true, requiredBytes: 128 * 1024 * 1024, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
      // Size-independent: no per-pixel term at all.
      expect(creativePreservationAllocationBudgetV1(100, 100, storage, 0, 'whole-photo-stream').requiredBytes)
        .toBe(creativePreservationAllocationBudgetV1(2000, 1500, storage, 0, 'whole-photo-stream').requiredBytes);
    }
  });

  it('charges the streamed path exactly the pool ceiling that refuses a larger lease', () => {
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba8', 0, 'whole-photo-stream').requiredBytes)
      .toBe(CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1);
  });

  it('keeps the frozen-protection path inside the unchanged ceiling at the 3 MP float maximum', () => {
    // 3,000,000 * (9 * 16 + 8) + the caller's 32 MiB safety margin.
    const required = 3_000_000 * 152 + 32 * 1024 * 1024;
    const result = creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', 32 * 1024 * 1024, 'frozen-protection');
    expect(result).toEqual({ allowed: true, requiredBytes: required, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    expect(CREATIVE_MAX_PROOF_BYTES_V1 - required).toBe(47_316_480);
  });

  it('includes already-retained alternatives/scratch and refuses one byte above the ceiling', () => {
    const remaining = CREATIVE_MAX_PROOF_BYTES_V1 - 471_000_000;
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', remaining, 'conservative-default').allowed).toBe(true);
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', remaining + 1, 'conservative-default').allowed).toBe(false);
    // The fence still has a red path on every measured term, including the freshly re-derived ones.
    for (const { path } of RECEIPTS) {
      expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', CREATIVE_MAX_PROOF_BYTES_V1, path).allowed).toBe(false);
    }
    expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', CREATIVE_MAX_PROOF_BYTES_V1, 'whole-photo-stream').allowed).toBe(false);
  });

  /**
   * The raised source-pixel tier belongs to the streamed path alone. Every other path bills whole
   * frames per pixel, so a raise there would be a promise the 512 MiB ceiling cannot keep — and these
   * numbers say so arithmetically rather than by assertion: at 12 MP the cheapest per-pixel term still
   * on the 3 MP cap (`bounded-sample-capture`, 8 B/px) would be admitted by BYTES alone, which is
   * exactly why the cap, not the ceiling, is what refuses it.
   */
  it('raises the source-pixel cap for the streamed path only', () => {
    expect(creativePreservationSourcePixelCapV1('whole-photo-stream')).toBe(CREATIVE_STREAMED_SOURCE_PIXELS_V1);
    expect(CREATIVE_STREAMED_SOURCE_PIXELS_V1).toBeGreaterThan(CREATIVE_MAX_SOURCE_PIXELS_V1);
    for (const { path } of RECEIPTS) expect(creativePreservationSourcePixelCapV1(path)).toBe(CREATIVE_MAX_SOURCE_PIXELS_V1);
    // 4000x3000 = 12 MP: admitted streamed, refused on every path that retains a frame.
    expect(creativePreservationAllocationBudgetV1(4000, 3000, 'rgba16f-float32', 32 * 1024 * 1024, 'whole-photo-stream'))
      .toEqual({ allowed: true, requiredBytes: 128 * 1024 * 1024 + 32 * 1024 * 1024, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    for (const { path } of RECEIPTS) for (const storage of ['rgba16f-float32', 'rgba8'] as const) {
      expect(creativePreservationAllocationBudgetV1(4000, 3000, storage, 0, path))
        .toEqual({ allowed: false, requiredBytes: 0, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    }
    // The cheapest retained term would fit the unchanged ceiling by bytes; the cap is what refuses it.
    expect(12_000_000 * 8).toBeLessThan(CREATIVE_MAX_PROOF_BYTES_V1);
  });

  it('never lets the streamed tier outgrow the unchanged proof ceiling or the tile-coverage extent', () => {
    // Size-independent by construction, so the raise cannot move the required bytes at all.
    expect(creativePreservationAllocationBudgetV1(4000, 3000, 'rgba16f-float32', 0, 'whole-photo-stream').requiredBytes)
      .toBe(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba16f-float32', 0, 'whole-photo-stream').requiredBytes);
    expect(CREATIVE_MAX_PROOF_BYTES_V1).toBe(512 * 1024 * 1024);
    expect(CREATIVE_PARTNER_PROOF_WORKING_BYTES_V1).toBe(128 * 1024 * 1024);
    // One pixel above the tier still refuses, so the tier is a fence and not a hint.
    expect(creativePreservationAllocationBudgetV1(CREATIVE_STREAMED_SOURCE_PIXELS_V1 / 3000 + 1, 3000,
      'rgba8', 0, 'whole-photo-stream').allowed).toBe(false);
    expect(creativePreservationAllocationBudgetV1(CREATIVE_STREAMED_SOURCE_PIXELS_V1 / 3000, 3000,
      'rgba8', 0, 'whole-photo-stream').allowed).toBe(true);
    expect(CREATIVE_STREAMED_SOURCE_PIXELS_V1).toBeLessThanOrEqual(CREATIVE_PARTNER_MAX_PROOF_PIXELS_V1);
  });

  it('refuses more than3MP and unknown/invalid retained allocations without creating arrays', () => {
    expect(creativePreservationAllocationBudgetV1(2001, 1500, 'rgba16f-float32', 0, 'conservative-default').allowed).toBe(false);
    for (const bytes of [-1, NaN, Infinity, .5]) expect(creativePreservationAllocationBudgetV1(8, 4, 'rgba8', bytes, 'conservative-default').allowed).toBe(false);
    expect(creativePreservationAllocationBudgetV1(0, 4, 'rgba8', 0, 'conservative-default').allowed).toBe(false);
  });

  it('refuses an unnamed or unknown proof path rather than assuming the cheapest term', () => {
    for (const path of ['', 'whole photo stream', 'toString', 'constructor', '__proto__', 'hasOwnProperty', undefined, null, 0]) {
      expect(creativePreservationAllocationBudgetV1(2000, 1500, 'rgba8', 0, path as CreativePreservationProofPathV1))
        .toEqual({ allowed: false, requiredBytes: 0, limitBytes: CREATIVE_MAX_PROOF_BYTES_V1 });
    }
  });
});
