import { analyseLightBackground, lightBackgroundSubjectMask, type LightBackgroundMask, type LightBackgroundSample } from './lightBackground';
import { analysePhotoStatistics, type PhotoStatistics } from './photoStatistics';

export interface LookSubjectBounds { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
export interface LookVignettePlacement {
  readonly centerXPermille: number; readonly centerYPermille: number;
  readonly radiusXPermille: number; readonly radiusYPermille: number;
}

/** A soft ellipse starts near the subject's sides, including off-centre products. */
export function subjectVignettePlacement(bounds: LookSubjectBounds): LookVignettePlacement {
  return { centerXPermille: Math.round((bounds.x + bounds.width / 2) * 1000),
    centerYPermille: Math.round((bounds.y + bounds.height / 2) * 1000),
    radiusXPermille: Math.round(Math.max(.25, Math.min(1, bounds.width * 1.5)) * 1000),
    radiusYPermille: Math.round(Math.max(.25, Math.min(1, bounds.height * 1.5)) * 1000) };
}

/** Reuses a detected cutout; studio products also have a deterministic border-connected mask. */
export function analyseLookPhoto(sample: LightBackgroundSample, statistics: PhotoStatistics | null, cached?: LightBackgroundMask | null): PhotoStatistics | null {
  if (!statistics || sample.data.length !== sample.width * sample.height * 4) return statistics;
  const reference = analyseLightBackground(sample);
  const mask = reference ? lightBackgroundSubjectMask(sample, reference, cached) : cached;
  if (!mask || mask.alpha.length !== mask.width * mask.height) return statistics;
  let left = mask.width, top = mask.height, right = -1, bottom = -1;
  const coverage = new Uint8Array(sample.width * sample.height);
  for (let y = 0; y < mask.height; y++) for (let x = 0; x < mask.width; x++) {
    if (mask.alpha[y * mask.width + x]! < 128) continue;
    left = Math.min(left, x); right = Math.max(right, x); top = Math.min(top, y); bottom = Math.max(bottom, y);
  }
  if (right < left || bottom < top) return statistics;
  for (let y = 0; y < sample.height; y++) for (let x = 0; x < sample.width; x++) {
    coverage[y * sample.width + x] = mask.alpha[Math.min(mask.height - 1, Math.floor((y + .5) * mask.height / sample.height)) * mask.width
      + Math.min(mask.width - 1, Math.floor((x + .5) * mask.width / sample.width))]! >= 128 ? 255 : 0;
  }
  const subject = analysePhotoStatistics(sample.data, coverage);
  return { ...statistics, subjectBounds: { x: left / mask.width, y: top / mask.height,
    width: (right - left + 1) / mask.width, height: (bottom - top + 1) / mask.height },
    subjectDarkFraction: subject?.darkFraction ?? statistics.subjectDarkFraction,
    subjectLowLuminance: subject?.lowLuminance ?? statistics.subjectLowLuminance,
    subjectMedianLuminance: subject?.medianLuminance ?? statistics.subjectMedianLuminance };
}

/** Inverse GIMP brightness/contrast keeps the full curve above black and below white. */
export function noirCurveEndpoints(brightnessPermille: number, contrastPermille: number): { blackPermille: number; whitePermille: number } {
  const slope = Math.tan((contrastPermille / 1000 + 1) * Math.PI / 4);
  const b = brightnessPermille / 2000;
  const inverse = (output: number) => {
    const beforeBrightness = (output - .5) / slope + .5;
    return b < 0 ? beforeBrightness / (1 + b) : (beforeBrightness - b) / (1 - b);
  };
  return { blackPermille: Math.max(0, Math.ceil(inverse(.012) * 1000)),
    whitePermille: Math.min(0, Math.floor((inverse(.988) - 1) * 1000)) };
}
