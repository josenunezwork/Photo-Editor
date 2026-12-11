import { deriveClassicalSubject, estimateStudioSweepField } from '@/lib/automation/generalImage/methodLocalSubject';
import { labelComponents } from '@/lib/pixelOps/connectedComponents';
import { measurePhoto } from '@/lib/library/photoMeasurements';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { measureProductTilt } from '@/lib/marketplace/productTilt';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { CatalogueMeasurement } from './catalogueFindings';

const LOGO_MAX_AREA = 0.04, LOGO_BAND_X = 0.22, LOGO_BAND_Y = 0.18, DOMINANT_MIN_AREA = 0.08;

/**
 * A plain-backdrop photo refused for several pieces is still one product when every other piece is a small mark
 * wholly inside a frame corner. Returns the main product's box, or null when anything else is going on.
 */
function dominantBesideCornerMarks(alpha: Uint8Array, width: number, height: number) {
  const mask = Uint8Array.from(alpha, value => value >= 128 ? 1 : 0);
  const { components } = labelComponents(mask, width, height, 8);
  if (components.length < 2) return null;
  const main = components.reduce((a, b) => b.pixels > a.pixels ? b : a);
  if (main.touchesFrame || main.pixels < width * height * DOMINANT_MIN_AREA) return null;
  const inCorner = ({ box }: { box: { x: number; y: number; width: number; height: number } }) =>
    (box.x + box.width <= width * LOGO_BAND_X || box.x >= width * (1 - LOGO_BAND_X))
    && (box.y + box.height <= height * LOGO_BAND_Y || box.y >= height * (1 - LOGO_BAND_Y));
  for (const piece of components) {
    if (piece === main) continue;
    if (piece.pixels >= width * height * LOGO_MAX_AREA || !inCorner(piece)) return null;
  }
  return main.box;
}

export function measureCataloguePhoto(pixels: { width: number; height: number; data: Uint8Array },
  sourceWidth: number, sourceHeight: number): CatalogueMeasurement {
  const { width, height, data } = pixels;
  const subject = deriveClassicalSubject({ width, height, rgba: data });
  const { evidence } = subject;
  const logoBox = evidence.reason === 'more-than-one-product' && !subject.busy && !subject.hasAlpha
    && evidence.route === 'plain-background' && subject.workingAlpha
    ? dominantBesideCornerMarks(subject.workingAlpha, subject.working.width, subject.working.height) : null;
  const box = logoBox ?? (evidence.alpha && !subject.busy ? wholeProductBounds(evidence.alpha, pixels) : null);
  const border = cutoutBorderStatistics(pixels);
  const sweep = !border && !subject.busy && !subject.hasAlpha ? estimateStudioSweepField(pixels) : null;
  const photo = measurePhoto(pixels);
  // The look's border measurements are taken outside the product. A clipped subject can cover
  // an edge on a white sweep, so a rejected border by itself is insufficient evidence.
  const background = border ? Math.max(255 - Math.min(...border.mean), border.sigma)
    : sweep ? Math.max(255 - Math.min(...sweep.borderRgb), sweep.fieldRms)
      : subject.hasAlpha || evidence.reason === 'cropped-at-source-frame' || photo.exposure.highlightsClipped >= 0.15 ? null : 255 * (1 - photo.exposure.mean);
  const busy = subject.busy || (evidence.reason === 'more-than-one-product' && !logoBox);
  // Tilt is read from the product's own outline, so a busy scene (room lines, several products) is not measured.
  const tiltDegrees = busy ? null : measureProductTilt(pixels)?.degrees ?? null;
  return {
    width: sourceWidth, height: sourceHeight, background, brightness: subject.hasAlpha ? null : photo.exposure.mean,
    framing: box && { fill: Math.max(box.width / width, box.height / height), x: (box.x + box.width / 2) / width, y: (box.y + box.height / 2) / height },
    clipped: evidence.reason === 'cropped-at-source-frame' ? evidence.borderContact : null,
    busy,
    cornerLogo: logoBox !== null,
    subjectReason: evidence.reason,
    tiltDegrees,
  };
}
