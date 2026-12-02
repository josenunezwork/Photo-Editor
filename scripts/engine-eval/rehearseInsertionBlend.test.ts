import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { RgbaImage } from '@/lib/marketplace/types';
import {
  computeResidualInkChromaP95,
  developmentPath,
  estimateOracleQuantMidMae,
  evaluateMarkReplaceGate,
  getExecutionCounters,
  MARK_REPLACE_GATE_THRESHOLDS,
  score,
  type ScoreMasks,
} from './rehearseInsertionBlend';

interface SyntheticMarkReplaceFixture {
  readonly width: number;
  readonly height: number;
  readonly clean: RgbaImage;
  readonly source: RgbaImage;
  readonly truth: RgbaImage;
  readonly masks: ScoreMasks;
  readonly oldMark: Uint8Array;
  readonly subject: Uint8Array;
  readonly oldOnly: Uint8Array;
}

// Deterministic pseudo-random textured substrate so tests exercise real grain,
// quantization, and chromatic ink separation without touching photo fixtures.
function buildSyntheticMarkReplace(options: { flat?: boolean; opaqueOld?: boolean } = {}): SyntheticMarkReplaceFixture {
  const width = 96;
  const height = 80;
  const pixels = width * height;
  const cleanData = new Uint8Array(pixels * 4);
  const sourceData = new Uint8Array(pixels * 4);
  const truthData = new Uint8Array(pixels * 4);

  const allowed = new Uint8Array(pixels);
  const protect = new Uint8Array(pixels);
  const oldMark = new Uint8Array(pixels);
  const subject = new Uint8Array(pixels);
  const inside = new Uint8Array(pixels);
  const grain = new Uint8Array(pixels);
  const oldOnly = new Uint8Array(pixels);

  let state = 0x51a7c3d1;
  const nextSigned = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return ((state >>> 16) / 65535) * 2 - 1;
  };

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      const baseL = options.flat ? 160 : 120 + Math.round(35 * Math.sin(x / 11) + 20 * Math.cos(y / 9));
      const jitter = options.flat ? 0 : Math.round(nextSigned() * 14);
      const r = Math.max(20, Math.min(235, baseL + jitter));
      const g = Math.max(20, Math.min(235, baseL - 8 + jitter));
      const b = Math.max(20, Math.min(235, baseL - 16 + jitter));
      cleanData[p] = r;
      cleanData[p + 1] = g;
      cleanData[p + 2] = b;
      cleanData[p + 3] = 255;

      const inAllowed = x >= 10 && x < 86 && y >= 10 && y < 70;
      const inProtect = x >= 6 && x < 10 && y >= 10 && y < 70;
      const inOld = x >= 20 && x < 54 && y >= 22 && y < 56;
      const inSub = x >= 38 && x < 74 && y >= 26 && y < 54;

      if (inAllowed) allowed[i] = 255;
      if (inProtect) protect[i] = 255;
      if (inOld) oldMark[i] = 255;
      if (inSub) {
        subject[i] = 255;
        grain[i] = 255;
      }
      if (inOld || inSub) inside[i] = 255;
      if (inOld && !inSub) oldOnly[i] = 255;

      // Start source and truth from clean.
      sourceData.set(cleanData.subarray(p, p + 4), p);
      truthData.set(cleanData.subarray(p, p + 4), p);

      if (inOld) {
        const isBorder = x < 22 || x >= 52 || y < 24 || y >= 54;
        const isGlyph = !isBorder && ((x - 24) % 7 < 2) && y >= 32 && y < 46;
        if (options.opaqueOld || isBorder) {
          sourceData[p] = 226;
          sourceData[p + 1] = 210;
          sourceData[p + 2] = 194;
        } else if (isGlyph) {
          sourceData[p] = 40;
          sourceData[p + 1] = 31;
          sourceData[p + 2] = 25;
        } else {
          // Baked translucent magenta-red badge (t = 24/255).
          const t = 24 / 255;
          sourceData[p] = Math.round(r * t + 215 * (1 - t));
          sourceData[p + 1] = Math.round(g * t + 45 * (1 - t));
          sourceData[p + 2] = Math.round(b * t + 85 * (1 - t));
        }
      }

      if (inSub) {
        // Planted replacement graphic (deep navy badge modulated gently by substrate).
        truthData[p] = Math.max(0, Math.min(255, Math.round(35 + (r - 120) * 0.12)));
        truthData[p + 1] = Math.max(0, Math.min(255, Math.round(78 + (g - 112) * 0.12)));
        truthData[p + 2] = Math.max(0, Math.min(255, Math.round(142 + (b - 104) * 0.12)));
      }
    }
  }

  return {
    width,
    height,
    clean: { width, height, data: cleanData },
    source: { width, height, data: sourceData },
    truth: { width, height, data: truthData },
    masks: {
      allowed,
      inside,
      protect,
      halo: null,
      shadow: null,
      grain,
      subject,
      oldMark,
      oldOnly,
    },
    oldMark,
    subject,
    oldOnly,
  };
}

describe('rehearseInsertionBlend split mark-replace scoring and gate', () => {
  it('passes exact clean restoration and accepts plausible quantized oldOnly even when pooled inside dE00 p95 > 2.0', () => {
    const fixture = buildSyntheticMarkReplace();
    const exactMetrics = score(fixture.source, fixture.truth, fixture.truth, fixture.masks, false);
    const exactVerdict = evaluateMarkReplaceGate(exactMetrics, 0.12);

    expect(exactMetrics.subjectDeltaE00P95).toBe(0);
    expect(exactMetrics.subjectUnoccludedDeltaE00P95).toBe(0);
    expect(exactMetrics.oldOnlyRgbMae).toBe(0);
    expect(exactMetrics.oldOnlyOracleQuantMidMae).toBeGreaterThan(1.0);
    expect(exactMetrics.oldOnlyOracleQuantMidMae).toBeLessThan(3.0);
    expect(exactMetrics.oldOnlyResidualInkChromaP95).toBe(0);
    expect(exactVerdict.passed).toBe(true);
    expect(exactVerdict.passedUnoccludedSubjectAndOldOnly).toBe(true);
    expect(exactVerdict.reasons).toEqual([]);

    // Perturb oldOnly by a zero-mean plausible substrate shift (+/-6 sRGB in 2x2
    // blocks, preserving local grain and seam continuity) so pooled inside dE00
    // p95 > 2.0 while subject stays exact and oldOnly remains plausible.
    const plausibleData = fixture.truth.data.slice();
    for (let i = 0; i < fixture.oldOnly.length; i++) {
      if (!fixture.oldOnly[i]) continue;
      const x = i % fixture.width;
      const y = Math.floor(i / fixture.width);
      // Keep the 1-px outer border smooth so no artificial seam step is introduced.
      const interior = x > 20 && y > 22 && y < 55;
      if (!interior) continue;
      const shift = (((x >> 1) + (y >> 1)) & 1) ? 6 : -6;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        plausibleData[p + c] = Math.max(0, Math.min(255, plausibleData[p + c]! + shift));
      }
    }
    const plausibleMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: plausibleData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const plausibleVerdict = evaluateMarkReplaceGate(plausibleMetrics, 0.2);

    expect(plausibleMetrics.insideDeltaE00P95!).toBeGreaterThan(2.0);
    expect(plausibleMetrics.subjectDeltaE00P95).toBe(0);
    expect(plausibleMetrics.oldOnlyRgbMae!).toBeLessThanOrEqual(plausibleVerdict.oldOnlyMaeLimit!);
    expect(plausibleVerdict.subjectPass).toBe(true);
    expect(plausibleVerdict.oldOnlyPass).toBe(true);
    expect(plausibleVerdict.passed).toBe(true);
  });

  it('estimates oracleQuantMid floor blindly on translucent marks and returns zero on opaque or flat substrates', () => {
    const translucent = buildSyntheticMarkReplace();
    const oqmTranslucent = estimateOracleQuantMidMae(
      translucent.source,
      translucent.truth,
      translucent.oldOnly,
      translucent.oldMark,
    );
    expect(oqmTranslucent).not.toBeNull();
    expect(oqmTranslucent!).toBeGreaterThan(1.0);
    expect(oqmTranslucent!).toBeLessThan(3.0);

    const opaque = buildSyntheticMarkReplace({ opaqueOld: true });
    expect(estimateOracleQuantMidMae(opaque.source, opaque.truth, opaque.oldOnly, opaque.oldMark)).toBe(0);

    const flat = buildSyntheticMarkReplace({ flat: true });
    expect(estimateOracleQuantMidMae(flat.source, flat.truth, flat.oldOnly, flat.oldMark)).toBe(0);
    const flatMetrics = score(flat.source, flat.truth, flat.truth, flat.masks, false);
    expect(flatMetrics.oldOnlyGrainRatioError).toBeNull();
    expect(evaluateMarkReplaceGate(flatMetrics, 0.1).passed).toBe(true);
  });

  it('separates orthogonal subject fidelity from oldOnly plausibility and catches every adversarial failure mode', () => {
    const fixture = buildSyntheticMarkReplace();
    let adversarialRejected = 0;

    // 1. Subject colour drift fails subjectPass while oldOnlyPass remains true.
    const subjectShiftData = fixture.truth.data.slice();
    for (let i = 0; i < fixture.subject.length; i++) {
      if (!fixture.subject[i]) continue;
      const p = i * 4;
      subjectShiftData[p] = Math.min(255, subjectShiftData[p]! + 28);
    }
    const subjectShiftMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: subjectShiftData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const subjectShiftVerdict = evaluateMarkReplaceGate(subjectShiftMetrics, 0.1);
    expect(subjectShiftVerdict.subjectPass).toBe(false);
    expect(subjectShiftVerdict.subjectUnoccludedPass).toBe(false);
    expect(subjectShiftVerdict.oldOnlyPass).toBe(true);
    expect(subjectShiftVerdict.reasons).toContain('subjectDeltaE00P95');
    adversarialRejected++;

    // 2. Corner error > 1.5 px fails subjectPass while oldOnlyPass remains true.
    const exactMetrics = score(fixture.source, fixture.truth, fixture.truth, fixture.masks, false);
    const cornerVerdict = evaluateMarkReplaceGate(
      exactMetrics,
      MARK_REPLACE_GATE_THRESHOLDS.placementCornerPxErrorMax + 0.3,
    );
    expect(cornerVerdict.subjectPass).toBe(false);
    expect(cornerVerdict.oldOnlyPass).toBe(true);
    expect(cornerVerdict.reasons).toContain('placementCornerPxError');
    adversarialRejected++;

    // 3. Unremoved old badge in oldOnly fails residualInkChromaP95, boundaryStepP95, and oldOnlyMae.
    const leftoverInkData = fixture.truth.data.slice();
    for (let i = 0; i < fixture.oldOnly.length; i++) {
      if (!fixture.oldOnly[i]) continue;
      const p = i * 4;
      leftoverInkData.set(fixture.source.data.subarray(p, p + 4), p);
    }
    const leftoverMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: leftoverInkData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const leftoverVerdict = evaluateMarkReplaceGate(leftoverMetrics, 0.1);
    expect(leftoverMetrics.oldOnlyResidualInkChromaP95!).toBeGreaterThan(
      MARK_REPLACE_GATE_THRESHOLDS.oldOnlyResidualInkChromaP95Max,
    );
    expect(computeResidualInkChromaP95(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: leftoverInkData },
      fixture.truth,
      { allowed: fixture.masks.allowed, oldMark: fixture.oldMark, subject: fixture.subject, oldOnly: fixture.oldOnly },
    )).toBe(leftoverMetrics.oldOnlyResidualInkChromaP95);
    expect(leftoverVerdict.subjectPass).toBe(true);
    expect(leftoverVerdict.oldOnlyPass).toBe(false);
    expect(leftoverVerdict.reasons).toEqual(expect.arrayContaining([
      'boundaryStepP95',
      'oldOnlyResidualInkChromaP95',
      'oldOnlyMaeRelativeToOracle',
    ]));
    adversarialRejected++;

    // 4. Plastic blur wiping micro-grain in oldOnly fails oldOnlyGrainRatioError.
    const blurredData = fixture.truth.data.slice();
    for (let y = 23; y < 55; y++) {
      for (let x = 21; x < 38; x++) {
        const i = y * fixture.width + x;
        if (!fixture.oldOnly[i]) continue;
        let sr = 0;
        let sg = 0;
        let sb = 0;
        let count = 0;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const p = ((y + dy) * fixture.width + (x + dx)) * 4;
            sr += fixture.truth.data[p]!;
            sg += fixture.truth.data[p + 1]!;
            sb += fixture.truth.data[p + 2]!;
            count++;
          }
        }
        const p = i * 4;
        blurredData[p] = Math.round(sr / count);
        blurredData[p + 1] = Math.round(sg / count);
        blurredData[p + 2] = Math.round(sb / count);
      }
    }
    const blurredMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: blurredData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const blurredVerdict = evaluateMarkReplaceGate(blurredMetrics, 0.1);
    expect(blurredMetrics.oldOnlyGrainRatioError!).toBeGreaterThan(
      MARK_REPLACE_GATE_THRESHOLDS.oldOnlyGrainRatioErrorMax,
    );
    expect(blurredVerdict.oldOnlyPass).toBe(false);
    expect(blurredVerdict.reasons).toContain('oldOnlyGrainRatioError');
    adversarialRejected++;

    // 5. Exterior pixel write (1 level) fails outsideAuthorizedMaxDelta.
    const exteriorData = fixture.truth.data.slice();
    exteriorData[0] = exteriorData[0]! ^ 1;
    const exteriorMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: exteriorData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const exteriorVerdict = evaluateMarkReplaceGate(exteriorMetrics, 0.1);
    expect(exteriorMetrics.outsideAuthorizedMaxDelta).toBe(1);
    expect(exteriorVerdict.oldOnlyPass).toBe(false);
    expect(exteriorVerdict.reasons).toContain('outsideAuthorizedMaxDelta');
    adversarialRejected++;

    // 6. Protected neighbour write fails both outsideAuthorizedMaxDelta and protectedMaxDelta.
    const protectedData = fixture.truth.data.slice();
    const protPixel = (12 * fixture.width + 8) * 4;
    protectedData[protPixel + 1] = protectedData[protPixel + 1]! ^ 2;
    const protectedMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: protectedData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const protectedVerdict = evaluateMarkReplaceGate(protectedMetrics, 0.1);
    expect(protectedMetrics.protectedMaxDelta).toBe(2);
    expect(protectedVerdict.oldOnlyPass).toBe(false);
    expect(protectedVerdict.reasons).toContain('protectedMaxDelta');
    adversarialRejected++;

    // 7. Alpha mutation inside allowed mask fails alphaMaxDelta.
    const alphaData = fixture.truth.data.slice();
    alphaData[(25 * fixture.width + 25) * 4 + 3] = 254;
    const alphaMetrics = score(
      fixture.source,
      { width: fixture.width, height: fixture.height, data: alphaData },
      fixture.truth,
      fixture.masks,
      false,
    );
    const alphaVerdict = evaluateMarkReplaceGate(alphaMetrics, 0.1);
    expect(alphaMetrics.alphaMaxDelta).toBe(1);
    expect(alphaVerdict.oldOnlyPass).toBe(false);
    expect(alphaVerdict.reasons).toContain('alphaMaxDelta');
    adversarialRejected++;

    const counters = getExecutionCounters();
    expect(adversarialRejected).toBe(7);
    expect(counters.markReplaceGateCalls.reached).toBeGreaterThanOrEqual(10);
    expect(counters.markReplaceGateCalls.combinedPassed).toBeGreaterThanOrEqual(3);
    expect(counters.markReplaceGateCalls.rejected).toBeGreaterThanOrEqual(7);
  });

  it('enforces the development path firewall on lexical and symlinked forbidden targets', async () => {
    const work = await mkdtemp(join(tmpdir(), 'rehearse-insertion-path-'));
    try {
      const okFile = join(work, 'dev-receipt.json');
      await writeFile(okFile, '{}');
      expect(await developmentPath(okFile)).toContain('dev-receipt.json');

      const escapeLink = join(work, 'alias');
      await symlink(join(work, 'fake-heldout'), escapeLink);

      const before = getExecutionCounters().paths.rejected;
      for (const bad of [
        join(work, 'holdout', 'a.json'),
        join(work, 'HELDOUT', 'a.json'),
        join(work, 'held-out', 'a.json'),
        join(work, 'engine-baselines', 'a.json'),
        join(escapeLink, 'receipt.json'),
      ]) {
        await expect(developmentPath(bad, true)).rejects.toThrow('development paths only');
      }
      const after = getExecutionCounters().paths.rejected;
      expect(after - before).toBe(5);
    } finally {
      await rm(work, { recursive: true, force: true });
    }
  });
});
