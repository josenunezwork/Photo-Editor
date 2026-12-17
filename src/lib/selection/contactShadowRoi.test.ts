import { describe, expect, it } from 'vitest';
import { srgbToLinearChannel } from '@/lib/color/color';
import { extractGroundedContactShadowAlpha8Roi } from './contactShadowRoi';
import { extractGroundedContactShadowAlpha8 } from './subjectMattePreparation';

const SRGB8_TO_LINEAR: Float64Array = Float64Array.from({ length: 256 }, (_, code) => srgbToLinearChannel(code / 255));

/**
 * Exact pre-optimization full-frame reference implementation of `extractGroundedContactShadowAlpha8`
 * used to verify parity across interior, image-border-clamped, small, and randomized synthetic scenes.
 */
function referenceExtractGroundedContactShadowAlpha8(
  width: number,
  height: number,
  rgba: Uint8Array,
  subjectAlpha: Uint8Array,
  options?: Readonly<{ hasFace?: boolean }>,
): Uint8Array | null {
  if (
    options?.hasFace === true
    || width < 16
    || height < 16
    || rgba.length !== width * height * 4
    || subjectAlpha.length !== width * height
  ) {
    return null;
  }

  let minX = width, maxX = -1, minY = height, maxY = -1, subjectPixels = 0;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (subjectAlpha[row + x]! >= 128) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        subjectPixels += 1;
      }
    }
  }
  if (subjectPixels < 16 || maxX < minX || maxY < minY) return null;
  if (minY < Math.floor(height * 0.015) || maxY >= height - Math.max(2, Math.floor(height * 0.025))) return null;

  const objW = maxX - minX + 1;
  const objH = maxY - minY + 1;
  if (objW < 6 || objH < 6) return null;

  const refY0 = Math.max(0, minY + Math.floor(objH * 0.62));
  const refY1 = Math.min(height - 1, maxY + Math.max(4, Math.round(objH * 0.14)));
  const marginInner = Math.max(3, Math.round(objW * 0.10));
  const marginOuter = Math.max(marginInner + 4, Math.round(objW * 0.35));

  let sumR = 0, sumG = 0, sumB = 0, sumY = 0, sumY2 = 0, bgSamples = 0;
  for (let y = refY0; y <= refY1; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      const distLeft = minX - x;
      const distRight = x - maxX;
      const inFlank = (distLeft >= marginInner && distLeft <= marginOuter)
        || (distRight >= marginInner && distRight <= marginOuter);
      if (!inFlank) continue;
      const idx = row + x;
      if (subjectAlpha[idx]! > 8) continue;
      const o = idx * 4;
      const r = SRGB8_TO_LINEAR[rgba[o]!]!;
      const g = SRGB8_TO_LINEAR[rgba[o + 1]!]!;
      const b = SRGB8_TO_LINEAR[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      sumR += r; sumG += g; sumB += b;
      sumY += luma; sumY2 += luma * luma;
      bgSamples += 1;
    }
  }
  if (bgSamples < 20) return null;
  const meanR = sumR / bgSamples;
  const meanG = sumG / bgSamples;
  const meanB = sumB / bgSamples;
  const meanY = sumY / bgSamples;
  const stdY = Math.sqrt(Math.max(0, sumY2 / bgSamples - meanY * meanY));
  if (meanY < 0.14 || stdY > 0.09) return null;

  const baseChromaR = meanR / meanY;
  const baseChromaG = meanG / meanY;
  const baseChromaB = meanB / meanY;

  const zoneX0 = Math.max(2, minX - Math.max(3, Math.round(objW * 0.12)));
  const zoneX1 = Math.min(width - 3, maxX + Math.max(3, Math.round(objW * 0.12)));
  const zoneY0 = Math.max(2, minY + Math.floor(objH * 0.72));
  const zoneY1 = Math.min(height - 3, maxY + Math.max(4, Math.round(objH * 0.12)));

  const candidate = new Float32Array(width * height);
  const mask = new Uint8Array(width * height);
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (subjectAlpha[idx]! >= 220) continue;
      const o = idx * 4;
      const r = SRGB8_TO_LINEAR[rgba[o]!]!;
      const g = SRGB8_TO_LINEAR[rgba[o + 1]!]!;
      const b = SRGB8_TO_LINEAR[rgba[o + 2]!]!;
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      const darkening = 1 - luma / meanY;
      if (darkening < 0.05 || darkening > 0.68) continue;
      if (luma > 0.015) {
        const chromaDiff = Math.max(
          Math.abs(r / luma - baseChromaR),
          Math.abs(g / luma - baseChromaG),
          Math.abs(b / luma - baseChromaB),
        );
        if (chromaDiff > 0.28) continue;
      }
      mask[idx] = 1;
      candidate[idx] = Math.min(0.68, (darkening - 0.03) * 0.95);
    }
  }

  const connected = new Uint8Array(width * height);
  const queue = new Int32Array(width * height);
  let head = 0, tail = 0;
  for (let y = zoneY0; y <= zoneY1; y += 1) {
    const row = y * width;
    for (let x = zoneX0; x <= zoneX1; x += 1) {
      const idx = row + x;
      if (!mask[idx] || connected[idx]) continue;
      let touchesBase = false;
      for (let dy = -2; dy <= 2 && !touchesBase; dy += 1) {
        const ny = y + dy;
        if (ny < 0 || ny >= height) continue;
        for (let dx = -2; dx <= 2; dx += 1) {
          const nx = x + dx;
          if (nx >= 0 && nx < width && subjectAlpha[ny * width + nx]! >= 180) {
            touchesBase = true;
            break;
          }
        }
      }
      if (touchesBase) {
        connected[idx] = 1;
        queue[tail++] = idx;
      }
    }
  }
  while (head < tail) {
    const cur = queue[head++]!;
    const cx = cur % width;
    const cy = (cur - cx) / width;
    if (cx > zoneX0 && mask[cur - 1] && !connected[cur - 1]) { connected[cur - 1] = 1; queue[tail++] = cur - 1; }
    if (cx < zoneX1 && mask[cur + 1] && !connected[cur + 1]) { connected[cur + 1] = 1; queue[tail++] = cur + 1; }
    if (cy > zoneY0 && mask[cur - width] && !connected[cur - width]) { connected[cur - width] = 1; queue[tail++] = cur - width; }
    if (cy < zoneY1 && mask[cur + width] && !connected[cur + width]) { connected[cur + width] = 1; queue[tail++] = cur + width; }
  }
  if (tail < Math.max(6, Math.round(objW * 0.08))) return null;

  const field = new Float32Array(width * height);
  for (let i = 0; i < tail; i += 1) {
    const idx = queue[i]!;
    field[idx] = candidate[idx]!;
  }

  const blurR = Math.max(1, Math.min(8, Math.round(Math.min(width, height) * 0.006)));
  const temp = new Float32Array(width * height);
  const weightSum1D = (blurR + 1) * (blurR + 1);
  for (let pass = 0; pass < 2; pass += 1) {
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      const row = y * width;
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dx = -blurR; dx <= blurR; dx += 1) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          sum += field[row + sx]! * (blurR + 1 - Math.abs(dx));
        }
        temp[row + x] = sum / weightSum1D;
      }
    }
    for (let y = Math.max(0, zoneY0 - blurR * 2); y <= Math.min(height - 1, zoneY1 + blurR * 2); y += 1) {
      for (let x = Math.max(0, zoneX0 - blurR * 2); x <= Math.min(width - 1, zoneX1 + blurR * 2); x += 1) {
        let sum = 0;
        for (let dy = -blurR; dy <= blurR; dy += 1) {
          const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
          sum += temp[sy * width + x]! * (blurR + 1 - Math.abs(dy));
        }
        field[y * width + x] = sum / weightSum1D;
      }
    }
  }

  const out = new Uint8Array(width * height);
  let anyShadow = false;
  for (let i = 0; i < out.length; i += 1) {
    const v = Math.round(Math.min(185, field[i]! * 255));
    if (v >= 4) {
      out[i] = v;
      anyShadow = true;
    }
  }
  return anyShadow ? out : null;
}

interface SyntheticSceneOpts {
  readonly width: number;
  readonly height: number;
  readonly boxX0: number;
  readonly boxX1: number;
  readonly boxY0: number;
  readonly boxY1: number;
  readonly bgRgb?: readonly [number, number, number];
  readonly shadowRx?: number;
  readonly shadowRy?: number;
  readonly shadowCenterY?: number;
  readonly detachedPatch?: Readonly<{ x0: number; x1: number; y0: number; y1: number }>;
  readonly noiseAmp?: number;
  readonly seed?: number;
}

function makeSyntheticScene(opts: SyntheticSceneOpts): { rgba: Uint8Array; alpha: Uint8Array } {
  const { width, height, boxX0, boxX1, boxY0, boxY1 } = opts;
  const [bgR, bgG, bgB] = opts.bgRgb ?? [224, 224, 220];
  const cx = (boxX0 + boxX1) * 0.5;
  const rx = opts.shadowRx ?? Math.max(6, (boxX1 - boxX0) * 0.62);
  const ry = opts.shadowRy ?? Math.max(4, (boxY1 - boxY0) * 0.14);
  const cy = opts.shadowCenterY ?? boxY1 + Math.max(1, Math.round(ry * 0.35));
  const noiseAmp = opts.noiseAmp ?? 0;
  let rng = (opts.seed ?? 0x9e3779b9) >>> 0;
  const nextNoise = (): number => {
    rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
    return (((rng >>> 24) / 255) * 2 - 1) * noiseAmp;
  };

  const rgba = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const idx = y * width + x;
      const o = idx * 4;
      const inBox = x >= boxX0 && x <= boxX1 && y >= boxY0 && y <= boxY1;
      const shadowDist = Math.hypot((x - cx) / rx, (y - cy) / ry);
      const inDetached = opts.detachedPatch !== undefined
        && x >= opts.detachedPatch.x0 && x <= opts.detachedPatch.x1
        && y >= opts.detachedPatch.y0 && y <= opts.detachedPatch.y1;
      if (inBox) {
        rgba[o] = 165; rgba[o + 1] = 92; rgba[o + 2] = 38; rgba[o + 3] = 255;
        alpha[idx] = 255;
      } else if (inDetached) {
        rgba[o] = Math.round(bgR * 0.68);
        rgba[o + 1] = Math.round(bgG * 0.68);
        rgba[o + 2] = Math.round(bgB * 0.68);
        rgba[o + 3] = 255;
      } else if (y >= boxY1 - 2 && shadowDist <= 1) {
        const factor = 0.58 + 0.36 * shadowDist;
        const n = noiseAmp > 0 ? nextNoise() : 0;
        rgba[o] = Math.max(0, Math.min(255, Math.round(bgR * factor + n)));
        rgba[o + 1] = Math.max(0, Math.min(255, Math.round(bgG * factor + n)));
        rgba[o + 2] = Math.max(0, Math.min(255, Math.round(bgB * factor + n)));
        rgba[o + 3] = 255;
      } else {
        const n = noiseAmp > 0 ? nextNoise() : 0;
        rgba[o] = Math.max(0, Math.min(255, Math.round(bgR + n)));
        rgba[o + 1] = Math.max(0, Math.min(255, Math.round(bgG + n)));
        rgba[o + 2] = Math.max(0, Math.min(255, Math.round(bgB + n)));
        rgba[o + 3] = 255;
      }
    }
  }
  return { rgba, alpha };
}

function maxByteDiff(a: Uint8Array | null, b: Uint8Array | null): number {
  if (a === null || b === null) {
    return a === b ? 0 : 255;
  }
  if (a.length !== b.length) return 255;
  let maxDiff = 0;
  for (let i = 0; i < a.length; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d > maxDiff) maxDiff = d;
  }
  return maxDiff;
}

describe('extractGroundedContactShadowAlpha8Roi', () => {
  it('matches the full-frame reference bit-for-bit on the standard tabletop scene and delegates via subjectMattePreparation', () => {
    const width = 80, height = 80;
    const { rgba, alpha } = makeSyntheticScene({
      width, height, boxX0: 28, boxX1: 52, boxY0: 14, boxY1: 58,
      bgRgb: [220, 220, 218], shadowRx: 15, shadowRy: 5, shadowCenterY: 60,
    });
    const ref = referenceExtractGroundedContactShadowAlpha8(width, height, rgba, alpha, { hasFace: false });
    const roi = extractGroundedContactShadowAlpha8Roi(width, height, rgba, alpha, { hasFace: false });
    const viaEntry = extractGroundedContactShadowAlpha8(width, height, rgba, alpha, { hasFace: false });

    expect(ref).not.toBeNull();
    expect(roi).toEqual(ref);
    expect(viaEntry).toEqual(ref);
  });

  it('matches image-border clamping on left, right, top, and bottom borders', () => {
    const borderCases: readonly SyntheticSceneOpts[] = [
      // Left edge touched (px0 === 0, left flank absent; shadow stays under subject so right flank is clean)
      { width: 120, height: 120, boxX0: 0, boxX1: 30, boxY0: 20, boxY1: 90, shadowRx: 17, shadowRy: 10 },
      // Right edge touched (px1 === width - 1, right flank absent — exercises right-edge extended box sum)
      { width: 120, height: 120, boxX0: 89, boxX1: 119, boxY0: 20, boxY1: 90, shadowRx: 17, shadowRy: 10 },
      // Bottom edge touched (py1 === height - 1 — exercises bottom-edge vertical ring clamp)
      { width: 200, height: 200, boxX0: 55, boxX1: 145, boxY0: 20, boxY1: 193, shadowRx: 48, shadowRy: 10, shadowCenterY: 195 },
      // Both left and right edges touched with blurR = 3 (500px wide, clean flanks on top/sides via narrow boxX0..boxX1? No: wide box with shadow touching edges, flanks exist inside margin)
      { width: 500, height: 420, boxX0: 50, boxX1: 449, boxY0: 40, boxY1: 390, shadowRx: 210, shadowRy: 22, shadowCenterY: 400 },
      // Short/tight zone where ph <= blurR + 1 (blurR = 1, 24x20 near minimum size)
      { width: 24, height: 20, boxX0: 7, boxX1: 16, boxY0: 4, boxY1: 15, shadowRx: 6, shadowRy: 3, shadowCenterY: 16 },
    ];

    for (const scene of borderCases) {
      const { rgba, alpha } = makeSyntheticScene(scene);
      const ref = referenceExtractGroundedContactShadowAlpha8(scene.width, scene.height, rgba, alpha);
      const roi = extractGroundedContactShadowAlpha8Roi(scene.width, scene.height, rgba, alpha);
      expect(ref, `scene ${scene.width}x${scene.height}`).not.toBeNull();
      expect(maxByteDiff(roi, ref)).toBeLessThanOrEqual(1);
    }
  });

  it('rejects sparse masks with fewer than 16 opaque pixels even when bounding box is large', () => {
    const width = 80, height = 80;
    const rgba = new Uint8Array(width * height * 4);
    rgba.fill(220);
    const alpha = new Uint8Array(width * height);
    // 10 scattered pixels spanning 40x40 (objW = 41 >= 6, objH = 41 >= 6, but subjectPixels = 10 < 16)
    for (let i = 0; i < 10; i += 1) {
      alpha[(20 + i * 4) * width + (20 + i * 4)] = 255;
    }
    expect(referenceExtractGroundedContactShadowAlpha8(width, height, rgba, alpha)).toBeNull();
    expect(extractGroundedContactShadowAlpha8Roi(width, height, rgba, alpha)).toBeNull();
  });

  it('drops detached dark shadow patches in the shadow zone without leaking candidate values into output', () => {
    const width = 160, height = 160;
    const { rgba, alpha } = makeSyntheticScene({
      width, height, boxX0: 50, boxX1: 110, boxY0: 24, boxY1: 110,
      shadowRx: 22, shadowRy: 8, shadowCenterY: 113,
      // Detached dark patch well inside [zoneX0..zoneX1] x [zoneY0..zoneY1] but disconnected from base & shadow
      detachedPatch: { x0: 114, x1: 117, y0: 118, y1: 122 },
    });
    const ref = referenceExtractGroundedContactShadowAlpha8(width, height, rgba, alpha);
    const roi = extractGroundedContactShadowAlpha8Roi(width, height, rgba, alpha);
    expect(ref).not.toBeNull();
    expect(maxByteDiff(roi, ref)).toBeLessThanOrEqual(1);
    expect(roi![120 * width + 115]).toBe(0);
  });

  it('preserves all null rejection paths identically (face, dark backdrop, textured backdrop, edge-cropped, small)', () => {
    const width = 80, height = 80;
    const base = makeSyntheticScene({ width, height, boxX0: 24, boxX1: 56, boxY0: 14, boxY1: 58 });
    expect(extractGroundedContactShadowAlpha8Roi(width, height, base.rgba, base.alpha, { hasFace: true })).toBeNull();
    expect(extractGroundedContactShadowAlpha8Roi(15, 80, new Uint8Array(15 * 80 * 4), new Uint8Array(15 * 80))).toBeNull();
    expect(extractGroundedContactShadowAlpha8Roi(width, height, base.rgba.subarray(0, 10), base.alpha)).toBeNull();

    // Dark backdrop (meanY < 0.14)
    const dark = makeSyntheticScene({ width, height, boxX0: 24, boxX1: 56, boxY0: 14, boxY1: 58, bgRgb: [60, 60, 60] });
    expect(extractGroundedContactShadowAlpha8Roi(width, height, dark.rgba, dark.alpha)).toBeNull();

    // Textured backdrop (stdY > 0.09)
    const busy = makeSyntheticScene({ width, height, boxX0: 24, boxX1: 56, boxY0: 14, boxY1: 58, noiseAmp: 75, seed: 7 });
    expect(referenceExtractGroundedContactShadowAlpha8(width, height, busy.rgba, busy.alpha)).toBeNull();
    expect(extractGroundedContactShadowAlpha8Roi(width, height, busy.rgba, busy.alpha)).toBeNull();

    // Touches bottom edge (cropped subject)
    const bottomCropped = makeSyntheticScene({ width, height, boxX0: 24, boxX1: 56, boxY0: 14, boxY1: 79 });
    expect(extractGroundedContactShadowAlpha8Roi(width, height, bottomCropped.rgba, bottomCropped.alpha)).toBeNull();

    // Touches top edge
    const topCropped = makeSyntheticScene({ width, height, boxX0: 24, boxX1: 56, boxY0: 0, boxY1: 58 });
    expect(extractGroundedContactShadowAlpha8Roi(width, height, topCropped.rgba, topCropped.alpha)).toBeNull();
  });

  it('maintains <= 1/255 parity across every blurR (1..8) and noisy synthetic scenes', () => {
    // Sizes chosen so blurR = clamp(1, 8, round(min(w, h) * 0.006)) hits 1, 2, 3, 4, 6, 8.
    const sizes: readonly (readonly [number, number])[] = [
      [120, 120], // blurR = 1
      [340, 340], // blurR = 2
      [500, 500], // blurR = 3
      [700, 680], // blurR = 4
      [1000, 1000], // blurR = 6
      [1400, 1400], // blurR = 8
    ];

    for (let i = 0; i < sizes.length; i += 1) {
      const [width, height] = sizes[i]!;
      const { rgba, alpha } = makeSyntheticScene({
        width,
        height,
        boxX0: Math.round(width * 0.25),
        boxX1: Math.round(width * 0.72),
        boxY0: Math.round(height * 0.14),
        boxY1: Math.round(height * 0.78),
        bgRgb: [228, 224, 218],
        noiseAmp: 6,
        seed: 100 + i,
      });
      const ref = referenceExtractGroundedContactShadowAlpha8(width, height, rgba, alpha);
      const roi = extractGroundedContactShadowAlpha8Roi(width, height, rgba, alpha);
      expect(ref).not.toBeNull();
      expect(maxByteDiff(roi, ref)).toBeLessThanOrEqual(1);
    }
  });
});
