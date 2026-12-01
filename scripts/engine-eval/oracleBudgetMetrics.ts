import type { PixelRect, Raster } from '@/lib/automation/generalImage/layerProgramTypes';

export interface TruthScore {
  readonly ink: number;
  readonly shadow: number | null;
  readonly loss: number;
  readonly ghost: number;
  readonly outsideChanged: number;
  readonly outsidePixels: number;
  readonly alphaChanged: number;
}

export const VISIBLE_RGB_MAE = 5;

export function scoreTruth(clean: Raster, marked: Raster, result: Raster, ink: Raster, shadow: Raster, roi: PixelRect): TruthScore {
  const { width, height } = clean;
  if ([marked, result, ink, shadow].some(r => r.width !== width || r.height !== height)) {
    throw new Error('Truth and draft must use the same native grid.');
  }
  let insideInk = 0, insideShadow = 0, inkError = 0, shadowError = 0;
  let outsideChanged = 0, outsidePixels = 0, alphaChanged = 0;
  for (let i = 0; i < clean.data.length; i += 4) {
    const rgbError = Math.abs(result.data[i]! - clean.data[i]!)
      + Math.abs(result.data[i + 1]! - clean.data[i + 1]!) + Math.abs(result.data[i + 2]! - clean.data[i + 2]!);
    if (ink.data[i]) {
      insideInk++;
      inkError += rgbError;
    } else if (shadow.data[i]) {
      insideShadow++;
      shadowError += rgbError;
    }
    if (clean.data[i] === marked.data[i] && clean.data[i + 1] === marked.data[i + 1]
        && clean.data[i + 2] === marked.data[i + 2]) {
      outsidePixels++;
      outsideChanged += Number(rgbError > 0);
    }
    alphaChanged += Number(result.data[i + 3] !== marked.data[i + 3]);
  }
  if (!insideInk || !outsidePixels) throw new Error('Expected a planted mark and a clean exterior.');
  const inkMae = inkError / (3 * insideInk);
  const shadowMae = insideShadow ? shadowError / (3 * insideShadow) : null;
  const loss = shadowMae === null ? inkMae : (inkMae + shadowMae) / 2;

  // Project native RGB gradients onto the planted edge direction. Absolute projections keep
  // positive and negative ghosts from cancelling, while equal mark contrast gives 1.
  let projection = 0, weight = 0;
  for (let y = Math.max(1, roi.y); y < Math.min(height - 1, roi.y + roi.height); y++) {
    for (let x = Math.max(1, roi.x); x < Math.min(width - 1, roi.x + roi.width); x++) {
      const i = (y * width + x) * 4;
      let dot = 0, energy = 0;
      for (const step of [4, width * 4]) {
        for (let c = 0; c < 3; c++) {
          const a = i + c - step, b = i + c + step;
          const reference = clean.data[b]! - clean.data[a]!;
          const edge = marked.data[b]! - marked.data[a]! - reference;
          dot += edge * (result.data[b]! - result.data[a]! - reference);
          energy += edge * edge;
        }
      }
      if (energy > 0) {
        const norm = Math.sqrt(energy);
        projection += Math.abs(dot) / norm;
        weight += norm;
      }
    }
  }
  if (!weight) throw new Error('Planted mark has no measurable edge contrast.');
  return { ink: inkMae, shadow: shadowMae, loss, ghost: projection / weight, outsideChanged, outsidePixels, alphaChanged };
}

export function compareTruth(a: TruthScore, b: TruthScore): number {
  return a.loss - b.loss || a.outsideChanged - b.outsideChanged;
}

export function visibleFailure(score: TruthScore): boolean {
  return Math.max(score.ink, score.shadow ?? 0) > VISIBLE_RGB_MAE;
}

export function gapRecovered(main: number, all: number, arm: number): number | null {
  return main > all ? (main - arm) / (main - all) : null;
}
