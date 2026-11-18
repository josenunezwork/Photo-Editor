import { deriveClassicalSubject, estimateStudioSweepField } from '@/lib/automation/generalImage/methodLocalSubject';
import { measurePhoto } from '@/lib/library/photoMeasurements';
import { cutoutBorderStatistics } from '@/lib/marketplace/cutoutDetails';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import type { CatalogueMeasurement } from './catalogueFindings';

export function measureCataloguePhoto(pixels: { width: number; height: number; data: Uint8Array },
  sourceWidth: number, sourceHeight: number): CatalogueMeasurement {
  const { width, height, data } = pixels;
  const subject = deriveClassicalSubject({ width, height, rgba: data });
  const { evidence } = subject;
  const box = evidence.alpha && !subject.busy ? wholeProductBounds(evidence.alpha, pixels) : null;
  const border = cutoutBorderStatistics(pixels);
  const sweep = !border && !subject.busy && !subject.hasAlpha ? estimateStudioSweepField(pixels) : null;
  const photo = measurePhoto(pixels);
  // The look's border measurements are taken outside the product. A clipped subject can cover
  // an edge on a white sweep, so a rejected border by itself is insufficient evidence.
  const background = border ? Math.max(255 - Math.min(...border.mean), border.sigma)
    : sweep ? Math.max(255 - Math.min(...sweep.borderRgb), sweep.fieldRms)
      : subject.hasAlpha || evidence.reason === 'cropped-at-source-frame' || photo.exposure.highlightsClipped >= 0.15 ? null : 255 * (1 - photo.exposure.mean);
  return {
    width: sourceWidth, height: sourceHeight, background, brightness: subject.hasAlpha ? null : photo.exposure.mean,
    framing: box && { fill: Math.max(box.width / width, box.height / height), x: (box.x + box.width / 2) / width, y: (box.y + box.height / 2) / height },
    clipped: evidence.reason === 'cropped-at-source-frame' ? evidence.borderContact : null,
    busy: subject.busy || evidence.reason === 'more-than-one-product',
    subjectReason: evidence.reason,
  };
}
