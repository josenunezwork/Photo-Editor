import { createHash } from 'node:crypto';
import { mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import { fitSurfaceArtwork, oldMarkSubQuad, paintBrandMark } from '@/lib/automation/generalImage/logoPlacement';
import type { RgbaImage } from '@/lib/marketplace/types';
import * as layerProgramKeep from '@/lib/automation/generalImage/layerProgramKeep';
import type { CompositeProductInterior } from '@/lib/automation/generalImage/compositeProductProtection';
import {
  computeResidualInkChromaP95,
  developmentPath,
  estimateOracleQuantMidMae,
  evaluateMarkReplaceGate,
  getExecutionCounters,
  openPacket,
  peakDropRows,
  readManifest,
  replay,
  MARK_REPLACE_GATE_THRESHOLDS,
  renderRehearsalKeep,
  replayDefaultRoute,
  score,
  shadowShape,
  SHADOW_SHAPE_SUPPORT_THRESHOLD,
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

vi.mock('@/lib/automation/generalImage/layerProgramKeep', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/layerProgramKeep')>();
  return { ...actual, renderLayerProgramPublication: vi.fn(actual.renderLayerProgramPublication) };
});

describe('rehearseInsertionBlend native Keep', () => {
  it('hands the retained productInterior to the publication, as the product Keep does', () => {
    const size = { width: 4, height: 4 };
    const source: RgbaImage = { ...size, data: new Uint8Array(4 * 4 * 4).fill(90) };
    const productInterior = { size, alpha: new Uint8Array(16).fill(255) } as unknown as CompositeProductInterior;
    const retained = { steps: [], programSteps: [], tone: [], productInterior } as unknown as Parameters<typeof renderRehearsalKeep>[1];
    const keep = vi.mocked(layerProgramKeep.renderLayerProgramPublication);
    const calls = keep.mock.calls.length;
    const allowed = new Uint8Array(16).fill(255);
    renderRehearsalKeep(source, retained, allowed);
    expect(keep.mock.calls.length - calls).toBe(1);
    const [, steps, permission, interior] = keep.mock.calls[calls]!;
    expect(steps).toBe(retained.programSteps);
    expect(permission).toBe(allowed);
    expect(interior).toBe(productInterior);
    renderRehearsalKeep(source, { ...retained, productInterior: undefined } as typeof retained, allowed);
    expect(keep.mock.calls[calls + 1]![3]).toBeUndefined();
  });
});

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

describe('rehearseInsertionBlend v2 default-route production callers', () => {
  function buildDefaultRouteSyntheticCase(kind: 'surface-graphic-add' | 'mark-replace' | 'flat-control') {
    const width = 320;
    const height = 256;
    const assetSize = { width: 96, height: 48 };
    const artData = new Uint8Array(assetSize.width * assetSize.height * 4);
    for (let y = 6; y < assetSize.height - 6; y++) {
      for (let x = 6; x < assetSize.width - 6; x++) {
        if (x < 30 || y < 16 || y >= assetSize.height - 16 || (x >= 56 && x < 72)) {
          artData.set([32, 86, 168, 255], (y * assetSize.width + x) * 4);
        }
      }
    }
    const asset: RgbaImage = { ...assetSize, data: artData };
    const panelCorners: QuadCorners = kind === 'flat-control'
      ? [{ x: 56, y: 52 }, { x: 264, y: 52 }, { x: 264, y: 204 }, { x: 56, y: 204 }]
      : [{ x: 56, y: 66 }, { x: 260, y: 48 }, { x: 242, y: 188 }, { x: 68, y: 200 }];
    const inverse = invertHomography(homographyFromUnitSquare(panelCorners)!)!;
    const cleanData = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let cov = 0;
        for (let sy = 0; sy < 4; sy++) {
          for (let sx = 0; sx < 4; sx++) {
            const p = applyHomography(inverse, { x: x + (sx + 0.5) / 4, y: y + (sy + 0.5) / 4 });
            if (p && p.x >= 0 && p.x <= 1 && p.y >= 0 && p.y <= 1) cov += 1 / 16;
          }
        }
        const grad = ((x / width) - 0.5) * 18;
        const hash = ((Math.imul(x, 0x45d9f3b) ^ Math.imul(y, 0x119de1f3)) & 15) / 15 * 2 - 1;
        const grain = hash * 3;
        const o = (y * width + x) * 4;
        const bgR = 54 + grain * 0.5;
        const bgG = 62 + grain * 0.5;
        const bgB = 74 + grain * 0.5;
        const fg = 212 + grad + grain;
        cleanData[o] = Math.max(0, Math.min(255, Math.round(bgR * (1 - cov) + fg * cov)));
        cleanData[o + 1] = Math.max(0, Math.min(255, Math.round(bgG * (1 - cov) + (fg - 2) * cov)));
        cleanData[o + 2] = Math.max(0, Math.min(255, Math.round(bgB * (1 - cov) + (fg - 4) * cov)));
        cleanData[o + 3] = 255;
      }
    }
    const clean: RgbaImage = { width, height, data: cleanData };
    const fitBox = [20, 20, 300, 236] as const;
    const allowed = new Uint8Array(width * height);
    const protect = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const i = y * width + x;
        const inBox = x >= fitBox[0] && x < fitBox[2] && y >= fitBox[1] && y < fitBox[3];
        const inNotch = kind !== 'flat-control' && inBox && x < 34 && y < 48;
        if (inBox && !inNotch) allowed[i] = 255;
        else if (inNotch || (x >= fitBox[0] - 2 && x < fitBox[2] + 2 && y >= fitBox[1] - 2 && y < fitBox[3] + 2)) {
          protect[i] = 255;
        }
      }
    }
    // The old mark is a small part of the panel, so production fits the new art to its footprint
    // (a nameplate), not to the whole panel; the truth must paint it there.
    const oldMark = kind === 'mark-replace' ? new Uint8Array(width * height) : null;
    if (oldMark) {
      for (let y = 104; y < 146; y++) for (let x = 96; x < 152; x++) oldMark[y * width + x] = 255;
    }
    const nameplate = oldMark ? oldMarkSubQuad(panelCorners, oldMark, width, height) : null;
    const fitted = kind === 'flat-control'
      ? [{ x: 20, y: 58 }, { x: 300, y: 58 }, { x: 300, y: 198 }, { x: 20, y: 198 }] as QuadCorners
      : nameplate ? fitSurfaceArtwork(asset, nameplate, 0)! : fitSurfaceArtwork(asset, panelCorners, 2)!;
    const painted = paintBrandMark(clean, asset, { kind: 'surface-quad', corners: fitted }, {
      allowed,
      surface: {
        finish: 'print',
        panel: { x: 20, y: 20, width: 280, height: 216 },
        ...(kind === 'flat-control' ? {} : { panelCorners }),
      },
    })!;
    const subject = new Uint8Array(width * height);
    const grain = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const p = i * 4;
      if (painted.data[p] !== clean.data[p] || painted.data[p + 1] !== clean.data[p + 1] || painted.data[p + 2] !== clean.data[p + 2]) {
        subject[i] = 255;
        grain[i] = 255;
      }
    }
    const sourceData = cleanData.slice();
    if (oldMark) {
      for (let i = 0; i < oldMark.length; i++) if (oldMark[i]) sourceData.set([208, 42, 38, 255], i * 4);
    }
    const inside = new Uint8Array(width * height);
    for (let i = 0; i < inside.length; i++) {
      if (subject[i] || oldMark?.[i]) inside[i] = 255;
    }
    const source: RgbaImage = { width, height, data: sourceData };
    const packet = {
      raster: (name: string) => name === 'source' ? source : name === 'truth' ? painted : asset,
      mask: (name: string) => name === 'authorized' ? allowed
        : name === 'protected' ? protect
          : name === 'inside' ? inside
            : name === 'subject' ? subject : grain,
      optionalMask: (name: string) => name === 'oldMark' ? oldMark : null,
    };
    const item = {
      id: `00-default-${kind}-0`,
      family: kind,
      split: 'test' as const,
      regime: 'vendor' as const,
      file: `00-default-${kind}-0.bin`,
      sha256: '0'.repeat(64),
      sourceSha256: '1'.repeat(64),
      layout: {},
      parameters: {
        assetFitBox: fitBox,
        panelCorners: panelCorners.map(p => [p.x, p.y] as const),
        corners: fitted.map(p => [p.x, p.y] as const),
        ...(kind === 'flat-control' ? { controlKind: 'framed-flat' as const } : {}),
      },
    };
    return { item, packet, size: { width, height }, assetSize };
  }

  it('drives both Ask and catalogue production callers on tilted surface-add, mark-replace, and flat-control', async () => {
    const before = getExecutionCounters().defaultRouteCalls;

    const sga = buildDefaultRouteSyntheticCase('surface-graphic-add');
    const askSga = await replayDefaultRoute(sga.item, sga.packet, sga.size, sga.assetSize, 'ask-default');
    const catSga = await replayDefaultRoute(sga.item, sga.packet, sga.size, sga.assetSize, 'catalogue-default');
    expect(askSga.status).toBe('rendered');
    expect(catSga.status).toBe('rendered');
    if (askSga.status === 'rendered' && catSga.status === 'rendered') {
      expect(askSga.defaultRoute).toBe(true);
      expect(askSga.observedMode).toBe('surface');
      expect(catSga.observedMode).toBe('surface');
      expect(askSga.placementCornerPxError).toBeLessThan(1.0);
      expect(catSga.placementCornerPxError).toBeLessThan(1.0);
      expect(askSga.keepVsColdMaxDelta).toBe(0);
      expect(catSga.keepVsColdMaxDelta).toBe(0);
      expect(askSga.native.outsideAuthorizedMaxDelta).toBe(0);
      expect(askSga.native.protectedMaxDelta).toBe(0);
      expect(catSga.native.outsideAuthorizedMaxDelta).toBe(0);
      expect(catSga.native.protectedMaxDelta).toBe(0);
    }

    const mr = buildDefaultRouteSyntheticCase('mark-replace');
    const askMr = await replayDefaultRoute(mr.item, mr.packet, mr.size, mr.assetSize, 'ask-default');
    const catMr = await replayDefaultRoute(mr.item, mr.packet, mr.size, mr.assetSize, 'catalogue-default');
    expect(askMr.status).toBe('rendered');
    expect(catMr.status).toBe('rendered');
    if (askMr.status === 'rendered' && catMr.status === 'rendered') {
      expect(askMr.observedMode).toBe('sandwich-surface');
      expect(catMr.observedMode).toBe('sandwich-surface');
      expect(askMr.diagnosticsCount).toBe(1);
      expect(askMr.placementCornerPxError).toBeLessThan(1.0);
      expect(catMr.placementCornerPxError).toBeLessThan(1.0);
      expect(askMr.keepVsColdMaxDelta).toBe(0);
      expect(askMr.native.outsideAuthorizedMaxDelta).toBe(0);
      expect(catMr.native.outsideAuthorizedMaxDelta).toBe(0);
    }

    const flat = buildDefaultRouteSyntheticCase('flat-control');
    const askFlat = await replayDefaultRoute(flat.item, flat.packet, flat.size, flat.assetSize, 'ask-default');
    const catFlat = await replayDefaultRoute(flat.item, flat.packet, flat.size, flat.assetSize, 'catalogue-default');
    expect(askFlat.status).toBe('rendered');
    expect(catFlat.status).toBe('rendered');
    if (askFlat.status === 'rendered' && catFlat.status === 'rendered') {
      expect(askFlat.observedMode).toBe('flat');
      expect(catFlat.observedMode).toBe('flat');
      expect(askFlat.placementCornerPxError).toBe(0);
      expect(catFlat.placementCornerPxError).toBe(0);
      expect(askFlat.keepVsColdMaxDelta).toBe(0);
      expect(catFlat.keepVsColdMaxDelta).toBe(0);
      expect(askFlat.native.outsideAuthorizedMaxDelta).toBe(0);
      expect(catFlat.native.outsideAuthorizedMaxDelta).toBe(0);
    }

    const after = getExecutionCounters().defaultRouteCalls;
    expect(after.askCases - before.askCases).toBe(3);
    expect(after.catalogueCases - before.catalogueCases).toBe(3);
    expect(after.askSurfaceNative - before.askSurfaceNative).toBe(1);
    expect(after.askSandwichSurfaceNative - before.askSandwichSurfaceNative).toBe(1);
    expect(after.askMarkReplaceDiagnostics - before.askMarkReplaceDiagnostics).toBe(1);
    expect(after.askRetainedSurfaceReplay - before.askRetainedSurfaceReplay).toBe(2);
    expect(after.askFlatFallback - before.askFlatFallback).toBe(1);
    expect(after.catalogueSurfaceNative - before.catalogueSurfaceNative).toBe(1);
    expect(after.catalogueSandwichSurfaceNative - before.catalogueSandwichSurfaceNative).toBe(1);
    expect(after.catalogueFlatFallback - before.catalogueFlatFallback).toBe(1);
  });
});

describe('studio-shadow shape score', () => {
  const width = 40, height = 30;
  const make = (fill: (x: number, y: number) => number): RgbaImage => {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const v = fill(x, y);
      data.set([v, v, v, 255], 4 * (y * width + x));
    }
    return { width, height, data } as RgbaImage;
  };
  const input = make(() => 250);
  const region = new Uint8Array(width * height).fill(255);
  const blob = (cx: number, cy: number, depth: number) => (x: number, y: number) =>
    250 - Math.round(depth * Math.max(0, 1 - (Math.abs(x - cx) + Math.abs(y - cy)) / 8));
  const masks = (shapeRegion?: Uint8Array): ScoreMasks => ({
    allowed: region, inside: region, protect: null, halo: null, shadow: region, grain: null,
    ...(shapeRegion ? { shapeRegion } : {}),
  });

  it('scores a x2 scaled shadow as perfect shape with a large MAE', () => {
    const truth = make(blob(20, 15, 20));
    const render = make(blob(20, 15, 40));
    const metrics = score(input, render, truth, masks(region), false);
    expect(metrics.shadowShape!.correlation!).toBeGreaterThan(0.999);
    expect(metrics.shadowShape!.iou).toBe(1);
    expect(metrics.shadowShape!.contactRowOffsetPx).toBe(0);
    expect(metrics.shadowShape!.centroidColOffsetPx).toBeCloseTo(0, 9);
    expect(metrics.insideRgbMae!).toBeGreaterThan(0.5);
    expect(score(input, truth, truth, masks(region), false).insideRgbMae).toBe(0);
  });

  it('reports a non-zero contact offset for a shifted shadow', () => {
    const truth = make(blob(20, 15, 30));
    const render = make(blob(20, 20, 30));
    const shape = shadowShape(input, render, truth, region)!;
    expect(shape.contactRowOffsetPx).toBe(5);
    expect(shape.centroidColOffsetPx).toBeCloseTo(0, 9);
    expect('contactOffsetPx' in shape).toBe(false);
    expect(shape.correlation!).toBeLessThan(1);
    expect(SHADOW_SHAPE_SUPPORT_THRESHOLD).toBe(2);
  });

  it('scores a flat-profile shadow with render equal to truth up to noise as ~0 on both offsets', () => {
    // Wide flat-topped shadow: every column in x 4..35 drops the same, so a column argmax is decided by noise.
    const flatShadow = (noise: number) => (x: number, y: number) =>
      250 - (x >= 4 && x < 36 && y >= 12 && y < 16 ? 30 + ((x * 7 + y * 3) % 3 === 0 ? noise : 0) : 0);
    const truth = make(flatShadow(0));
    const render = make(flatShadow(1));
    const shape = shadowShape(input, render, truth, region)!;
    expect(shape.contactRowOffsetPx!).toBeLessThanOrEqual(1);
    expect(shape.centroidColOffsetPx!).toBeLessThan(0.5);
  });

  it('returns null fields for flat maps and leaves existing fields unchanged', () => {
    const flat = shadowShape(input, input, input, region)!;
    expect(flat).toEqual({ correlation: null, iou: null, contactRowOffsetPx: null, centroidColOffsetPx: null });
    const truth = make(blob(20, 15, 20));
    const render = make(blob(21, 15, 25));
    const without = score(input, render, truth, masks(), false);
    const withShape = score(input, render, truth, masks(region), false);
    expect('shadowShape' in without).toBe(false);
    const { shadowShape: _omit, ...rest } = withShape;
    expect(JSON.stringify(rest)).toBe(JSON.stringify(without));
  });
});

describe('gap bank (opt-in families)', () => {
  const families = ['layer-paste-crossscene', 'studio-softedge', 'studio-softbase'] as const;
  const variants = [4, 3, 3, 4, 3, 3, 4, 3, 3, 4, 3, 3];
  const layoutOf = () => Object.fromEntries(['source', 'truth', 'studio', 'foreground', 'plate', 'inside', 'subject', 'floor', 'shadow', 'authorized']
    .map(name => [name, [0, 1]]));
  const manifestOf = (mutate?: (cases: Record<string, unknown>[]) => void) => {
    const cases: Record<string, unknown>[] = [];
    variants.forEach((count, photo) => {
      const split = photo % 6 < 3 ? 'fit' : 'test', regime = photo < 6 ? 'vendor' : 'native';
      for (const family of families) for (let k = 0; k < count; k++) {
        const id = `${String(photo).padStart(2, '0')}-${family}-${k}`;
        cases.push({ id, family, split, regime, file: `${id}.bin`, sha256: '0'.repeat(64), layout: layoutOf(), parameters: {},
          sourceSha256: createHash('sha256').update(`photo${photo}`).digest('hex') });
      }
    });
    mutate?.(cases);
    return Buffer.from(JSON.stringify({
      schema: 3, bank: 'bank-gaps-v1', width: 320, height: 256, assetWidth: 96, assetHeight: 48, cases,
    }));
  };

  it('accepts a balanced 120-case gap manifest and rejects incomplete, unbalanced and cross-split ones', () => {
    expect(readManifest(manifestOf()).cases).toHaveLength(120);
    expect(() => readManifest(manifestOf(cases => { cases.pop(); }))).toThrow(/120-case gap bank/u);
    expect(() => readManifest(manifestOf(cases => { cases[0]!.split = 'test'; }))).toThrow(/crossed splits|balanced/u);
    expect(() => readManifest(manifestOf(cases => { cases[1]!.regime = 'native'; }))).toThrow(/balanced/u);
    expect(() => readManifest(manifestOf(cases => { delete (cases[2]!.layout as Record<string, unknown>).studio; cases[2]!.family = 'studio-softedge'; })))
      .toThrow(/Invalid gap bank case registration/u);
  });

  it('scores the contact-row error of a shadow that starts on the wrong row', () => {
    const width = 20, height = 30;
    const make = (row: number): RgbaImage => {
      const data = new Uint8Array(width * height * 4).fill(250);
      for (let y = row; y < row + 3; y++) for (let x = 0; x < width; x++) data.set([180, 180, 180, 255], 4 * (y * width + x));
      return { width, height, data } as RgbaImage;
    };
    const input = { width, height, data: new Uint8Array(width * height * 4).fill(250) } as RgbaImage;
    const region = new Uint8Array(width * height).fill(255);
    expect(peakDropRows(input, make(12), make(9), region)).toEqual({ renderRow: 12, truthRow: 9, rowError: 3 });
    expect(peakDropRows(input, input, make(9), region)).toEqual({ renderRow: null, truthRow: 9, rowError: null });
  });

  function buildStudioCase(family: 'studio-softedge' | 'cutout-composite-blend') {
    const size = { width: 320, height: 256 };
    const n = size.width * size.height;
    const input = new Uint8Array(n * 4);
    const truth = new Uint8Array(n * 4);
    const subject = new Uint8Array(n);
    const floor = new Uint8Array(n);
    const shadow = new Uint8Array(n);
    const authorized = new Uint8Array(n);
    for (let y = 0; y < size.height; y++) for (let x = 0; x < size.width; x++) {
      const i = y * size.width + x;
      // Product x 100..219, y 60..159 with a 3 px soft side/base edge; light floor.
      const dx = Math.min(x + 0.5 - 100, 220 - (x + 0.5)), dy = 160 - (y + 0.5), d = Math.min(dx, dy);
      const alpha = Math.round(255 * Math.min(1, Math.max(0, 0.5 + d / 3)));
      const inFloor = y >= 148 && y < 230 && alpha < 255;
      subject[i] = y >= 60 ? alpha : 0;
      floor[i] = inFloor ? 255 : 0;
      authorized[i] = alpha > 0 || inFloor ? 255 : 0;
      const a = subject[i]! / 255;
      const shade = inFloor ? 1 - 0.35 * Math.exp(-((Math.max(0, y + 0.5 - 160) / 14) ** 2)) : 1;
      const lin = (v: number) => (v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
      const enc = (v: number) => Math.round(255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055));
      for (let c = 0; c < 3; c++) {
        const fg = lin(40), plate = lin(235);
        input[4 * i + c] = enc(fg * a + plate * (1 - a));
        truth[4 * i + c] = enc(fg * a + plate * shade * (1 - a));
      }
      input[4 * i + 3] = truth[4 * i + 3] = 255;
      shadow[i] = inFloor && input[4 * i]! - truth[4 * i]! > 2 ? 255 : 0;
    }
    const fields: Record<string, Uint8Array> = { source: input, truth, studio: input, subject, floor, shadow, authorized, inside: shadow,
      halo: subject.map(v => v > 0 && v < 255 ? 255 : 0), grain: new Uint8Array(n) };
    const layout: Record<string, [number, number]> = {};
    let offset = 0;
    for (const [name, data] of Object.entries(fields)) { layout[name] = [offset, data.length]; offset += data.length; }
    const bytes = Buffer.concat(Object.values(fields));
    const item = {
      id: `00-${family}-0`, family, split: 'fit', regime: 'vendor', file: '00.bin',
      sha256: createHash('sha256').update(bytes).digest('hex'), sourceSha256: '1'.repeat(64), layout, parameters: {},
    } as unknown as Parameters<typeof openPacket>[1];
    return { size, item, packet: openPacket(bytes, item, size) };
  }

  it('measures the soft matte band on studio-softedge, which the legacy studio-shadow mask excludes', async () => {
    const before = getExecutionCounters().routeCalls.studioShadow;
    const soft = buildStudioCase('studio-softedge');
    const legacy = buildStudioCase('cutout-composite-blend');
    const softResult = await replay(soft.item, soft.packet, soft.size, { width: 96, height: 48 }, 'studio-shadow');
    const legacyResult = await replay(legacy.item, legacy.packet, legacy.size, { width: 96, height: 48 }, 'studio-shadow');
    expect(getExecutionCounters().routeCalls.studioShadow - before).toBe(2);
    if (softResult.status !== 'rendered' || legacyResult.status !== 'rendered') throw new Error('Expected both rows to render.');
    // The soft family may write the band (partial coverage); the legacy mask never does.
    expect(softResult.previewChangedPixels).toBeGreaterThan(legacyResult.previewChangedPixels);
    expect(softResult.native.outsideAuthorizedMaxDelta).toBe(0);
    expect(softResult.native.protectedMaxDelta).toBe(0);
    expect(softResult.native.shadowShape).toBeDefined();
    expect(softResult.native.haloRms).not.toBeNull();
    expect(legacyResult.native.haloRms).toBeNull();
  });
});
