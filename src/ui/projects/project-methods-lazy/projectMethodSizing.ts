import { planLocalMethodLayout } from '@/lib/automation/generalImage/methodLocalFraming';
import type { Size } from '@/lib/marketplace/types';
import { HAND_BUILT_DEFAULTS, HAND_BUILT_MAX_MARGIN, HAND_BUILT_MIN_MARGIN, HAND_BUILT_SIZES, handBuiltSizeIssue } from './projectMethodHandBuilt';
import type { ProjectMethodSubjectFraming } from './projectMethodSampleSubject';

export const PROJECT_METHOD_SIZE_TOLERANCE = 1.4;
const PRODUCT_MIN_ASPECT = 0.65;
const PRODUCT_MAX_ASPECT = 1.3;
const GROUP_ASPECT_TOLERANCE = 1.15;

export interface ProjectMethodSizeGroup {
  readonly displaySize: Size;
  readonly size: Size;
  readonly photoIds: readonly string[];
}

export interface ProjectMethodSizeSplit {
  readonly groups: readonly ProjectMethodSizeGroup[];
  readonly otherIds: readonly string[];
}

export function sameProjectMethodSize(a: Size, b: Size): boolean {
  return a.width === b.width && a.height === b.height;
}

export function withinProjectMethodSizeGroup(a: Size, b: Size): boolean {
  if (a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
  const widthRatio = Math.max(a.width / b.width, b.width / a.width);
  const heightRatio = Math.max(a.height / b.height, b.height / a.height);
  const aspectA = a.width / a.height;
  const aspectB = b.width / b.height;
  return widthRatio <= PROJECT_METHOD_SIZE_TOLERANCE
    && heightRatio <= PROJECT_METHOD_SIZE_TOLERANCE
    && Math.max(aspectA / aspectB, aspectB / aspectA) <= GROUP_ASPECT_TOLERANCE;
}

export function projectMethodSizeSplit<T extends Size & { readonly id: string }>(photos: readonly T[]): ProjectMethodSizeSplit {
  const productCandidates = photos.filter(photo => Number.isSafeInteger(photo.width) && Number.isSafeInteger(photo.height)
    && photo.width > 0 && photo.height > 0
    && photo.width / photo.height >= PRODUCT_MIN_ASPECT && photo.width / photo.height <= PRODUCT_MAX_ASPECT);
  const exactCounts = new Map<string, { size: Size; count: number }>();
  for (const { width, height } of productCandidates) {
    const key = `${width}:${height}`;
    const entry = exactCounts.get(key);
    if (entry) entry.count++;
    else exactCounts.set(key, { size: { width, height }, count: 1 });
  }
  const anchors = [...exactCounts.values()].sort((a, b) => b.count - a.count
    || b.size.width * b.size.height - a.size.width * a.size.height || b.size.width - a.size.width);
  const assigned = new Set<string>();
  const minCount = Math.max(3, Math.ceil(photos.length * 0.05));
  const groups: ProjectMethodSizeGroup[] = [];
  for (const { size: anchor } of anchors) {
    const members = productCandidates.filter(photo => !assigned.has(photo.id) && withinProjectMethodSizeGroup(photo, anchor));
    if (!members.length) continue;
    for (const member of members) assigned.add(member.id);
    if (members.length >= minCount) {
      groups.push({
        displaySize: anchor,
        size: projectMethodPhotoSize(members) ?? anchor,
        photoIds: members.map(member => member.id),
      });
    }
  }
  groups.sort((a, b) => b.displaySize.width * b.displaySize.height - a.displaySize.width * a.displaySize.height
    || b.photoIds.length - a.photoIds.length || b.displaySize.width - a.displaySize.width);
  const grouped = new Set(groups.flatMap(group => group.photoIds));
  return { groups, otherIds: photos.filter(photo => !grouped.has(photo.id)).map(photo => photo.id) };
}

export function matchingProjectMethodSizeGroup(
  targetSize: Size | undefined,
  trialIds: readonly string[],
  groups: readonly ProjectMethodSizeGroup[],
): ProjectMethodSizeGroup | undefined {
  if (trialIds.length) {
    const bySamples = groups.find(group => {
      const members = new Set(group.photoIds);
      const count = trialIds.filter(id => members.has(id)).length;
      return count > 0 && count * 2 >= trialIds.length;
    });
    if (bySamples) return bySamples;
  }
  if (!targetSize) return undefined;
  return groups.find(group => withinProjectMethodSizeGroup(targetSize, group.displaySize)
    || withinProjectMethodSizeGroup(targetSize, group.size));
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
    const key = `${width}:${height}`;
    const entry = sizes.get(key);
    if (entry) entry.count++;
    else sizes.set(key, { size: { width, height }, count: 1 });
  }
  return [...sizes.values()].sort((a, b) => b.count - a.count
    || b.size.width * b.size.height - a.size.width * a.size.height || b.size.width - a.size.width)[0]?.size;
}

export function projectMethodSizeMix(photos: readonly Size[]) {
  const size = representativeProjectMethodSize(photos);
  const modalCount = size ? photos.filter(photo => sameProjectMethodSize(photo, size)).length : 0;
  return size && modalCount < photos.length ? { size, modalCount, otherCount: photos.length - modalCount } : undefined;
}

export function smallestFittingProjectMethodSize(photos: readonly Size[]): Size | undefined {
  const valid = photos.filter(photo => Number.isSafeInteger(photo.width) && Number.isSafeInteger(photo.height) && photo.width > 0 && photo.height > 0);
  const sizes = new Map<string, { size: Size; count: number }>();
  for (const { width, height } of valid) {
    const key = `${width}:${height}`;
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

/**
 * Picks the clear modal photo size when one exists so a few smaller thumbnails do not shrink full-size photos.
 * Falls back to the smallest fitting size when every photo has a different dimension.
 */
export function projectMethodPhotoSize(photos: readonly Size[]): Size | undefined {
  const valid = photos.filter(photo => Number.isSafeInteger(photo.width) && Number.isSafeInteger(photo.height) && photo.width > 0 && photo.height > 0);
  if (!valid.length) return undefined;
  const mode = representativeProjectMethodSize(valid);
  if (!mode) return undefined;
  const modalCount = valid.filter(photo => sameProjectMethodSize(photo, mode)).length;
  if (modalCount > 1 || valid.length === 1) return mode;
  return smallestFittingProjectMethodSize(valid);
}

const MIXED_SHAPE_SQUARES = [HAND_BUILT_SIZES['square-2000'], HAND_BUILT_SIZES['square-1600'], HAND_BUILT_SIZES['square-1200'], HAND_BUILT_SIZES['square-1000']] as const;

/**
 * The square to propose when the photos' own size (`usual`) has the shape of no more than half of `photos`, so a few
 * upright photos do not set the frame of a folder of wide ones. Undefined when that shape holds: `usual` stays.
 * `photos` is every photo the look is for, also those outside a size choice. The square is the largest preset no longer
 * than any photo's shorter side, so it does not ask small photos to be enlarged; below 1000 px it stays at 1000.
 */
export function mixedShapeSquare(photos: readonly Size[], usual: Size | undefined): Size | undefined {
  const valid = photos.filter(photo => photo.width > 0 && photo.height > 0);
  if (!usual || !valid.length) return undefined;
  const aspect = usual.width / usual.height;
  const sameShape = valid.filter(photo => {
    const ratio = photo.width / photo.height / aspect;
    return Math.max(ratio, 1 / ratio) <= GROUP_ASPECT_TOLERANCE;
  }).length;
  if (sameShape * 2 > valid.length) return undefined;
  const shortest = valid.reduce((edge, photo) => Math.min(edge, photo.width, photo.height), Infinity);
  return MIXED_SHAPE_SQUARES.find(square => square.width <= shortest) ?? MIXED_SHAPE_SQUARES.at(-1);
}

/**
 * Keeps initial sample suggestions inside the modal size group when enough distinct photos exist there,
 * so a mixed-size catalogue does not trip sample proof on a small outlier.
 */
export function preferModalSizeProjectMethodOptions<
  T extends { readonly sample: Size & { readonly originalByteDigest: string } },
>(options: readonly T[], allSizes: readonly Size[], minDistinct = 3): readonly T[] {
  const modal = representativeProjectMethodSize(allSizes);
  if (!modal) return options;
  const distinctCount = (items: readonly T[]) => new Set(items.map(item => item.sample.originalByteDigest)).size;
  const exact = options.filter(option => sameProjectMethodSize(option.sample, modal));
  if (distinctCount(exact) >= minDistinct) return exact;
  const grouped = options.filter(option => withinProjectMethodSizeGroup(option.sample, modal));
  if (distinctCount(grouped) >= minDistinct) return grouped;
  return options;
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

export function projectMethodDefaults(photos: readonly Size[], framings: readonly ProjectMethodSubjectFraming[], sampleCount = photos.length,
  start = projectMethodPhotoSize(photos)) {
  let size = start;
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
  const photoSize = smallestFittingProjectMethodSize(photos);
  if (photoSize && !sameProjectMethodSize(photoSize, size) && !handBuiltSizeIssue(photoSize)
    && photoSize.width <= size.width && photoSize.height <= size.height && framings.every(framing => projectMethodFits(framing, photoSize, margin))) return { size: photoSize };
  const wider = fittingMargin(framings, size, margin + 0.0001, 100);
  if (wider !== undefined) return { margin: wider };
  const smaller = fittingSize(size, framings, margin);
  return smaller && !sameProjectMethodSize(smaller, size) ? { size: smaller } : undefined;
}
