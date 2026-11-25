import { proposeDetachedCornerMarks } from '@/lib/marketplace/brandMarks';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { proposeStraighten, type StraightenAxis } from '@/tools/autoStraighten';
import { deriveClassicalSubject, STUDIO_GLASS_SUBJECT_ROUTE } from './methodLocalSubject';
import { GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, type GeneralImageOperationPlanReply, type GeneralImageOperationScene, type OperationCorner } from './operationRegistry';
import { repairGeneralImageCorner, type GeneralImageCornerRepair } from './operationRaster';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from './pixels';
import { sameFrameSize } from './framing';
import { framingProductMatte } from './localFrameSubject';
import type { LocalPhotoFrameFacts } from './localFrameRunner';
import type { GeneralImagePixels } from './types';
import { generalImageGlassEffectRequested } from './glassContentsIntent';
import { requestContract } from './requestContract';

const PLURAL_PANES = /\b(?:both|all|several|multiple|two|three|four|five|six|[2-9]|\d{2,})(?:\s+[\w-]+){0,4}\s+(?:windows|panes|inserts|openings)\b/iu;
const TARGET_ONE = /\b(?:one|single|1|a|the|this|that)(?:\s+[\w-]+){0,4}\s+(?:window|pane|insert|opening|compartment|aperture|cubby)\b/iu;
const BANK_CONTENTS = /\b(?:things|contents|objects|items)\s+(?:inside|in|behind)\s+(?:the |these |those )?(?:lockers|cabinets|cubbies)\b/iu;
const NARROW_SCOPE = /\b(?:only|just|first|second|third|last|topmost|bottommost|leftmost|rightmost|single)\b|['’]s?\s+\w+(?:-\w+)*\s+(?:pane|window|opening|aperture|compartment|cubby)\b/iu;

export function requestsMultiPaneGlass(goal: string): boolean {
  const { families } = requestContract(goal);
  if (families.some(family => family !== 'glass')) return false;
  const edits = goal.split(/[.!?;\n]/u).map(clause => clause.trim()).filter(clause =>
    !/^(?:keep|leave|preserve|protect|avoid|do not|don['’]t|never)\b/iu.test(clause));
  const target = edits.join(' ');
  if (TARGET_ONE.test(target)) return false;
  const glass = families.includes('glass');
  return (glass || generalImageGlassEffectRequested(target)) && PLURAL_PANES.test(target)
    || glass && BANK_CONTENTS.test(target) && !NARROW_SCOPE.test(target);
}

/** A scene can contain many panes while the request selects just one of them. */
export function judgeGeneralImageGlassLimit(
  goal: string, scene: Pick<GeneralImageOperationScene, 'glassPaneCount'>,
): Extract<GeneralImageOperationPlanReply, { kind: 'operation-cannot' }> | null {
  return (scene.glassPaneCount ?? 0) > 1 && requestsMultiPaneGlass(goal) ? { kind: 'operation-cannot' } : null;
}

const MARK_EDGE_PADDING = 3;
const MARK_HALO_MAX_EXTRA = 8;
const MARK_HALO_CLEAN_TOLERANCE = 3;
const MARK_BACKDROP_EDGE_TOLERANCE = 18;
const STRAIGHTEN_SAMPLE_EDGE = 512;

function expandCornerMarkHaloBox(
  image: RgbaImage,
  initial: { x: number; y: number; width: number; height: number },
  background: readonly [number, number, number],
): { x: number; y: number; width: number; height: number } {
  let x0 = initial.x, y0 = initial.y, x1 = initial.x + initial.width, y1 = initial.y + initial.height;
  const maxExtra = Math.min(12, Math.max(MARK_HALO_MAX_EXTRA, Math.round(Math.min(image.width, image.height) * 0.015)));
  const maxDiffAt = (x: number, y: number): number => {
    const i = (y * image.width + x) * 4;
    if (image.data[i + 3] !== 255) return 255;
    return Math.max(
      Math.abs(image.data[i]! - background[0]),
      Math.abs(image.data[i + 1]! - background[1]),
      Math.abs(image.data[i + 2]! - background[2]),
    );
  };
  const rowStats = (y: number, left: number, right: number) => {
    let worst = 0;
    for (let x = left; x < right; x++) worst = Math.max(worst, maxDiffAt(x, y));
    return worst;
  };
  const colStats = (x: number, top: number, bottom: number) => {
    let worst = 0;
    for (let y = top; y < bottom; y++) worst = Math.max(worst, maxDiffAt(x, y));
    return worst;
  };
  // Swallow contiguous JPEG ringing and faint tagline halos outside the high-contrast ink box
  // while stopping with at least a 1 px clean backdrop buffer before any product pixel.
  const canStep = (currentWorst: number, nextWorst: number) =>
    currentWorst > MARK_HALO_CLEAN_TOLERANCE && currentWorst <= MARK_BACKDROP_EDGE_TOLERANCE && nextWorst <= MARK_BACKDROP_EDGE_TOLERANCE;
  for (let step = 0; step < maxExtra && y0 > 1; step++) {
    if (!canStep(rowStats(y0 - 1, x0, x1), rowStats(y0 - 2, x0, x1))) break;
    y0 -= 1;
  }
  for (let step = 0; step < maxExtra && y1 < image.height - 1; step++) {
    if (!canStep(rowStats(y1, x0, x1), rowStats(y1 + 1, x0, x1))) break;
    y1 += 1;
  }
  for (let step = 0; step < maxExtra && x0 > 1; step++) {
    if (!canStep(colStats(x0 - 1, y0, y1), colStats(x0 - 2, y0, y1))) break;
    x0 -= 1;
  }
  for (let step = 0; step < maxExtra && x1 < image.width - 1; step++) {
    if (!canStep(colStats(x1, y0, y1), colStats(x1 + 1, y0, y1))) break;
    x1 += 1;
  }
  // If a faint JPEG-ringed strip remains within a few pixels of an outer frame edge, extend flush to that edge.
  if (y0 > 0 && y0 <= 4 && Array.from({ length: y0 }, (_, y) => rowStats(y, x0, x1)).every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE)
    && Array.from({ length: y0 }, (_, y) => rowStats(y, x0, x1)).some(w => w > MARK_HALO_CLEAN_TOLERANCE)) y0 = 0;
  if (y1 < image.height && image.height - y1 <= 4
    && Array.from({ length: image.height - y1 }, (_, dy) => rowStats(y1 + dy, x0, x1)).every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE)
    && Array.from({ length: image.height - y1 }, (_, dy) => rowStats(y1 + dy, x0, x1)).some(w => w > MARK_HALO_CLEAN_TOLERANCE)) y1 = image.height;
  if (x0 > 0 && x0 <= 4 && Array.from({ length: x0 }, (_, x) => colStats(x, y0, y1)).every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE)
    && Array.from({ length: x0 }, (_, x) => colStats(x, y0, y1)).some(w => w > MARK_HALO_CLEAN_TOLERANCE)) x0 = 0;
  if (x1 < image.width && image.width - x1 <= 4
    && Array.from({ length: image.width - x1 }, (_, dx) => colStats(x1 + dx, y0, y1)).every(w => w <= MARK_BACKDROP_EDGE_TOLERANCE)
    && Array.from({ length: image.width - x1 }, (_, dx) => colStats(x1 + dx, y0, y1)).some(w => w > MARK_HALO_CLEAN_TOLERANCE)) x1 = image.width;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function measureGeneralImageTiltDetails(
  source: RgbaImage,
  axis?: StraightenAxis,
): Readonly<{ degrees: number; axis: StraightenAxis }> | null {
  const ratio = Math.min(1, STRAIGHTEN_SAMPLE_EDGE / Math.max(source.width, source.height));
  const width = Math.max(1, Math.round(source.width * ratio)), height = Math.max(1, Math.round(source.height * ratio));
  const data = ratio === 1 ? source.data : new Uint8Array(width * height * 4);
  if (ratio < 1) {
    for (let y = 0; y < height; y++) {
      const row = Math.min(source.height - 1, Math.floor((y + 0.5) * source.height / height)) * source.width;
      for (let x = 0; x < width; x++) {
        const i = (row + Math.min(source.width - 1, Math.floor((x + 0.5) * source.width / width))) * 4;
        data.set(source.data.subarray(i, i + 4), (y * width + x) * 4);
      }
    }
  }
  const proposal = proposeStraighten({ width, height, data }, axis);
  if (!proposal) return null;
  const degrees = Math.max(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, Math.min(GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES,
    proposal.angle * 180 / Math.PI));
  return { degrees, axis: proposal.axis };
}

export function measureGeneralImageTilt(source: RgbaImage, axis?: StraightenAxis): number | null {
  return measureGeneralImageTiltDetails(source, axis)?.degrees ?? null;
}

export interface GeneralImageOperationFacts {
  readonly scene: GeneralImageOperationScene;
  readonly source: RgbaImage;
  readonly frame: LocalPhotoFrameFacts | null;
  readonly corners: ReadonlyMap<OperationCorner, GeneralImageCornerRepair>;
  readonly replacement: GeneralImagePixels | null;
  readonly tiltAxis?: StraightenAxis | null;
}

function transparentLogo(pixels: GeneralImagePixels | undefined): GeneralImagePixels | null {
  if (!pixels) return null;
  const rgba = decodeGeneralImagePixels(pixels);
  if (!rgba) return null;
  const alpha = Uint8Array.from({ length: pixels.width * pixels.height }, (_, index) => rgba[index * 4 + 3]!);
  if (!alpha.some(value => value === 0)) return null;
  const box = alphaBoundingBox(alpha, pixels);
  if (!box) return null;
  const data = new Uint8Array(box.width * box.height * 4);
  for (let y = 0; y < box.height; y++) {
    const offset = ((box.y + y) * pixels.width + box.x) * 4;
    data.set(rgba.subarray(offset, offset + box.width * 4), y * box.width * 4);
  }
  return encodeGeneralImagePixels(box.width, box.height, data);
}

export function measureGeneralImageOperationScene(
  pixels: GeneralImagePixels, native: Size, logo?: GeneralImagePixels, upscaleAvailable = false,
): GeneralImageOperationFacts | null {
  const data = decodeGeneralImagePixels(pixels);
  if (!data) return null;
  const working = { width: pixels.width, height: pixels.height };
  const source = { ...working, data };
  const corners = new Map<OperationCorner, GeneralImageCornerRepair>();
  let cleaned = source;
  for (const { corner, box, backgroundRgb } of proposeDetachedCornerMarks({ ...working, rgba: data })) {
    const x = Math.max(0, box.x - MARK_EDGE_PADDING), y = Math.max(0, box.y - MARK_EDGE_PADDING);
    const width = Math.min(working.width, box.x + box.width + MARK_EDGE_PADDING) - x;
    const height = Math.min(working.height, box.y + box.height + MARK_EDGE_PADDING) - y;
    const expanded = expandCornerMarkHaloBox(cleaned, { x, y, width, height }, backgroundRgb);
    const repair = { grid: working, box: expanded, background: backgroundRgb, replacement: null };
    const repaired = repairGeneralImageCorner(cleaned, repair);
    if (!repaired) continue;
    corners.set(corner, repair);
    cleaned = repaired;
  }
  const analysis = deriveClassicalSubject({ ...working, rgba: cleaned.data });
  const matte = analysis.evidence.alpha;
  const sourceAlphaCutout = analysis.evidence.route === 'source-alpha';
  const refractiveTrimap = analysis.evidence.route === STUDIO_GLASS_SUBJECT_ROUTE;
  const tight = matte && analysis.workingAlpha && wholeProductBounds(
    framingProductMatte(analysis.workingAlpha, analysis.working, !sourceAlphaCutout && !refractiveTrimap), analysis.working);
  const subject = tight ? {
    x: Math.floor(tight.x * working.width / analysis.working.width), y: Math.floor(tight.y * working.height / analysis.working.height),
    width: Math.ceil((tight.x + tight.width) * working.width / analysis.working.width) - Math.floor(tight.x * working.width / analysis.working.width),
    height: Math.ceil((tight.y + tight.height) * working.height / analysis.working.height) - Math.floor(tight.y * working.height / analysis.working.height),
  } : null;
  const backdrop = sourceAlphaCutout ? 'transparent'
    : analysis.evidence.route === 'plain-background' || refractiveTrimap ? 'plain' : 'uncertain';
  const frame = subject && matte && backdrop !== 'uncertain'
    ? { matte, working: analysis.working, workingAlpha: analysis.workingAlpha, sourceAlphaCutout, refractiveTrimap } : null;
  const replacement = transparentLogo(logo);
  const tiltDetails = measureGeneralImageTiltDetails(cleaned);
  const tilt = tiltDetails === null ? null : Math.abs(tiltDetails.degrees) < 0.25 ? 0 : tiltDetails.degrees;
  return { source, frame, corners, replacement, tiltAxis: tiltDetails?.axis ?? null, scene: { native: { width: native.width, height: native.height }, working,
    backdrop, subject, tilt,
    corners: [...corners.keys()], logoReference: replacement !== null, upscale: upscaleAvailable && sameFrameSize(native, working) } };
}
