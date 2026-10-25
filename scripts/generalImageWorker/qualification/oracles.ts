import { createHash } from 'node:crypto';

import type { GeneralImageQualificationFixture, QualificationRgba } from './fixtures';

export interface GeneralImageQualificationOracle {
  readonly candidateDigest: string;
  readonly expectedDigest: string;
  readonly rgbError: number;
  readonly alphaError: number;
  readonly protectedPixelErrors: number;
  readonly artifactPixelErrors: number;
  readonly dimensionsMatch: boolean;
  readonly passed: boolean;
}

function digest(image: QualificationRgba): string { return createHash('sha256').update(`${image.width}x${image.height}\0`).update(image.rgba).digest('hex'); }
function sameShape(left: QualificationRgba, right: QualificationRgba): boolean { return left.width === right.width && left.height === right.height && left.rgba.length === right.rgba.length; }
function difference(left: QualificationRgba, right: QualificationRgba, pixels: readonly number[]): { rgb: number; alpha: number; pixels: number } {
  let rgb = 0; let alpha = 0; let changed = 0;
  for (const pixel of pixels) {
    const offset = pixel * 4; const currentRgb = Math.abs(left.rgba[offset]! - right.rgba[offset]!) + Math.abs(left.rgba[offset + 1]! - right.rgba[offset + 1]!) + Math.abs(left.rgba[offset + 2]! - right.rgba[offset + 2]!); const currentAlpha = Math.abs(left.rgba[offset + 3]! - right.rgba[offset + 3]!);
    rgb += currentRgb; alpha += currentAlpha; if (currentRgb !== 0 || currentAlpha !== 0) changed += 1;
  }
  return { rgb, alpha, pixels: changed };
}

/** The qualification oracle intentionally does not use controller measurements or provider reports. */
export function evaluateGeneralImageQualificationFixture(fixture: GeneralImageQualificationFixture, candidate: QualificationRgba): GeneralImageQualificationOracle {
  const dimensionsMatch = sameShape(candidate, fixture.expected);
  if (!dimensionsMatch) return Object.freeze({ candidateDigest: digest(candidate), expectedDigest: fixture.expectedDigest, rgbError: Number.POSITIVE_INFINITY, alphaError: Number.POSITIVE_INFINITY, protectedPixelErrors: Number.POSITIVE_INFINITY, artifactPixelErrors: Number.POSITIVE_INFINITY, dimensionsMatch, passed: false });
  const allPixels = Array.from({ length: fixture.expected.width * fixture.expected.height }, (_, value) => value);
  const complete = difference(candidate, fixture.expected, allPixels);
  const protectedDifference = difference(candidate, fixture.source, fixture.protectedPixels);
  const artifactDifference = difference(candidate, fixture.expected, fixture.artifactPixels);
  return Object.freeze({ candidateDigest: digest(candidate), expectedDigest: fixture.expectedDigest, rgbError: complete.rgb, alphaError: complete.alpha, protectedPixelErrors: protectedDifference.pixels, artifactPixelErrors: artifactDifference.pixels, dimensionsMatch, passed: complete.rgb === 0 && complete.alpha === 0 && protectedDifference.pixels === 0 && artifactDifference.pixels === 0 && digest(candidate) === fixture.expectedDigest });
}
