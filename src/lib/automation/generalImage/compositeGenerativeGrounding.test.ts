import { describe, expect, it } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Raster } from './layerProgramTypes';
import {
  assessCompositeGroundingDeficit,
  buildCompositeRegistrationMask,
  buildCompositeRelightPrompt,
  COMPOSITE_IRRADIANCE_RATIO_MAX,
  COMPOSITE_IRRADIANCE_RATIO_MIN,
  COMPOSITE_RELIGHT_PROMPT_MAX_CHARS,
  computeHighFrequencyInteriorNcc,
  countCompositeRegistrationAnchors,
  fuseCompositeGenerativeGrounding,
  partitionCompositeGroundingZones,
  registerCompositeCandidate,
} from './compositeGenerativeGrounding';

interface SyntheticCompositeFixture {
  readonly width: number;
  readonly height: number;
  readonly source: Raster;
  readonly truth: Raster;
  readonly subjectAlpha: Uint8Array;
  readonly floorAlpha: Uint8Array;
  readonly authorized: Uint8Array;
  readonly shadowMask: Uint8Array;
  readonly haloMask: Uint8Array;
}

/** Builds a studio-white composite fixture where exterior texture is identically zero (matching pilot failure geometry). */
function buildStudioCompositeFixture(options: Readonly<{
  readonly width?: number;
  readonly height?: number;
  readonly evShift?: number;
  readonly warmGainR?: number;
  readonly warmGainB?: number;
  readonly lowContrastSubject?: boolean;
  readonly includeShadowInSource?: boolean;
}> = {}): SyntheticCompositeFixture {
  const width = options.width ?? 128;
  const height = options.height ?? 112;
  const evShift = options.evShift ?? 0.45;
  const warmGainR = options.warmGainR ?? 1.12;
  const warmGainB = options.warmGainB ?? 0.88;
  const lowContrast = options.lowContrastSubject === true;
  const includeShadowInSource = options.includeShadowInSource === true;

  const pixels = width * height;
  const sourceData = new Uint8Array(pixels * 4);
  const truthData = new Uint8Array(pixels * 4);
  const subjectAlpha = new Uint8Array(pixels);
  const floorAlpha = new Uint8Array(pixels);
  const authorized = new Uint8Array(pixels);
  const shadowMask = new Uint8Array(pixels);
  const haloMask = new Uint8Array(pixels);

  const sx0 = 24;
  const sx1 = width - 24;
  const sy0 = 14;
  const sy1 = height - 34;
  const fy0 = sy1 - 2;
  const fy1 = height - 8;

  const evScale = 2 ** evShift;
  const plateLin = SRGB8_TO_LINEAR[248]!;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const p = i * 4;
      const dxBox = Math.max(sx0 - x, 0, x - (sx1 - 1));
      const dyBox = Math.max(sy0 - y, 0, y - (sy1 - 1));
      const outDist = Math.hypot(dxBox, dyBox);
      const inDist = (x >= sx0 && x < sx1 && y >= sy0 && y < sy1)
        ? Math.min(x - sx0, sx1 - 1 - x, y - sy0, sy1 - 1 - y)
        : 0;
      const signed = outDist > 0 ? -outDist : inDist;
      const alpha = Math.max(0, Math.min(1, (signed + 1.5) / 3));
      const alpha8 = Math.round(alpha * 255);
      subjectAlpha[i] = alpha8;

      const isFloor = y >= fy0 && y < fy1 && x >= 8 && x < width - 8 && alpha8 === 0;
      floorAlpha[i] = isFloor ? 255 : 0;
      authorized[i] = (alpha8 > 0 || isFloor) ? 255 : 0;

      // Ground-truth product macro-panels + crisp high-frequency label details.
      const upperPanel = y < sy0 + Math.floor((sy1 - sy0) * 0.48);
      const stripe = ((x >> 1) + (y >> 1)) % 2 === 0 ? 1 : 0;
      const glyphBar = x >= sx0 + 18 && x < sx1 - 18 && y >= sy0 + 16 && y < sy0 + 28 && ((x - sx0) % 4 < 2);
      const macroShade = upperPanel ? 0.14 : 0.04;
      let fgR: number;
      let fgG: number;
      let fgB: number;
      if (lowContrast) {
        const base = 0.055 + 0.014 * stripe + (glyphBar ? 0.018 : 0);
        fgR = base;
        fgG = base * 1.02;
        fgB = base * 1.06;
      } else {
        fgR = 0.10 + macroShade + 0.09 * stripe + (glyphBar ? 0.22 : 0);
        fgG = 0.14 + macroShade * 0.8 + 0.07 * (1 - stripe) + (glyphBar ? 0.18 : 0);
        fgB = 0.22 + macroShade * 0.5 + 0.10 * stripe + (glyphBar ? 0.14 : 0);
      }

      // Ground-truth floor contact & cast shadow directly beneath subject.
      let shadowAtten = 1;
      if (y >= sy1 - 1 && y < fy1 - 2 && x >= sx0 - 6 && x < sx1 + 14) {
        const dy = Math.max(0, y - sy1);
        const cxOffset = dy * 0.25;
        const dx = Math.max(sx0 + cxOffset - x, 0, x - (sx1 + cxOffset));
        const att = 0.42 * Math.exp(-dy / 7.5) * Math.exp(-(dx * dx) / 36);
        shadowAtten = 1 - att;
        if (isFloor && att > 0.03) shadowMask[i] = 255;
      }

      const bgTruthR = plateLin * shadowAtten;
      const bgTruthG = plateLin * shadowAtten;
      const bgTruthB = plateLin * Math.min(1, shadowAtten * 1.02);

      const trR = alpha * fgR + (1 - alpha) * bgTruthR;
      const trG = alpha * fgG + (1 - alpha) * bgTruthG;
      const trB = alpha * fgB + (1 - alpha) * bgTruthB;
      truthData[p] = encodeLinear(trR);
      truthData[p + 1] = encodeLinear(trG);
      truthData[p + 2] = encodeLinear(trB);
      truthData[p + 3] = 255;

      // Planted ungrounded source: EV/CCT mismatch + 34% plate fringe on |signed| <= 2 + clean shadowless floor.
      const isFringe = Math.abs(signed) <= 2 && alpha8 > 0;
      if (isFringe) haloMask[i] = 255;
      let dirtyR = Math.min(1, fgR * evScale * warmGainR);
      let dirtyG = Math.min(1, fgG * evScale);
      let dirtyB = Math.min(1, fgB * evScale * warmGainB);
      if (isFringe) {
        dirtyR = dirtyR * 0.66 + plateLin * 0.34;
        dirtyG = dirtyG * 0.66 + plateLin * 0.34;
        dirtyB = dirtyB * 0.66 + plateLin * 0.34;
      }
      const bgSrcR = includeShadowInSource ? bgTruthR : plateLin;
      const bgSrcG = includeShadowInSource ? bgTruthG : plateLin;
      const bgSrcB = includeShadowInSource ? bgTruthB : plateLin;

      const sR = alpha * dirtyR + (1 - alpha) * bgSrcR;
      const sG = alpha * dirtyG + (1 - alpha) * bgSrcG;
      const sB = alpha * dirtyB + (1 - alpha) * bgSrcB;
      sourceData[p] = encodeLinear(sR);
      sourceData[p + 1] = encodeLinear(sG);
      sourceData[p + 2] = encodeLinear(sB);
      sourceData[p + 3] = 255;
    }
  }

  return {
    width,
    height,
    source: { width, height, data: sourceData },
    truth: { width, height, data: truthData },
    subjectAlpha,
    floorAlpha,
    authorized,
    shadowMask,
    haloMask,
  };
}

function warpFixture(src: Raster, dx: number, dy: number, scaleX: number, scaleY: number, angleDeg = 0): Raster {
  const { width, height, data } = src;
  const out = new Uint8Array(data.length);
  const cx = (width - 1) / 2;
  const cy = (height - 1) / 2;
  const rad = (angleDeg * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = (x - cx - dx) / scaleX;
      const py = (y - cy - dy) / scaleY;
      const sx = cx + px * cos - py * sin;
      const sy = cy + px * sin + py * cos;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
      const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));
      const fy = Math.max(0, Math.min(1, sy - y0));
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const dst = (y * width + x) * 4;
      for (let c = 0; c < 3; c++) {
        const v = w00 * SRGB8_TO_LINEAR[data[(y0 * width + x0) * 4 + c]!]!
          + w10 * SRGB8_TO_LINEAR[data[(y0 * width + x1) * 4 + c]!]!
          + w01 * SRGB8_TO_LINEAR[data[(y1 * width + x0) * 4 + c]!]!
          + w11 * SRGB8_TO_LINEAR[data[(y1 * width + x1) * 4 + c]!]!;
        out[dst + c] = encodeLinear(v);
      }
      out[dst + 3] = 255;
    }
  }
  return { width, height, data: out };
}

describe('compositeGenerativeGrounding (Sandwich Mode B)', () => {
  it('builds a positive Role-2 composite-relight prompt within the 400-char limit', () => {
    const prompt = buildCompositeRelightPrompt(320, 256);
    expect(prompt.length).toBeLessThanOrEqual(COMPOSITE_RELIGHT_PROMPT_MAX_CHARS);
    expect(prompt).toContain('320x256 px');
    expect(prompt).toContain('contact occlusion');
    expect(prompt).toContain('Do not move or reshape the subject');
  });

  it('locks the eroded subject interior as unmasked registration anchors so studio composites never reach anchorCount 0', () => {
    const fixture = buildStudioCompositeFixture();
    const oldAnchors = countCompositeRegistrationAnchors(fixture.source.data, fixture.authorized, fixture.width, fixture.height);
    const regMask = buildCompositeRegistrationMask(fixture.authorized, fixture.subjectAlpha, fixture.width, fixture.height);
    const newAnchors = countCompositeRegistrationAnchors(fixture.source.data, regMask, fixture.width, fixture.height);

    expect(oldAnchors).toBe(0);
    expect(newAnchors).toBeGreaterThan(200);

    // Also verify dark low-contrast matte subjects use the adaptive interior threshold and never reach 0 anchors.
    const darkFixture = buildStudioCompositeFixture({ lowContrastSubject: true, evShift: -0.5 });
    const darkMask = buildCompositeRegistrationMask(darkFixture.authorized, darkFixture.subjectAlpha, darkFixture.width, darkFixture.height);
    const darkAnchors = countCompositeRegistrationAnchors(darkFixture.source.data, darkMask, darkFixture.width, darkFixture.height);
    expect(darkAnchors).toBeGreaterThan(32);

    const zones = partitionCompositeGroundingZones(
      fixture.width, fixture.height, fixture.subjectAlpha, fixture.floorAlpha, fixture.authorized,
    );
    expect(zones.editableFraction).toBeLessThan(0.5);
  });

  it('recovers shifted and anisotropically scaled EV/CCT-relit candidates and rejects rotated adversaries fail-closed', () => {
    const fixture = buildStudioCompositeFixture({ evShift: 0.5, warmGainR: 1.15, warmGainB: 0.85 });
    const shifted = warpFixture(fixture.truth, 3, -2, 1.02, 0.985, 0);
    const aligned = registerCompositeCandidate({
      source: fixture.source,
      candidate: shifted,
      subjectAlpha: fixture.subjectAlpha,
      floorAlpha: fixture.floorAlpha,
      authorizedMask: fixture.authorized,
    });
    expect(aligned.ok).toBe(true);
    expect(aligned.anchorCount).toBeGreaterThan(200);
    expect(aligned.reRegistered).toBe(true);
    expect(aligned.lossAfter).toBeLessThan(aligned.lossBefore);

    const rotated = warpFixture(fixture.truth, 0, 0, 1, 1, 5.5);
    const rejected = registerCompositeCandidate({
      source: fixture.source,
      candidate: rotated,
      subjectAlpha: fixture.subjectAlpha,
      floorAlpha: fixture.floorAlpha,
      authorizedMask: fixture.authorized,
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.reason).toBe('misaligned-candidate');
    expect(rejected.anchorCount).toBeGreaterThan(200);

    console.info('compositeGenerativeGrounding registration', {
      reached: 2,
      triggered: aligned.reRegistered ? 1 : 0,
      adversarialRejected: rejected.ok ? 0 : 1,
      anchorCount: aligned.anchorCount,
    });
  });

  it('triggers escalation only on measured local deficit and stays silent on already-grounded clean photos', () => {
    const ungrounded = buildStudioCompositeFixture();
    const deficit = assessCompositeGroundingDeficit({
      source: ungrounded.source,
      localCandidate: ungrounded.source,
      subjectAlpha: ungrounded.subjectAlpha,
      floorAlpha: ungrounded.floorAlpha,
      authorizedMask: ungrounded.authorized,
    });
    expect(deficit.shouldEscalate).toBe(true);
    expect(deficit.reasons).toContain('missing-contact-shadow');
    expect(deficit.counters).toEqual({ reached: 1, triggered: 1 });

    // Clean already-grounded truth must NOT escalate (byte-identity outside evidence).
    const clean = assessCompositeGroundingDeficit({
      source: ungrounded.truth,
      localCandidate: ungrounded.truth,
      subjectAlpha: ungrounded.subjectAlpha,
      floorAlpha: ungrounded.floorAlpha,
      authorizedMask: ungrounded.authorized,
    });
    expect(clean.shouldEscalate).toBe(false);
    expect(clean.counters).toEqual({ reached: 1, triggered: 0 });

    // Stepped local shadow edge must trigger escalation.
    const steppedData = ungrounded.source.data.slice();
    for (let y = ungrounded.height - 34; y < ungrounded.height - 30; y++) {
      for (let x = 24; x < ungrounded.width - 24; x++) {
        const i = y * ungrounded.width + x;
        if (!ungrounded.floorAlpha[i]) continue;
        const p = i * 4;
        steppedData[p] = 160;
        steppedData[p + 1] = 160;
        steppedData[p + 2] = 160;
      }
    }
    const stepped = assessCompositeGroundingDeficit({
      source: ungrounded.source,
      localCandidate: { width: ungrounded.width, height: ungrounded.height, data: steppedData },
      subjectAlpha: ungrounded.subjectAlpha,
      floorAlpha: ungrounded.floorAlpha,
      authorizedMask: ungrounded.authorized,
    });
    expect(stepped.shouldEscalate).toBe(true);
    expect(stepped.reasons).toContain('stepped-base-edge');
  });

  it('preserves high-frequency interior NCC >= 0.995, defringes rim hallucinations, blends B13 floor shadow, and locks outside/alpha to 0 delta', () => {
    const fixture = buildStudioCompositeFixture();
    const zones = partitionCompositeGroundingZones(
      fixture.width, fixture.height, fixture.subjectAlpha, fixture.floorAlpha, fixture.authorized,
    );

    // Build an adversarial generative candidate that:
    // 1) Completely destroys interior product texture with zebra noise + heavy smoothing
    // 2) Paints magenta hallucinations on part of the 3-px rim
    // 3) Adds +4/+3/-3 sRGB carrier drift on the floor
    // 4) Writes hostile pixels outside authorized and corrupts alpha everywhere
    const hostile = fixture.truth.data.slice();
    let magentaPlanted = 0;
    for (let y = 0; y < fixture.height; y++) {
      for (let x = 0; x < fixture.width; x++) {
        const i = y * fixture.width + x;
        const p = i * 4;
        if (!fixture.authorized[i]) {
          hostile[p] = 15;
          hostile[p + 1] = 240;
          hostile[p + 2] = 30;
          hostile[p + 3] = 120;
          continue;
        }
        if (zones.erodedSubject[i]) {
          // Smooth interior (5x5 average) + synthetic zebra corruption so raw high-frequency NCC collapses.
          let sr = 0;
          let sg = 0;
          let sb = 0;
          let cnt = 0;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              const nx = Math.max(0, Math.min(fixture.width - 1, x + dx));
              const ny = Math.max(0, Math.min(fixture.height - 1, y + dy));
              const ni = ny * fixture.width + nx;
              if (!zones.erodedSubject[ni]) continue;
              sr += fixture.truth.data[ni * 4]!;
              sg += fixture.truth.data[ni * 4 + 1]!;
              sb += fixture.truth.data[ni * 4 + 2]!;
              cnt++;
            }
          }
          const zebra = 28 * Math.sin(x * 0.9) * Math.cos(y * 0.7);
          hostile[p] = Math.max(0, Math.min(255, Math.round(sr / Math.max(1, cnt) + zebra)));
          hostile[p + 1] = Math.max(0, Math.min(255, Math.round(sg / Math.max(1, cnt) - zebra)));
          hostile[p + 2] = Math.max(0, Math.min(255, Math.round(sb / Math.max(1, cnt) + zebra * 0.5)));
        } else if (zones.rimMask[i] && (x + y) % 19 === 0) {
          hostile[p] = 255;
          hostile[p + 1] = 0;
          hostile[p + 2] = 255;
          magentaPlanted++;
        } else if (zones.floorOnly[i]) {
          hostile[p] = Math.min(255, fixture.truth.data[p]! + 4);
          hostile[p + 1] = Math.min(255, fixture.truth.data[p + 1]! + 3);
          hostile[p + 2] = Math.max(0, fixture.truth.data[p + 2]! - 3);
        }
        hostile[p + 3] = 200;
      }
    }
    const genRaster: Raster = { width: fixture.width, height: fixture.height, data: hostile };
    const rawNcc = computeHighFrequencyInteriorNcc(fixture.source, genRaster, zones.erodedSubject);
    expect(rawNcc).toBeLessThan(0.75);
    expect(magentaPlanted).toBeGreaterThan(5);

    const fused = fuseCompositeGenerativeGrounding({
      source: fixture.source,
      generated: genRaster,
      subjectAlpha: fixture.subjectAlpha,
      floorAlpha: fixture.floorAlpha,
      authorizedMask: fixture.authorized,
    });

    expect(fused.diagnostics.irradianceRatioMode).toBe('direct-interior');
    expect(fused.diagnostics.interiorHfNcc).toBeGreaterThanOrEqual(0.995);
    expect(fused.diagnostics.ratioMinObserved).toBeGreaterThanOrEqual(COMPOSITE_IRRADIANCE_RATIO_MIN);
    expect(fused.diagnostics.ratioMaxObserved).toBeLessThanOrEqual(COMPOSITE_IRRADIANCE_RATIO_MAX);
    expect(fused.diagnostics.b13BoundarySamples).toBeGreaterThan(0);
    expect(fused.diagnostics.rimClampedHallucinations).toBeGreaterThan(0);
    expect(fused.diagnostics.outsideAuthorizedMaxDelta).toBe(0);
    expect(fused.diagnostics.alphaMaxDelta).toBe(0);
    expect(fused.counters.adversarialOutsideBlocked).toBeGreaterThan(0);

    // Verify shadow MAE drops dramatically compared to ungrounded source.
    let srcShadowErr = 0;
    let outShadowErr = 0;
    let shadowCount = 0;
    for (let i = 0; i < fixture.shadowMask.length; i++) {
      if (!fixture.shadowMask[i]) continue;
      const p = i * 4;
      for (let c = 0; c < 3; c++) {
        srcShadowErr += Math.abs(fixture.source.data[p + c]! - fixture.truth.data[p + c]!);
        outShadowErr += Math.abs(fused.raster.data[p + c]! - fixture.truth.data[p + c]!);
      }
      shadowCount++;
    }
    const srcShadowMae = srcShadowErr / (3 * shadowCount);
    const outShadowMae = outShadowErr / (3 * shadowCount);
    expect(outShadowMae).toBeLessThan(srcShadowMae * 0.35);

    console.info('compositeGenerativeGrounding fusion', {
      reached: fused.counters.reached,
      triggered: fused.counters.b13ShadowBlended,
      adversarialRejected: fused.diagnostics.rimClampedHallucinations + fused.counters.adversarialOutsideBlocked,
      rawNcc: Number(rawNcc.toFixed(4)),
      fusedNcc: fused.diagnostics.interiorHfNcc,
      srcShadowMae: Number(srcShadowMae.toFixed(2)),
      outShadowMae: Number(outShadowMae.toFixed(2)),
    });
  });

  it('clamps extreme generative irradiance ratios strictly to [0.45, 2.20] and supports locked-interior rim propagation and verbatim product protection', () => {
    const fixture = buildStudioCompositeFixture({ evShift: 0.4 });
    const zones = partitionCompositeGroundingZones(
      fixture.width, fixture.height, fixture.subjectAlpha, fixture.floorAlpha, fixture.authorized,
    );

    // Extreme bright white blow-out inside erodedSubject must clamp at 2.20.
    const blownOut = fixture.truth.data.slice();
    for (let i = 0; i < zones.erodedSubject.length; i++) {
      if (!zones.erodedSubject[i]) continue;
      const p = i * 4;
      blownOut[p] = 255;
      blownOut[p + 1] = 255;
      blownOut[p + 2] = 255;
    }
    const clamped = fuseCompositeGenerativeGrounding({
      source: fixture.source,
      generated: { width: fixture.width, height: fixture.height, data: blownOut },
      subjectAlpha: fixture.subjectAlpha,
      floorAlpha: fixture.floorAlpha,
      authorizedMask: fixture.authorized,
    });
    expect(clamped.diagnostics.ratioMaxObserved).toBeLessThanOrEqual(COMPOSITE_IRRADIANCE_RATIO_MAX);
    expect(clamped.diagnostics.ratioMinObserved).toBeGreaterThanOrEqual(COMPOSITE_IRRADIANCE_RATIO_MIN);

    // Mode II: erodedSubject locked verbatim to source (from sendMask registration lock) propagates ratio from innerRim.
    const lockedInteriorGen = fixture.truth.data.slice();
    for (let i = 0; i < zones.erodedSubject.length; i++) {
      if (!zones.erodedSubject[i]) continue;
      const p = i * 4;
      lockedInteriorGen[p] = fixture.source.data[p]!;
      lockedInteriorGen[p + 1] = fixture.source.data[p + 1]!;
      lockedInteriorGen[p + 2] = fixture.source.data[p + 2]!;
    }
    const mode2 = fuseCompositeGenerativeGrounding({
      source: fixture.source,
      generated: { width: fixture.width, height: fixture.height, data: lockedInteriorGen },
      subjectAlpha: fixture.subjectAlpha,
      floorAlpha: fixture.floorAlpha,
      authorizedMask: fixture.authorized,
    });
    expect(mode2.diagnostics.irradianceRatioMode).toBe('locked-interior-rim');
    expect(mode2.diagnostics.interiorHfNcc).toBeGreaterThanOrEqual(0.995);
    expect(mode2.diagnostics.ratioMaxObserved).toBeLessThan(0.95);

    // Verbatim product protection mode preserves every subject pixel identically while keeping floor shadow.
    const verbatim = fuseCompositeGenerativeGrounding({
      source: fixture.source,
      generated: fixture.truth,
      subjectAlpha: fixture.subjectAlpha,
      floorAlpha: fixture.floorAlpha,
      authorizedMask: fixture.authorized,
      options: { lockSubjectInteriorBytes: true },
    });
    expect(verbatim.diagnostics.irradianceRatioMode).toBe('locked-verbatim');
    expect(verbatim.diagnostics.floorShadowPixels).toBeGreaterThan(0);
    for (let i = 0; i < fixture.subjectAlpha.length; i++) {
      if (!fixture.subjectAlpha[i]) continue;
      const p = i * 4;
      expect(verbatim.raster.data.subarray(p, p + 4)).toEqual(fixture.source.data.subarray(p, p + 4));
    }
  });
});
