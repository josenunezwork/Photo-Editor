import { planLocalMethodLayout } from '@/lib/automation/generalImage/methodLocalFraming';
import type { Size } from '@/lib/marketplace/types';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, handBuiltSizeIssue } from './projectMethodHandBuilt';
import type { ProjectMethodSubjectFraming } from './projectMethodSampleSubject';

export const PROJECT_METHOD_SIZE_TOLERANCE = 1.4;

export function sameProjectMethodSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

export function smallerProjectMethodPhotos<T extends Size>(photos: readonly T[], size: Size): T[] {
  return photos.filter(photo => photo.width > 0 && photo.height > 0 && (photo.width < size.width || photo.height < size.height));
}

export function isMuchSmallerProjectMethodResult(original: Size, target: Size): boolean {
  if (original.width <= 0 || original.height <= 0 || target.width <= 0 || target.height <= 0) return false;
  return original.width > target.width * PROJECT_METHOD_SIZE_TOLERANCE
    || original.height > target.height * PROJECT_METHOD_SIZE_TOLERANCE;
}

export function muchSmallerProjectMethodPhotos<T extends Size>(photos: readonly T[], size: Size): T[] {
  return photos.filter(photo => isMuchSmallerProjectMethodResult(photo, size));
}

export function representativeProjectMethodSize(photos: readonly Size[]): Size | undefined {
  const valid = photos.filter(photo => Number.isSafeInteger(photo.width) && Number.isSafeInteger(photo.height) && photo.width > 0 && photo.height > 0);
  const sizes = new Map<string, { size: Size; count: number }>();
  for (const { width, height } of valid) {
    const key = `${width}x${height}`;
    const entry = sizes.get(key);
    if (entry) entry.count++;
    else sizes.set(key, { size: { width, height }, count: 1 });
  }
  return [...sizes.values()].sort((a, b) => b.count - a.count
    || b.size.width * b.size.height - a.size.width * a.size.height || b.size.width - a.size.width)[0]?.size;
}

export function projectMethodPhotoSize(photos: readonly Size[]): Size | undefined {
  const valid = photos.filter(photo => Number.isSafeInteger(photo.width) && Number.isSafeInteger(photo.height) && photo.width > 0 && photo.height > 0);
  const sizes = new Map<string, { size: Size; count: number }>();
  for (const { width, height } of valid) {
    const key = `${width}x${height}`;
    const entry = sizes.get(key);
    if (entry) entry.count++;
    else sizes.set(key, { size: { width, height }, count: 1 });
  }
  const mode = [...sizes.values()].sort((a, b) => b.count - a.count
    || a.size.width * a.size.height - b.size.width * b.size.height || a.size.width - b.size.width)[0]?.size;
  if (!mode) return undefined;
  const factor = valid.reduce((scale, photo) => Math.min(scale, photo.width / mode.width, photo.height / mode.height), 1);
  return { width: Math.max(1, Math.floor(mode.width * factor)), height: Math.max(1, Math.floor(mode.height * factor)) };
}

export function projectMethodFits(framing: ProjectMethodSubjectFraming, size: Size, margin: number): boolean {
  const layout = planLocalMethodLayout(framing.bounds, framing.sourceSize, size, margin, framing.clipped);
  return layout !== null && layout.scale <= 1 + Number.EPSILON;
}

function fittingMargin(framings: readonly ProjectMethodSubjectFraming[], size: Size, from: number, stepsPerUnit: number): number | undefined {
  for (let step = Math.ceil(from * stepsPerUnit); step <= HAND_BUILT_MAX_MARGIN * stepsPerUnit; step++) {
    const margin = step / stepsPerUnit;
    if (framings.every(framing => projectMethodFits(framing, size, margin))) return margin;
  }
  return undefined;
}

function reducedSize(size: Size, factor: number): Size {
  return { width: Math.max(1, Math.floor(size.width * factor)), height: Math.max(1, Math.floor(size.height * factor)) };
}

function fittingSize(chosen: Size, framings: readonly ProjectMethodSubjectFraming[], margin: number): Size | undefined {
  const factor = framings.reduce((max, framing) => {
    const layout = planLocalMethodLayout(framing.bounds, framing.sourceSize, chosen, margin, framing.clipped);
    return Math.min(max, layout ? 1 / layout.scale : 0);
  }, 1);
  if (factor <= 0) return undefined;
  const size = reducedSize(chosen, factor);
  return !handBuiltSizeIssue(size) && framings.every(framing => projectMethodFits(framing, size, margin)) ? size : undefined;
}

export function projectMethodDefaults(photos: readonly Size[], framings: readonly ProjectMethodSubjectFraming[], sampleCount = photos.length) {
  let size = projectMethodPhotoSize(photos);
  while (size && handBuiltSizeIssue(size)) size = reducedSize(size, 0.5);
  let fittedMargin = size && framings.length ? fittingMargin(framings, size, HAND_BUILT_MIN_MARGIN, 200) : undefined;
  if (size && framings.length && fittedMargin === undefined) {
    const smaller = fittingSize(size, framings, HAND_BUILT_MAX_MARGIN);
    if (smaller) {
      size = smaller;
      fittedMargin = fittingMargin(framings, size, HAND_BUILT_MIN_MARGIN, 200);
    }
  }
  return { size, margin: fittedMargin ?? HAND_BUILT_DEFAULTS.margin, measured: fittedMargin !== undefined && sampleCount > 0 && framings.length === sampleCount };
}

export type ProjectMethodSizingFix = { readonly size: Size; readonly margin?: never }
  | { readonly margin: number; readonly size?: never };

export function projectMethodSizingFix(photos: readonly Size[], framings: readonly ProjectMethodSubjectFraming[], size: Size, margin: number): ProjectMethodSizingFix | undefined {
  if (!framings.length) return undefined;
  const photoSize = projectMethodPhotoSize(photos);
  if (photoSize && !sameProjectMethodSize(photoSize, size) && !handBuiltSizeIssue(photoSize)
    && photoSize.width <= size.width && photoSize.height <= size.height && framings.every(framing => projectMethodFits(framing, photoSize, margin))) return { size: photoSize };
  const wider = fittingMargin(framings, size, margin + 0.0001, 100);
  if (wider !== undefined) return { margin: wider };
  const smaller = fittingSize(size, framings, margin);
  return smaller && !sameProjectMethodSize(smaller, size) ? { size: smaller } : undefined;
}
