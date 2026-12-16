import { describe, expect, it } from 'vitest';
import { SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import { planLayout } from '@/lib/marketplace/layout';
import { nearestSiteIndex } from '@/lib/marketplace/morphology';
import { estimateStudioSweepField, sampleStudioSweepAt } from '@/lib/marketplace/plainBackgroundCutout';
import { resampleAxisWeights, resampleSourceOpaque } from '@/lib/marketplace/resample';
import {
  buildRebuiltShadowField, decontaminateSubjectForeground, encodeLinearFrameFast, frameRenderHelpersForTest, frameSubjectOnBackground,
  wholeProductBounds, type FramedSubjectInput, type FramedSubjectResult,
} from './subjectBackgroundFill';

// `frameSubjectOnBackground` steps the studio-sweep sampler row by row, skips source and output columns no product
// pixel reaches, fuses the `hasFg`/`half` threshold passes into the resample and fills the backdrop as words. Every
// output must stay the same byte: six synthetic studio scenes (odd sizes included) through every option path are
// compared with a private copy of the render as it was (`referenceFrame`, below the tests). Synthetic pixels only.

const {
  applyShadowToBackground, carryShadeUnderSoftEdge, filterKeptStudioShadowField, keptShadeWeight, lumaDropAgainstSweep,
  measureAgainstSweep, squaredDistanceLean,
} = frameRenderHelpersForTest;
const encodeLinear = encodeLinearFrameFast;
const WHITE = [255, 255, 255] as const;
const ALPHA_SNAP = 1e-6;

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function linearBackground(background: readonly [number, number, number]): readonly [number, number, number] {
  return [SRGB8_TO_LINEAR[background[0]]!, SRGB8_TO_LINEAR[background[1]]!, SRGB8_TO_LINEAR[background[2]]!];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** The sweep model needs at least 160 px a side; odd sizes on both axes. */
const SCENES = [
  { width: 161, height: 173, pale: false, glass: false },
  { width: 200, height: 200, pale: true, glass: false },
  { width: 237, height: 163, pale: false, glass: true },
  { width: 175, height: 301, pale: true, glass: false },
  { width: 321, height: 181, pale: false, glass: false },
  { width: 163, height: 163, pale: false, glass: false },
] as const;

/** A lit sweep with a soft-edged product, a floor shade under its foot, a grey caption stroke and pixel noise. */
function studioScene(index: number) {
  const { width, height, pale, glass } = SCENES[index]!;
  const random = mulberry32(1000 + index);
  const rgba = new Uint8Array(width * height * 4), subjectAlpha = new Uint8Array(width * height);
  const cx = width * (0.4 + random() * 0.2), cy = height * (0.4 + random() * 0.1);
  const rx = width * (0.18 + random() * 0.12), ry = height * (0.2 + random() * 0.1);
  const soft = 0.6 + random() * 2.5;
  const body = pale ? [228, 229, 231] : [Math.floor(random() * 200), Math.floor(random() * 200), Math.floor(random() * 200)];
  const footY = cy + ry;
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x, p = i * 4;
      const dx = (x - cx) / rx, dy = (y - cy) / ry;
      const a = Math.max(0, Math.min(1, (1 - Math.sqrt(dx * dx + dy * dy)) * Math.min(rx, ry) / soft + 0.5));
      const shade = y > footY - 1 && y < footY + height * 0.15 && Math.abs(x - cx) < rx * 1.2
        ? 28 * (1 - (y - footY) / (height * 0.15)) : 0;
      const caption = y > height * 0.9 && y < height * 0.93 && x > width * 0.1 && x < width * 0.3 && (x & 2) ? 60 : 0;
      const backdrop = 236 + Math.round((10 * y) / height) - shade - caption;
      for (let c = 0; c < 3; c += 1) {
        const product = glass ? backdrop - 5 - c : body[c]! + ((x * 3 + y * 5 + c * 11) & 7) - 4;
        rgba[p + c] = Math.max(0, Math.min(255, Math.round(a * product + (1 - a) * backdrop + (random() - 0.5) * 3)));
      }
      rgba[p + 3] = 255;
      subjectAlpha[i] = Math.round(a * 255);
    }
  }
  // A cast-shadow matte at half resolution under and right of the foot.
  const castW = Math.max(1, Math.floor(width / 2)), castH = Math.max(1, Math.floor(height / 2));
  const castAlpha = new Uint8Array(castW * castH);
  for (let y = 0; y < castH; y += 1) {
    for (let x = 0; x < castW; x += 1) {
      const sx = (x + 0.5) * 2, sy = (y + 0.5) * 2;
      if (sy > footY - 2 && sy < footY + height * 0.15 && sx > cx - rx && sx < cx + rx * 1.6) castAlpha[y * castW + x] = 90 + ((x * 7 + y * 3) % 120);
    }
  }
  const castShadow = { width: castW, height: castH, alpha: castAlpha, backdrop: [240, 240, 241] as const };
  const sweep = estimateStudioSweepField({ width, height, data: rgba });
  return { width, height, rgba, subjectAlpha, sweep, castShadow, glass };
}

interface Variant { readonly label: string; readonly input: FramedSubjectInput; readonly includeResampledSource: boolean }

const TONE_LUTS = [0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => Math.min(255, Math.round(v * (0.92 + c * 0.03) + 5)))) as unknown as [Uint8Array, Uint8Array, Uint8Array];

function variants(index: number): { sweepFound: boolean; list: Variant[] } {
  const scene = studioScene(index);
  const list: Variant[] = [];
  const side = 61 + index * 23;
  const targetSize = { width: side, height: side + (index % 2 === 0 ? 13 : -7) };
  const base = { width: scene.width, height: scene.height, rgba: scene.rgba, subjectAlpha: scene.subjectAlpha, targetSize };
  for (let bits = 0; bits < 32; bits += 1) {
    const sweep = (bits & 1) !== 0, cast = (bits & 2) !== 0, strokes = (bits & 4) !== 0;
    const detail = (bits & 8) !== 0, resampled = (bits & 16) !== 0;
    list.push({
      label: `scene ${index} keep sweep=${sweep} cast=${cast} strokes=${strokes} detail=${detail} resampled=${resampled}`,
      includeResampledSource: resampled,
      input: {
        ...base, shadow: 'keep', sweep: sweep ? scene.sweep : null, castShadow: cast ? scene.castShadow : undefined,
        filterStudioShadowStrokes: strokes, preserveFramingDetail: detail,
        refractiveTrimap: scene.glass && (bits & 3) === 3,
        background: bits % 3 === 0 ? [255, 255, 255] : [250, 246, 240],
        toneLuts: bits % 5 === 0 ? TONE_LUTS : null,
        targetFill: 0.7 + (bits % 4) * 0.07,
      },
    });
  }
  for (const shadow of ['rebuild', 'none'] as const) {
    for (const resampled of [false, true]) {
      list.push({
        label: `scene ${index} ${shadow} resampled=${resampled}`,
        includeResampledSource: resampled,
        input: { ...base, shadow, sweep: scene.sweep, allowNearBottomShadow: resampled, preserveFramingDetail: !resampled },
      });
    }
  }
  return { sweepFound: scene.sweep !== null, list };
}

function same(a: ArrayBufferView | undefined, b: ArrayBufferView | undefined): boolean {
  if (!a || !b) return a === b;
  return Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength));
}

describe('frameSubjectOnBackground stepped sweep render', () => {
  it('renders six studio scenes through every option path byte-identically to the reference', () => {
    let compared = 0, keptFootprint = 0, castFrames = 0, strokeFrames = 0, resampledFrames = 0, softPixels = 0;
    for (let index = 0; index < SCENES.length; index += 1) {
      const { sweepFound, list } = variants(index);
      expect(sweepFound, `scene ${index} sweep`).toBe(true);
      for (const { label, input, includeResampledSource } of list) {
        const got = (includeResampledSource ? frameSubjectOnBackground(input) : frameSubjectOnBackground(input, false)) as Partial<FramedSubjectResult> & Omit<FramedSubjectResult, 'resampledSource'>;
        const want = referenceFrame(input, includeResampledSource);
        expect(same(got.rgba, want.rgba), `${label} rgba`).toBe(true);
        expect(same(got.alpha, want.alpha), `${label} alpha`).toBe(true);
        expect(same(got.shadowFootprint, want.shadowFootprint), `${label} shadow`).toBe(true);
        expect(same(got.resampledSource, want.resampledSource), `${label} source`).toBe(true);
        expect(got.shadowStrokeDetected, label).toBe(want.shadowStrokeDetected);
        expect(got.bodyAltered, label).toBe(want.bodyAltered);
        expect(got.transform, label).toEqual(want.transform);
        expect(got.sourceBbox, label).toEqual(want.sourceBbox);
        if (input.shadow === 'keep') for (const f of got.shadowFootprint) keptFootprint += f;
        if (input.castShadow) castFrames += 1;
        if (got.shadowStrokeDetected) strokeFrames += 1;
        if (got.resampledSource) resampledFrames += 1;
        for (const a of got.alpha) if (a > 0 && a < 1) softPixels += 1;
        compared += 1;
      }
    }
    expect(compared).toBe(6 * 36);
    // The stepped sampler and the cast path write shadow pixels; the soft-edge resample path is reached.
    expect(keptFootprint).toBeGreaterThan(1000);
    expect(castFrames).toBe(6 * 16);
    expect(resampledFrames).toBe(6 * 18);
    expect(softPixels).toBeGreaterThan(1000);
    console.log(`frameSweep: ${compared} frames, ${keptFootprint} kept-shadow pixels, ${strokeFrames} stroke frames, ${softPixels} soft pixels`);
  }, 120_000);

  it('samples the sweep model to the same double as sampleStudioSweepAt in every cell', () => {
    const want = new Float64Array(3), got = new Float64Array(3);
    let cells = 0, mismatches = 0;
    for (let index = 0; index < SCENES.length; index += 1) {
      const sweep = studioScene(index).sweep!;
      for (let y = 0; y < sweep.height; y += 1) {
        for (let x = 0; x < sweep.width; x += 1) {
          sampleStudioSweepAt(sweep, x, y, want);
          frameRenderHelpersForTest.sampleSweepAt(sweep, x, y, got);
          for (let c = 0; c < 3; c += 1) if (!Object.is(got[c], want[c])) mismatches += 1;
          cells += 1;
        }
      }
    }
    expect(mismatches).toBe(0);
    expect(cells).toBeGreaterThan(100_000);
  });
});

// The render as it was before the stepped sampler (main at 1df173062d), kept here as the reference.
function referenceFrame(input: FramedSubjectInput, includeResampledSource = true): Omit<FramedSubjectResult, 'resampledSource'> & Partial<Pick<FramedSubjectResult, 'resampledSource'>> {
  const { width: sw, height: sh, rgba, subjectAlpha, targetSize, shadow = 'keep', sweep = null } = input;
  const background = input.background ?? WHITE;
  const targetFill = input.targetFill ?? 0.85;
  const sourceSize = { width: sw, height: sh };
  const sourceBbox = wholeProductBounds(subjectAlpha, sourceSize);
  if (!sourceBbox) throw new Error('empty-matte: the cutout found no product pixels');

  const transform = input.transform ?? planLayout(
    sourceBbox,
    sourceSize,
    { fill: { min: null, targetMin: 0, targetMax: 1, layoutTarget: targetFill }, exportCanvas: targetSize },
    { mode: 'centre', canvas: targetSize, targetFill },
  );

  const { foreground: sourceFg, alpha: sourceAlpha, glassModified, bodyAltered } = decontaminateSubjectForeground({
    width: sw, height: sh, rgba, subjectAlpha, background, sweep, toneLuts: input.toneLuts ?? null,
    sourceHasStraightAlpha: input.sourceHasStraightAlpha,
    sourceAlphaCutout: input.sourceAlphaCutout,
    refractiveTrimap: input.refractiveTrimap,
    preserveOpaqueInterior: input.preserveFramingDetail,
    glassBodyOnlyWhenRecognised: input.glassBodyOnlyWhenRecognised,
  });

  const { width: dw, height: dh } = targetSize;
  const dn = dw * dh;
  const outRgba = new Uint8Array(dn * 4);
  for (let i = 0; i < dn; i += 1) {
    outRgba[i * 4] = background[0];
    outRgba[i * 4 + 1] = background[1];
    outRgba[i * 4 + 2] = background[2];
    outRgba[i * 4 + 3] = 255;
  }
  const outAlpha = new Float32Array(dn);
  // Both planes start as the opaque backdrop.
  const outFg = outRgba.slice();

  const bgLin = linearBackground(background);
  const xw = resampleAxisWeights(dw, sw, transform.scale, transform.translateX, input.preserveFramingDetail);
  const yw = resampleAxisWeights(dh, sh, transform.scale, transform.translateY, input.preserveFramingDetail);

  if (xw.hi >= 0 && yw.hi >= 0) {
    const columns = xw.hi - xw.lo + 1;
    const rowColour = new Float64Array(columns * 3), rowAlpha = new Float64Array(columns);
    for (let dy = 0; dy < dh; dy += 1) {
      const ny = yw.count[dy]!;
      if (ny === 0) continue;
      rowColour.fill(0); rowAlpha.fill(0);
      for (let k = 0; k < ny; k += 1) {
        const wy = yw.weights[yw.offset[dy]! + k]!, sy = yw.start[dy]! + k;
        for (let c = 0; c < columns; c += 1) {
          const sx = xw.lo + c, si = sy * sw + sx, a = sourceAlpha[si]!;
          if (a === 0) continue;
          const wa = wy * a, p = si * 4;
          rowAlpha[c]! += wa;
          rowColour[c * 3]! += wa * SRGB8_TO_LINEAR[sourceFg[p]!]!;
          rowColour[c * 3 + 1]! += wa * SRGB8_TO_LINEAR[sourceFg[p + 1]!]!;
          rowColour[c * 3 + 2]! += wa * SRGB8_TO_LINEAR[sourceFg[p + 2]!]!;
        }
      }
      for (let dx = 0; dx < dw; dx += 1) {
        const nx = xw.count[dx]!;
        if (nx === 0) continue;
        let rawA = 0, r = 0, g = 0, b = 0;
        for (let k = 0; k < nx; k += 1) {
          const wx = xw.weights[xw.offset[dx]! + k]!, c = xw.start[dx]! + k - xw.lo;
          rawA += wx * rowAlpha[c]!;
          r += wx * rowColour[c * 3]!;
          g += wx * rowColour[c * 3 + 1]!;
          b += wx * rowColour[c * 3 + 2]!;
        }
        const a = rawA < ALPHA_SNAP ? 0 : rawA > 1 - ALPHA_SNAP ? 1 : rawA;
        if (a === 0) continue;
        const di = dy * dw + dx, p = di * 4;
        outAlpha[di] = a;
        if (a === 1) {
          // Opaque: `r + (1 - 1) * bg` is `r` and `min(1, r / 1)` encodes as `r` does, so both planes take one code.
          outRgba[p] = outFg[p] = encodeLinear(r);
          outRgba[p + 1] = outFg[p + 1] = encodeLinear(g);
          outRgba[p + 2] = outFg[p + 2] = encodeLinear(b);
          continue;
        }
        outRgba[p] = encodeLinear(r + (1 - a) * bgLin[0]);
        outRgba[p + 1] = encodeLinear(g + (1 - a) * bgLin[1]);
        outRgba[p + 2] = encodeLinear(b + (1 - a) * bgLin[2]);
        outFg[p] = encodeLinear(Math.min(1, r / a));
        outFg[p + 1] = encodeLinear(Math.min(1, g / a));
        outFg[p + 2] = encodeLinear(Math.min(1, b / a));
      }
    }
  }

  // Fill nearest core foreground colour outside `a > 0` so edge-shadow blending never mixes background twice.
  const hasFg = new Uint8Array(dn);
  for (let i = 0; i < dn; i += 1) if (outAlpha[i]! >= 0.5) hasFg[i] = 1;
  const nearest = nearestSiteIndex(hasFg, dw, dh, 8);
  for (let i = 0; i < dn; i += 1) {
    if (outAlpha[i]! > 0 && outAlpha[i]! < 0.2 && nearest[i]! >= 0) {
      const q = nearest[i]! * 4, p = i * 4;
      outFg[p] = outFg[q]!; outFg[p + 1] = outFg[q + 1]!; outFg[p + 2] = outFg[q + 2]!;
    }
  }

  let shadowFootprint: Uint8Array = new Uint8Array(dn);
  let shadowStrokeDetected = false;
  if (shadow === 'rebuild') {
    const darkening = buildRebuiltShadowField(outAlpha, dw, dh, input.shadowStrength, input.allowNearBottomShadow === true);
    shadowFootprint = applyShadowToBackground(outRgba, outAlpha, outFg, darkening, background, dw, dh, input.allowNearBottomShadow);
  } else if (shadow === 'keep' && (sweep || input.castShadow)) {
    const filterStrokes = !!sweep && input.filterStudioShadowStrokes === true;
    const half = new Uint8Array(dn);
    for (let i = 0; i < dn; i += 1) if (outAlpha[i]! >= 0.25) half[i] = 1;
    const distSq = squaredDistanceLean(half, dw, dh);
    const placedLongest = Math.max(
      transform.placedBox.right - transform.placedBox.left,
      transform.placedBox.bottom - transform.placedBox.top,
    );
    const maxReach = Math.max(8, Math.round(placedLongest * 0.065));
    const darkening = new Float32Array(dn);
    const cast = input.castShadow;
    const castDarkening = cast ? new Uint8Array(dn * 3) : null;
    const srgbDrop = filterStrokes ? new Float32Array(dn) : null;
    const bPix = new Float64Array(3), measured = new Float64Array(3);
    const deadband = Math.max(0.018, ((sweep?.noiseSigma ?? 0) * 2.0) / 255);
    if (cast) bPix.set(cast.backdrop);

    for (let dy = 0; dy < dh; dy += 1) {
      const sy = Math.round((dy + 0.5 - transform.translateY) / transform.scale - 0.5);
      if (sy < 0 || sy >= sh) continue;
      // A glass wall can carry sweep tint right up to the foot. Ease in the grounded
      // shadow there so its upper edge cannot create a straight line across the sweep.
      const grounding = input.refractiveTrimap
        ? smoothstep(0.92, 1, (sy - sourceBbox.y) / sourceBbox.height) : 1;
      if (grounding === 0) continue;
      const wy = sweep ? Math.min(sweep.height - 1, Math.floor((sy + 0.5) * sweep.height / sh)) : 0;
      for (let dx = 0; dx < dw; dx += 1) {
        const di = dy * dw + dx;
        if (outAlpha[di]! >= (cast ? 0.999 : 0.5)) continue;
        const d = Math.sqrt(distSq[di]!);
        if (d > maxReach && !cast) continue;
        const sx = Math.round((dx + 0.5 - transform.translateX) / transform.scale - 0.5);
        if (sx < 0 || sx >= sw) continue;
        const wx = sweep ? Math.min(sweep.width - 1, Math.floor((sx + 0.5) * sweep.width / sw)) : 0;
        const isSweepShadow = sweep?.sweepShadow[wy * sweep.width + wx];
        const castX = cast ? Math.floor((sx + 0.5) * cast.width / sw) : 0;
        const castY = cast ? Math.floor((sy + 0.5) * cast.height / sh) : 0;
        const castCoverage = cast ? cast.alpha[castY * cast.width + castX]! / 255 : 0;
        if (d > maxReach && !castCoverage) continue;
        if (!filterStrokes && !isSweepShadow && !castCoverage) continue;
        if (sweep) sampleStudioSweepAt(sweep, wx, wy, bPix);
        const sp = (sy * sw + sx) * 4;
        measureAgainstSweep(rgba, sp, bPix, measured);
        const ratioSum = measured[0]!, rMin = measured[1]!, rMax = measured[2]!;
        if (srgbDrop && rMax <= 1.02 && rMax - rMin <= 0.08) srgbDrop[di] = lumaDropAgainstSweep(rgba, sp, bPix);
        const rawDrop = Math.max(0, 1 - ratioSum / 3);
        const cleanFade = smoothstep(deadband, deadband * 2.8, rawDrop);
        if (castDarkening && castCoverage) {
          for (let c = 0; c < 3; c += 1) {
            const bClamped = Math.max(1, Math.min(255, Math.round(bPix[c]!)));
            const transmission = SRGB8_TO_LINEAR[rgba[sp + c]!]! / Math.max(0.05, SRGB8_TO_LINEAR[bClamped]!);
            castDarkening[di * 3 + c] = Math.round(255 * Math.max(0, 1 - transmission) * cleanFade * castCoverage);
          }
        }
        if (outAlpha[di]! >= 0.5 || (!isSweepShadow && !filterStrokes)) continue;
        const shade = keptShadeWeight(rgba, sp, bPix, rMin, rMax, filterStrokes);
        if (shade === 0) continue;
        const reachFade = 1 - smoothstep(maxReach * 0.45, maxReach, d);
        darkening[di] = rawDrop * reachFade * cleanFade * grounding * (1 - outAlpha[di]!) * shade;
      }
    }
    if (srgbDrop) {
      const filtered = filterKeptStudioShadowField({
        darkening,
        srgbDrop,
        alpha: outAlpha,
        distSq,
        maxReach,
        productTop: transform.placedBox.top,
        productBottom: transform.placedBox.bottom,
        refractiveTrimap: input.refractiveTrimap,
        width: dw,
        height: dh,
      });
      shadowStrokeDetected = filtered.shadowStrokeDetected;
    }
    if (filterStrokes) carryShadeUnderSoftEdge(darkening, outAlpha, distSq, dw, dh);
    shadowFootprint = applyShadowToBackground(outRgba, outAlpha, outFg, darkening, background, dw, dh, false, castDarkening ?? undefined);
  }

  const result = {
    width: dw,
    height: dh,
    rgba: outRgba,
    alpha: outAlpha,
    shadowFootprint,
    ...(shadowStrokeDetected ? { shadowStrokeDetected: true } : {}),
    ...(bodyAltered ? { bodyAltered: true } : {}),
    transform,
    sourceBbox,
  };
  if (!includeResampledSource) return result;

  let sourceForResample = rgba;
  if (input.toneLuts || glassModified) {
    const [lutR, lutG, lutB] = input.toneLuts ?? [null, null, null];
    const toned = rgba.slice();
    for (let i = 0; i < sw * sh; i += 1) {
      const p = i * 4;
      if (glassModified && glassModified[i]) {
        toned[p] = sourceFg[p]!;
        toned[p + 1] = sourceFg[p + 1]!;
        toned[p + 2] = sourceFg[p + 2]!;
      } else if (lutR && lutG && lutB) {
        toned[p] = lutR[toned[p]!]!;
        toned[p + 1] = lutG[toned[p + 1]!]!;
        toned[p + 2] = lutB[toned[p + 2]!]!;
      }
    }
    sourceForResample = toned;
  }
  const resampledSource = resampleSourceOpaque({ width: sw, height: sh, data: sourceForResample }, transform, 'tent');
  return { ...result, resampledSource };
}
