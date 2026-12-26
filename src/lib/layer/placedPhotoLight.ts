import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import type { CubeLut3D } from '@/lib/pixelOps/lutCube';

export interface RgbPixels {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface RectBox {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export interface PlacedLightInput {
  /** Destination photo composite without the placed layer (straight sRGB RGBA). */
  readonly destination: RgbPixels;
  /** Destination pixel rectangle where the visible placed object stands, in `destination` coordinates. */
  readonly placeRect: RectBox;
  /** Source photo sample (straight sRGB RGBA), used to estimate the source photo's own light. */
  readonly source: RgbPixels;
  /** Optional object mask in `source` coordinates (0..255). Helps separate object from source lighting. */
  readonly sourceMask?: Uint8Array | null;
}

export interface PlacedLightResult {
  readonly cube: CubeLut3D;
  /** Recommended starting strength (0..1) so the user can dial it either softer or stronger. */
  readonly defaultStrength: number;
  /** Linear RGB gain applied to neutral mid-white (for diagnostics/tests). */
  readonly gains: readonly [number, number, number];
  /** Subtle linear shadow floor added to match destination atmosphere/film black level. */
  readonly shadowFloor: readonly [number, number, number];
}

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const LUT_SIZE = 9;

const clamp = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const lumaOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

interface LightEstimate {
  /** Representative brightness in linear light (0..1), combining local ambience and scene key light. */
  readonly level: number;
  /** Warmth (linear R / B ratio) of the illuminant, damped toward 1 when the region looks painted/saturated. */
  readonly warmth: number;
  /** Subtle green-magenta axis (linear G / sqrt(R*B)), tightly bounded so painted furniture never dyes whites green. */
  readonly tint: number;
  /** Shadow floor (5th-percentile linear RGB) of the local environment. */
  readonly blackFloor: readonly [number, number, number];
  /** Confidence 0..1 that the measured chromaticity is light rather than colored paint/grass/sofa. */
  readonly neutralTrust: number;
}

/**
 * Estimates illuminant brightness, color temperature, and black floor inside a pixel region.
 * Low-saturation pixels carry far more weight for chromaticity so a green sofa, red brick wall,
 * or blue rug never tricks the illuminant estimate into tinting white, gray, or skin.
 */
function estimateRegionLight(
  pixels: RgbPixels,
  bounds: RectBox,
  excludeMask?: Uint8Array | null,
): LightEstimate {
  const { width, height, data } = pixels;
  const x0 = Math.max(0, Math.floor(bounds.x));
  const y0 = Math.max(0, Math.floor(bounds.y));
  const x1 = Math.min(width, Math.ceil(bounds.x + bounds.w));
  const y1 = Math.min(height, Math.ceil(bounds.y + bounds.h));
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const stride = Math.max(1, Math.floor(Math.sqrt(area / 4096)));

  const lumas: number[] = [];
  const lowR: number[] = [];
  const lowG: number[] = [];
  const lowB: number[] = [];

  // Two accumulators for illuminant color: neutral/Planckian pixels (warm/cool light, not green/purple paint).
  let neutR = 0, neutG = 0, neutB = 0, neutW = 0;
  let allW = 0, offAxisSum = 0;

  for (let y = y0; y < y1; y += stride) {
    const row = y * width;
    for (let x = x0; x < x1; x += stride) {
      const idx = row + x;
      if (excludeMask && excludeMask[idx]! >= 128) continue;
      const p = idx * 4;
      if (data[p + 3]! < 160) continue;
      const rS = data[p]! / 255;
      const gS = data[p + 1]! / 255;
      const bS = data[p + 2]! / 255;
      const r = LINEAR[data[p]!]!;
      const g = LINEAR[data[p + 1]!]!;
      const b = LINEAR[data[p + 2]!]!;
      const yLin = lumaOf(r, g, b);
      lumas.push(yLin);
      lowR.push(r);
      lowG.push(g);
      lowB.push(b);

      const mx = Math.max(r, g, b);
      const mn = Math.min(r, g, b);
      // Skip clipped speculars/windows (no reliable color) and near-black noise.
      if (mn > 0.94 || mx < 0.015) continue;
      const maxS = Math.max(rS, gS, bS);
      const minS = Math.min(rS, gS, bS);
      const satS = (maxS - minS) / Math.max(1e-4, maxS);
      // Real light lies along the warm-cool Planckian axis where green sits near the average of red & blue.
      // Painted surfaces (green sofa, foliage, purple wall) depart sharply off that axis.
      const rbMidS = 0.5 * (rS + bS);
      const offAxis = Math.abs(gS - rbMidS) / Math.max(0.08, maxS);
      allW += 1;
      offAxisSum += offAxis;

      const planckGate = Math.exp(-((offAxis / 0.14) ** 2));
      const satGate = Math.exp(-((Math.max(0, satS - 0.18) / 0.42) ** 2));
      const brightWeight = Math.sqrt(clamp(yLin, 0.02, 1));
      const weight = planckGate * satGate * brightWeight;
      if (weight > 1e-4) {
        neutR += r * weight;
        neutG += g * weight;
        neutB += b * weight;
        neutW += weight;
      }
    }
  }

  if (lumas.length === 0) {
    return { level: 0.35, warmth: 1, tint: 1, blackFloor: [0, 0, 0], neutralTrust: 0 };
  }

  lumas.sort((a, b) => a - b);
  lowR.sort((a, b) => a - b);
  lowG.sort((a, b) => a - b);
  lowB.sort((a, b) => a - b);

  const pct = (arr: number[], q: number) => arr[clamp(Math.floor(arr.length * q), 0, arr.length - 1)]!;
  // Blend median ambience (45%) with upper-quartile key light (85%): dark rooms read clearly dark,
  // bright rooms read clearly bright, without a tiny lamp distorting an entire dark room.
  const p50 = pct(lumas, 0.5);
  const p85 = pct(lumas, 0.85);
  const level = clamp(0.45 * p50 + 0.55 * p85, 0.015, 0.95);

  const blackFloor: [number, number, number] = [
    clamp(pct(lowR, 0.04), 0, 0.14),
    clamp(pct(lowG, 0.04), 0, 0.14),
    clamp(pct(lowB, 0.04), 0, 0.14),
  ];

  // Trust chromaticity only when enough pixels lie close to the warm-cool illuminant axis (not green/magenta paint).
  const neutralShare = allW > 0 ? neutW / allW : 0;
  const meanOffAxis = allW > 0 ? offAxisSum / allW : 1;
  const neutralTrust = clamp(neutralShare * 2.2, 0, 1) * clamp((0.28 - meanOffAxis) / 0.2, 0.05, 1);

  let warmth = 1;
  let tint = 1;
  if (neutW > 1e-4) {
    const r = neutR / neutW;
    const g = neutG / neutW;
    const b = neutB / neutW;
    warmth = clamp(Math.max(1e-4, r) / Math.max(1e-4, b), 0.45, 2.2);
    // Green-magenta shift in real light is very narrow; keep it tightly restrained.
    tint = clamp(g / Math.max(1e-4, Math.sqrt(r * b)), 0.92, 1.08);
  }

  return { level, warmth, tint, blackFloor, neutralTrust };
}

/** Smooth indicator 0..1 for human skin tones in sRGB space so chromatic shifts stay extra gentle on skin. */
function skinProtectionWeight(rSrgb: number, gSrgb: number, bSrgb: number): number {
  const max = Math.max(rSrgb, gSrgb, bSrgb);
  const min = Math.min(rSrgb, gSrgb, bSrgb);
  const delta = max - min;
  if (max < 0.14 || delta < 0.03) return 0;
  const sat = delta / max;
  if (sat < 0.1 || sat > 0.72) return 0;
  let hue = 0;
  if (max === rSrgb) hue = 60 * (((gSrgb - bSrgb) / delta) % 6);
  else if (max === gSrgb) hue = 60 * ((bSrgb - rSrgb) / delta + 2);
  else hue = 60 * ((rSrgb - gSrgb) / delta + 4);
  if (hue < 0) hue += 360;
  // Skin hues cluster roughly around 6°..44° (red-orange to warm tan).
  const hueDist = Math.min(Math.abs(hue - 24), 360 - Math.abs(hue - 24));
  const hueMatch = clamp(1 - Math.max(0, hueDist - 12) / 16, 0, 1);
  const satMatch = clamp(1 - Math.max(0, Math.abs(sat - 0.36) - 0.16) / 0.2, 0, 1);
  return hueMatch * satMatch;
}

/**
 * True when `destination` has enough opaque pixels around `placeRect` to measure real scene light,
 * rather than empty transparency (e.g. a 1-layer photo with nothing visible beneath the layer).
 */
export function hasUsableDestinationLight(destination: RgbPixels, placeRect: RectBox): boolean {
  const { width, height, data } = destination;
  if (width <= 0 || height <= 0 || data.length < width * height * 4) return false;
  const padX = Math.max(16, placeRect.w * 0.65);
  const padY = Math.max(16, placeRect.h * 0.65);
  const x0 = Math.max(0, Math.floor(placeRect.x - padX));
  const y0 = Math.max(0, Math.floor(placeRect.y - padY));
  const x1 = Math.min(width, Math.ceil(placeRect.x + placeRect.w + padX));
  const y1 = Math.min(height, Math.ceil(placeRect.y + placeRect.h + padY));
  if (x1 <= x0 || y1 <= y0) return false;

  const area = (x1 - x0) * (y1 - y0);
  const stride = Math.max(1, Math.floor(Math.sqrt(area / 4096)));
  let sampled = 0;
  let opaque = 0;
  for (let y = y0; y < y1; y += stride) {
    const row = y * width;
    for (let x = x0; x < x1; x += stride) {
      sampled += 1;
      if (data[(row + x) * 4 + 3]! >= 160) opaque += 1;
    }
  }
  return opaque >= 16 && sampled > 0 && opaque / sampled >= 0.08;
}

/**
 * Builds a conservative, scene-aware 3D LUT that matches a cut-out object's light, warmth, and shadow floor
 * to the place where it stands in the destination photo.
 *
 * Design principle ("better a little too little than too much"):
 * - Brightness adapts cleanly to dark rooms vs bright daylight with highlight roll-off so whites never clip.
 * - Color temperature adapts relative to the source photo's own light, weighted heavily toward neutral scene
 *   surfaces so colored sofas/walls never cast unnatural tints on whites, grays, or skin.
 * - Human skin hues receive extra chromatic damping while keeping full luminance adaptation.
 */
export function createPlacedLightCube(input: PlacedLightInput, title: string): PlacedLightResult {
  const { destination, placeRect, source, sourceMask } = input;

  // Local neighborhood around where the object stands (expanded by 65% around the object rect).
  const padX = Math.max(16, placeRect.w * 0.65);
  const padY = Math.max(16, placeRect.h * 0.65);
  const localRect: RectBox = {
    x: Math.max(0, placeRect.x - padX),
    y: Math.max(0, placeRect.y - padY),
    w: Math.min(destination.width, placeRect.x + placeRect.w + padX) - Math.max(0, placeRect.x - padX),
    h: Math.min(destination.height, placeRect.y + placeRect.h + padY) - Math.max(0, placeRect.y - padY),
  };
  const wholeDest: RectBox = { x: 0, y: 0, w: destination.width, h: destination.height };
  const wholeSource: RectBox = { x: 0, y: 0, w: source.width, h: source.height };

  const localEst = estimateRegionLight(destination, localRect);
  const globalEst = estimateRegionLight(destination, wholeDest);
  // Estimate source photo light from the source scene around the object (excluding the object itself when possible).
  const sourceEnvEst = estimateRegionLight(source, wholeSource, sourceMask);
  // Also measure the object's own brightness inside its mask (if present) so a studio-lit bright object
  // dropped into a dark room darkens reliably even if the source backdrop was dark or neutral.
  const objectMaskInverted = sourceMask
    ? Uint8Array.from(sourceMask, (v) => (v >= 128 ? 0 : 255))
    : null;
  const objectEst = objectMaskInverted ? estimateRegionLight(source, wholeSource, objectMaskInverted) : sourceEnvEst;

  // Blend local standing-place brightness (70%) with whole-scene light (30%).
  const destLevel = 0.7 * localEst.level + 0.3 * globalEst.level;
  const srcLevel = Math.max(0.06, 0.55 * sourceEnvEst.level + 0.45 * objectEst.level);

  // Relative brightness ratio, conservatively damped (exponent 0.58) so dark rooms clearly darken
  // while avoiding crushing details or blowing out highlights in bright scenes.
  const rawExposure = destLevel / srcLevel;
  const exposureGain = rawExposure < 1
    ? clamp(rawExposure ** 0.62, 0.38, 1.0)
    : clamp(rawExposure ** 0.42, 1.0, 1.38);

  // Chromatic illuminant: favor whichever of local vs global has higher neutral-surface confidence,
  // then compare against the source environment so warm-to-warm doesn't double-warm.
  const localWeight = 0.55 * localEst.neutralTrust;
  const globalWeight = 0.45 * globalEst.neutralTrust;
  const totalTrust = localWeight + globalWeight;
  const destWarmth = totalTrust > 1e-4
    ? Math.exp((localWeight * Math.log(localEst.warmth) + globalWeight * Math.log(globalEst.warmth)) / totalTrust)
    : 1;
  const destTint = totalTrust > 1e-4
    ? Math.exp((localWeight * Math.log(localEst.tint) + globalWeight * Math.log(globalEst.tint)) / totalTrust)
    : 1;
  const destTrust = clamp(Math.max(localEst.neutralTrust, globalEst.neutralTrust * 0.85), 0, 1);

  // Relative warmth/tint shift (destination / source), damped to ~55% so whites and grays stay believable.
  const srcWarmth = Math.exp(sourceEnvEst.neutralTrust * Math.log(sourceEnvEst.warmth));
  const srcTint = Math.exp(sourceEnvEst.neutralTrust * Math.log(sourceEnvEst.tint));
  const relWarmth = clamp(destWarmth / Math.max(0.4, srcWarmth), 0.6, 1.75);
  const relTint = clamp(destTint / Math.max(0.85, srcTint), 0.9, 1.1);

  const warmthPower = 0.52 * destTrust;
  const tintPower = 0.3 * destTrust;
  const appliedWarmth = relWarmth ** warmthPower;
  const appliedTint = relTint ** tintPower;

  // Luminance-preserving chromatic multipliers (r*0.2126 + g*0.7152 + b*0.0722 ≈ 1).
  const rawR = Math.sqrt(appliedWarmth);
  const rawG = appliedTint;
  const rawB = 1 / Math.sqrt(appliedWarmth);
  const chromNorm = Math.max(1e-4, lumaOf(rawR, rawG, rawB));
  const chromR = rawR / chromNorm;
  const chromG = rawG / chromNorm;
  const chromB = rawB / chromNorm;

  // Subtle shadow-floor lift for hazy / film / dim interiors (only lifts if destination black floor is higher than object's).
  const floorLift = (c: 0 | 1 | 2): number => {
    const targetFloor = 0.65 * localEst.blackFloor[c]! + 0.35 * globalEst.blackFloor[c]!;
    const currentFloor = objectEst.blackFloor[c]! * exposureGain;
    const diff = targetFloor - currentFloor;
    return diff > 0.004 ? clamp(diff * 0.5, 0, 0.045) : 0;
  };
  const shadowFloor: [number, number, number] = [floorLift(0), floorLift(1), floorLift(2)];

  // Build 9x9x9 3D LUT in linear light (red changes fastest, matching LutAsset / CubeLut3D convention).
  const data = new Float32Array(LUT_SIZE * LUT_SIZE * LUT_SIZE * 3);
  let cursor = 0;
  for (let bi = 0; bi < LUT_SIZE; bi += 1) {
    const b = bi / (LUT_SIZE - 1);
    const bSrgb = linearToSrgbChannel(b);
    for (let gi = 0; gi < LUT_SIZE; gi += 1) {
      const g = gi / (LUT_SIZE - 1);
      const gSrgb = linearToSrgbChannel(g);
      for (let ri = 0; ri < LUT_SIZE; ri += 1) {
        const r = ri / (LUT_SIZE - 1);
        const rSrgb = linearToSrgbChannel(r);

        // Protect skin hues from over-tinting while keeping brightness adaptation intact.
        const skin = skinProtectionWeight(rSrgb, gSrgb, bSrgb);
        // Protect very bright whites from turning overly colored and preserve neutral feel.
        const yIn = lumaOf(r, g, b);
        const highlightProtect = clamp((yIn - 0.72) / 0.28, 0, 1) * 0.32;
        const chromDamp = 1 - Math.max(skin * 0.55, highlightProtect);

        const cR = 1 + (chromR - 1) * chromDamp;
        const cG = 1 + (chromG - 1) * chromDamp;
        const cB = 1 + (chromB - 1) * chromDamp;

        // Smooth highlight shoulder when lifting brightness so highlights never hard-clip to flat white.
        let effGain = exposureGain;
        if (exposureGain > 1 && yIn > 0.45) {
          const t = clamp((yIn - 0.45) / 0.55, 0, 1);
          const smooth = t * t * (3 - 2 * t);
          effGain = exposureGain + (1 - exposureGain) * smooth * 0.65;
        }

        // Apply exposure + chromatic match + gentle shadow-floor lift (fading out smoothly into highlights).
        const shadowWeight = (1 - clamp(yIn, 0, 1)) ** 1.8;
        const outR = clamp(r * effGain * cR + shadowFloor[0] * shadowWeight, 0, 1);
        const outG = clamp(g * effGain * cG + shadowFloor[1] * shadowWeight, 0, 1);
        const outB = clamp(b * effGain * cB + shadowFloor[2] * shadowWeight, 0, 1);

        data[cursor++] = outR;
        data[cursor++] = outG;
        data[cursor++] = outB;
      }
    }
  }

  return {
    cube: {
      title,
      size: LUT_SIZE,
      domainMin: [0, 0, 0],
      domainMax: [1, 1, 1],
      data,
    },
    defaultStrength: 0.85,
    gains: [exposureGain * chromR, exposureGain * chromG, exposureGain * chromB],
    shadowFloor,
  };
}
