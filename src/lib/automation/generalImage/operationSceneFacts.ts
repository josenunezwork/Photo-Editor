import { proposeDetachedCornerMarks } from '@/lib/marketplace/brandMarks';
import { alphaBoundingBox } from '@/lib/marketplace/layout';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { wholeProductBounds } from '@/lib/selection/subjectBackgroundFill';
import { proposeStraighten } from '@/tools/autoStraighten';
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
const STRAIGHTEN_SAMPLE_EDGE = 512;

export function measureGeneralImageTilt(source: RgbaImage): number | null {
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
  const proposal = proposeStraighten({ width, height, data });
  return proposal ? Math.max(-GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, Math.min(GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES,
    proposal.angle * 180 / Math.PI)) : null;
}

export interface GeneralImageOperationFacts {
  readonly scene: GeneralImageOperationScene;
  readonly source: RgbaImage;
  readonly frame: LocalPhotoFrameFacts | null;
  readonly corners: ReadonlyMap<OperationCorner, GeneralImageCornerRepair>;
  readonly replacement: GeneralImagePixels | null;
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
    const repair = { grid: working, box: { x, y, width, height }, background: backgroundRgb, replacement: null };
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
  const tilt = measureGeneralImageTilt(cleaned);
  return { source, frame, corners, replacement, scene: { native: { width: native.width, height: native.height }, working,
    backdrop, subject, tilt: tilt !== null && Math.abs(tilt) >= 0.25 ? tilt : null,
    corners: [...corners.keys()], logoReference: replacement !== null, upscale: upscaleAvailable && sameFrameSize(native, working) } };
}
