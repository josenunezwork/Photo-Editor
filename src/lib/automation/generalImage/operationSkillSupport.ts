import type { RgbaImage, Size } from '@/lib/marketplace/types';
import type { AreaEditRect } from './areaEdit';
import { sameFrameSize } from './framing';
import { GENERAL_IMAGE_REMOVAL_GRID, generalImageRemovalContains, type GeneralImageRemovalLocation, type GeneralImageRemovalPatch } from './operationRemoval';
import type { GeneralImageLocalSkillOperation } from './operationRegistry';

export const GENERAL_IMAGE_LOCAL_SKILL_HEADER = 'X-General-Image-Local-Skills';
export const GENERAL_IMAGE_LOCAL_SKILL_VERSION = 'general-image-local-skills-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_EVALUATION = 'general-image-local-skills-evaluation-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID = '# gimpshop:local-skill-v1';
export const GENERAL_IMAGE_LOCAL_SKILL_MAX_CROP_PIXELS = 1_048_576;
// Matches _rct_WHITE_OUTER_GROW in scripts/generalImageWorker/recolorToTarget.py so recolor edge growth stays bounded inside the admitted box.
export const GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX = 12;

export const GENERAL_IMAGE_RECOLOR_REPAIR_MODES = Object.freeze([
  'edge-reach',
  'seam-highlights',
  'hardware-rim',
  'tone-lift',
  'tone-deepen',
] as const);

export type GeneralImageRecolorRepairMode = typeof GENERAL_IMAGE_RECOLOR_REPAIR_MODES[number];

export function isGeneralImageRecolorRepairMode(value: unknown): value is GeneralImageRecolorRepairMode {
  return typeof value === 'string' && (GENERAL_IMAGE_RECOLOR_REPAIR_MODES as readonly string[]).includes(value);
}

export function generalImageRecolorRepairProgram(mode: GeneralImageRecolorRepairMode): string {
  return `${GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID}:repair:${mode}`;
}

export function parseGeneralImageLocalSkillProgram(program: string):
  | Readonly<{ kind: 'variant'; index: number }>
  | Readonly<{ kind: 'repair'; mode: GeneralImageRecolorRepairMode }>
  | null {
  if (!program.startsWith(GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID)) return null;
  const suffix = program.slice(GENERAL_IMAGE_LOCAL_SKILL_PROGRAM_ID.length);
  if (/^:[0-2]$/u.test(suffix)) return { kind: 'variant', index: Number(suffix[1]) };
  if (suffix.startsWith(':repair:')) {
    const mode = suffix.slice(':repair:'.length);
    return isGeneralImageRecolorRepairMode(mode) ? { kind: 'repair', mode } : null;
  }
  return null;
}

const NON_RECOLOR_REPAIR_BLOCK = /\b(?:warped|distorted|replaced\s+(?:its|the)\s+(?:doors?|handles?|texture|product)|material\s+synthesis|outside\s+(?:the\s+)?(?:mask|product|locker|target)\s+(?:changed|altered|tinted)|background\s+(?:changed|tinted|altered)|badge\s+(?:changed|altered|damaged)|logo\s+(?:changed|altered|damaged))\b/iu;
const HARDWARE_NOUN = /\b(?:handles?|pulls?|locks?|number[- ]?plates?|plates?|hardware|bezels?|hinges?|fittings?)\b/iu;
const HARDWARE_DEFECT = /\b(?:fringes?|rims?|jagged|ragged|notch(?:es)?|nicks?|mottled|uneven|pale\s+(?:edge|border|fringe|pixel)|blue\s+(?:cast|fringe|tint)|tinted|halos?|stepped|borders?)\b/iu;
const SEAM_NOUN = /\b(?:lips?|seams?|bevels?|folds?|creases?|base\s+panel|lower\s+door)\b/iu;
const SEAM_BRIGHT = /\b(?:bright|pale|near[- ]?white|white|stark|slivers?|outlines?|lines?|streaks?|highlights?)\b/iu;
const EDGE_REMNANT = /\b(?:strips?|fringes?|remnants?|traces?|slivers?|patches?|flecks?|uprights?|rails?|legs?|feet|foot|top\s+(?:edge|rim|frame)|outer\s+(?:edge|right|left)|old[- ]?colou?r|unrecolou?red|source\s+(?:gray|grey|tan|colou?r)|tan\s+(?:strip|trace|fringe|rim|patch|remnant|fleck|outline)|gr[ae]y\s+(?:strip|trace|fringe|rim|patch|sliver|remnant))\b/iu;
const TONE_TOO_DARK = /\b(?:too\s+dark|darker\s+than|overly\s+dark|not\s+light\s+enough|no\s+visible\s+(?:overall\s+)?lightening)\b/iu;
const TONE_TOO_LIGHT = /\b(?:too\s+light|lighter\s+than|too\s+pale|washed\s+out|not\s+dark\s+enough)\b/iu;

/** Maps critic review findings on a recolor-surface draft to one bounded deterministic repair mode, or null for legacy fallback. */
export function classifyGeneralImageRecolorRepairMode(
  summary: string,
  issues: readonly string[],
): GeneralImageRecolorRepairMode | null {
  const text = [summary, ...issues].filter(Boolean).join(' ').trim();
  if (!text || NON_RECOLOR_REPAIR_BLOCK.test(text)) return null;
  if (SEAM_NOUN.test(text) && SEAM_BRIGHT.test(text)) return 'seam-highlights';
  if (EDGE_REMNANT.test(text)) return 'edge-reach';
  if (HARDWARE_NOUN.test(text) && HARDWARE_DEFECT.test(text)) return 'hardware-rim';
  if (TONE_TOO_DARK.test(text)) return 'tone-lift';
  if (TONE_TOO_LIGHT.test(text)) return 'tone-deepen';
  return null;
}

export function generalImageSkillScopeInCrop(
  location: GeneralImageRemovalLocation,
  native: Size,
  crop: AreaEditRect,
): readonly [number, number, number, number] {
  const scope = generalImageSkillBox(location, native);
  const x0 = Math.max(0, Math.min(crop.width, scope.x - crop.x));
  const y0 = Math.max(0, Math.min(crop.height, scope.y - crop.y));
  const x1 = Math.max(x0, Math.min(crop.width, scope.x + scope.width - crop.x));
  const y1 = Math.max(y0, Math.min(crop.height, scope.y + scope.height - crop.y));
  return [x0, y0, x1, y1] as const;
}

/**
 * Bounded support for recolor-surface: Chebyshev dilation of the SAM subject mask by marginPx,
 * strictly intersected with the planner's admitted edit box so outside-support bytes stay exact.
 */
export function generalImageRecolorSupportMask(
  subject: Uint8Array,
  crop: AreaEditRect,
  native: Size,
  location: GeneralImageRemovalLocation,
  marginPx = GENERAL_IMAGE_RECOLOR_EDGE_MARGIN_PX,
): Uint8Array {
  const { width, height } = crop;
  if (subject.length !== width * height || marginPx <= 0) return subject;
  const [sx0, sy0, sx1, sy1] = generalImageSkillScopeInCrop(location, native, crop);
  const horiz = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    const row = y * width;
    let count = 0;
    const initEnd = Math.min(width - 1, marginPx);
    for (let x = 0; x <= initEnd; x++) if (subject[row + x]! > 0) count++;
    for (let x = 0; x < width; x++) {
      if (count > 0) horiz[row + x] = 255;
      const outX = x - marginPx;
      if (outX >= 0 && subject[row + outX]! > 0) count--;
      const inX = x + marginPx + 1;
      if (inX < width && subject[row + inX]! > 0) count++;
    }
  }
  const out = new Uint8Array(width * height);
  for (let x = sx0; x < sx1; x++) {
    let count = 0;
    const initStart = Math.max(0, sy0 - marginPx);
    const initEnd = Math.min(height - 1, sy0 + marginPx);
    for (let y = initStart; y <= initEnd; y++) if (horiz[y * width + x]! > 0) count++;
    for (let y = sy0; y < sy1; y++) {
      if (count > 0) out[y * width + x] = 255;
      const outY = y - marginPx;
      if (outY >= 0 && horiz[outY * width + x]! > 0) count--;
      const inY = y + marginPx + 1;
      if (inY < height && horiz[inY * width + x]! > 0) count++;
    }
  }
  return out;
}

export type WorkerLocalSkillOperation = Extract<GeneralImageLocalSkillOperation, { kind: 'recolor-surface' | 'ground-composite' }>;
export type GeneralImageNativeSkillPatch = Omit<GeneralImageRemovalPatch, 'receipt'>;

export function generalImageSkillBox(location: GeneralImageRemovalLocation, size: Size): AreaEditRect {
  const x = Math.floor(location.left * size.width / GENERAL_IMAGE_REMOVAL_GRID);
  const y = Math.floor(location.top * size.height / GENERAL_IMAGE_REMOVAL_GRID);
  return { x, y, width: Math.ceil(location.right * size.width / GENERAL_IMAGE_REMOVAL_GRID) - x,
    height: Math.ceil(location.bottom * size.height / GENERAL_IMAGE_REMOVAL_GRID) - y };
}

export function generalImageSkillLocations(operation: GeneralImageLocalSkillOperation): readonly GeneralImageRemovalLocation[] {
  if (operation.kind !== 'ground-composite') return [operation.parameters];
  return [operation.parameters, { left: operation.parameters.floorLeft, top: operation.parameters.floorTop,
    right: operation.parameters.floorRight, bottom: operation.parameters.floorBottom }];
}

export function generalImageSkillCrop(operation: WorkerLocalSkillOperation, size: Size): AreaEditRect | null {
  const boxes = generalImageSkillLocations(operation).map(box => generalImageSkillBox(box, size));
  if (boxes.some(box => box.width < 3 || box.height < 3)) return null;
  const padding = 24;
  const x = Math.max(0, Math.min(...boxes.map(box => box.x)) - padding);
  const y = Math.max(0, Math.min(...boxes.map(box => box.y)) - padding);
  const right = Math.min(size.width, Math.max(...boxes.map(box => box.x + box.width)) + padding);
  const bottom = Math.min(size.height, Math.max(...boxes.map(box => box.y + box.height)) + padding);
  const crop = { x, y, width: right - x, height: bottom - y };
  return crop.width * crop.height <= GENERAL_IMAGE_LOCAL_SKILL_MAX_CROP_PIXELS ? crop : null;
}

/** Transfer source-bound segmentation into the native crop without expanding the admitted edit box. */
export function projectGeneralImageSkillMask(mask: Uint8Array, working: Size, native: Size, crop: AreaEditRect,
  location: GeneralImageRemovalLocation): Uint8Array | null {
  if (mask.length !== working.width * working.height) return null;
  const scope = generalImageSkillBox(location, native);
  const alpha = new Uint8Array(crop.width * crop.height);
  let count = 0;
  for (let y = 0; y < crop.height; y++) {
    const ny = y + crop.y;
    const sy = Math.min(working.height - 1, Math.floor((ny + 0.5) * working.height / native.height));
    for (let x = 0; x < crop.width; x++) {
      const nx = x + crop.x;
      if (!generalImageRemovalContains(scope, nx, ny)) continue;
      const sx = Math.min(working.width - 1, Math.floor((nx + 0.5) * working.width / native.width));
      const value = mask[sy * working.width + sx]!;
      alpha[y * crop.width + x] = value;
      count += Number(value >= 128);
    }
  }
  return count >= 9 ? alpha : null;
}

export function checkedGeneralImageSkillPatch(source: RgbaImage, output: RgbaImage, native: Size,
  box: AreaEditRect, masks: readonly Uint8Array[]): GeneralImageNativeSkillPatch | null {
  const pixels = box.width * box.height;
  if (!sameFrameSize(source, box) || !sameFrameSize(output, box) || source.data.length !== pixels * 4
    || output.data.length !== source.data.length || masks.length < 1 || masks.length > 2
    || masks.some(mask => mask.length !== pixels)) return null;
  const subject = masks[0]!, floor = masks[1];
  let changed = false;
  for (let index = 0; index < pixels; index++) {
    const p = index * 4;
    if (source.data[p + 3] !== output.data[p + 3]) return null;
    for (let channel = 0; channel < 3; channel++) {
      const delta = output.data[p + channel]! - source.data[p + channel]!;
      if (delta === 0) continue;
      if (subject[index] === 0 && (!floor?.[index] || delta > 0)) return null;
      changed = true;
    }
  }
  return changed ? { native, box, before: source.data, rgba: output.data } : null;
}
