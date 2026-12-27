import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { cropOperationFromRectV1, cropRectFromOperationV1 } from './cropOperationRect';
import type { CreativeAssignmentSubjectBoundsV1 } from './geometryAndNoise';

/**
 * Crop and straighten in a set draft. Both sit in a photo's operation list with its adjustments, in that photo's own
 * full-size pixels, and are taken out of it here: they change the frame, never the pixel values an adjustment changes.
 */
type Operation = CreativeAssignmentOperationValueV1;
type Size = Readonly<{ width: number; height: number }>;
/**
 * What a set match changes in the pixels while it cuts the frame, all in one step: the paper's color, and a small turn of
 * the product about its own middle. Only a set match writes one; no words and no model can.
 */
export interface SetMatchRedraw {
  /** The color the photo's paper is lit to, or null to leave it. */
  readonly paper: readonly [number, number, number] | null;
  /** The light differs over the whole photo and not on the paper alone. */
  readonly wholePhoto: boolean;
  /** Clockwise, about this place, given as shares of the photo. */
  readonly turnMillidegrees: number;
  readonly aboutX: number;
  readonly aboutY: number;
}
export type SetCropOperation = Extract<Operation, { kind: 'crop' }> & { readonly redraw?: SetMatchRedraw };
export type SetStraightenOperation = Extract<Operation, { kind: 'straighten' }>;

const isGeometry = (op: Operation): op is SetCropOperation | SetStraightenOperation => op.kind === 'crop' || op.kind === 'straighten';

export const hasSetGeometry = (operations: readonly Operation[]): boolean => operations.some(isGeometry);
export const withoutSetGeometry = (operations: readonly Operation[]): readonly Operation[] =>
  hasSetGeometry(operations) ? operations.filter(op => !isGeometry(op)) : operations;

/**
 * A frame that reaches past the photo: an edge below 0, where the photo's own plain backdrop is carried on. Only a set
 * match, which measured that backdrop, writes one; no words and no model can.
 */
export const reachesPastPhoto = (op: SetCropOperation): boolean => Math.min(op.leftPixels, op.topPixels, op.rightPixels, op.bottomPixels) < 0;

export const setMatchRedrawOf = (op: SetCropOperation): SetMatchRedraw | null => op.redraw ?? null;

export function setGeometryOf(operations: readonly Operation[]): { readonly crop: SetCropOperation | null; readonly straighten: SetStraightenOperation | null } {
  let crop: SetCropOperation | null = null, straighten: SetStraightenOperation | null = null;
  for (const op of operations) {
    if (op.kind === 'crop') crop = op;
    else if (op.kind === 'straighten' && op.angleMillidegrees !== 0) straighten = op;
  }
  return { crop, straighten };
}

/** A crop of nothing or a turn of 0° left by later words is no change: a draft made only of one must read as none. */
export function withoutIdleSetGeometry(operations: readonly Operation[], size: Size): readonly Operation[] {
  const idle = (op: Operation) => {
    if (op.kind === 'straighten') return op.angleMillidegrees === 0;
    if (op.kind !== 'crop' || setMatchRedrawOf(op)) return false;
    const square = op.outputSquarePixels ?? 0;
    return ![op.leftPixels, op.topPixels, op.rightPixels, op.bottomPixels].some(Boolean)
      && (square === 0 || square === size.width && square === size.height);
  };
  return operations.some(idle) ? operations.filter(op => !idle(op)) : operations;
}

const MANY = '(?:all of (?:them|these|those)|all (?:these|those|them)|(?:all )?(?:them|these|those)(?: (?:photos|images|pictures|products))?|(?:all )?(?:the |my )?(?:photos|images|pictures|products)|every (?:photo|image|picture|product)|each (?:photo|image|picture|product)|everything|it)(?: all)?';
const CROP_MANY = new RegExp(`^(crop|cut|trim) ${MANY}(?=\\s|$)`, 'iu');
const TURN_MANY = new RegExp(`^(straighten|level|rotate|tilt) ${MANY}(?: up)?(?=\\s|$)`, 'iu');
const LEVEL_MANY = /^(?:straighten|level|fix) (?:(?:all )?(?:the|their|its|every|each) )?(?:horizons?|lines|tilts?)$/iu;

/** Words that ask for a crop or a turn, whether or not this device can read which. */
export const readsAsSetGeometry = (words: string): boolean => /^(?:straighten|rotate)\b/iu.test(words.trim());

/** A crop or turn said of many photos, in the words the one-photo reader knows; any other words come back unchanged. */
export function setGeometryAsOnePhoto(words: string): string {
  const text = words.trim();
  if (LEVEL_MANY.test(text)) return 'straighten';
  const next = text.replace(CROP_MANY, (_match, verb: string) => /^crop$/iu.test(verb) ? 'crop' : 'crop it').replace(TURN_MANY, '$1');
  return next === text ? words : next;
}

/**
 * Centers a fresh crop on the product found in the photo, as far as the photo reaches. The one-photo crop moves only
 * until the product is inside; across a set that leaves each product at a different place in its frame.
 */
export function recenterSetCrop(operations: readonly Operation[], size: Size, subject: CreativeAssignmentSubjectBoundsV1 | null, words: string): readonly Operation[] {
  if (!subject || /\bcent(?:ered|red) square\b/iu.test(words)) return operations;
  return operations.map(op => {
    if (op.kind !== 'crop') return op;
    const rect = cropRectFromOperationV1(size, op);
    const placed = cropOperationFromRectV1(size, {
      x: subject.x + (subject.width - rect.w) / 2, y: subject.y + (subject.height - rect.h) / 2, w: rect.w, h: rect.h,
    }, op.aspectWidth, op.aspectHeight);
    return op.outputSquarePixels ? { ...placed, outputSquarePixels: op.outputSquarePixels } : placed;
  });
}

export type SetCropPlacement = 'product' | 'product-cut' | 'center';

/**
 * Where a photo's crop sits, for its caption; null when the draft has no crop. `frame` is what is really cut when the
 * photo is also turned: the turn trims the crop further, and moves the product inside it.
 */
export function setCropPlacement(operations: readonly Operation[], size: Size, subject: CreativeAssignmentSubjectBoundsV1 | null,
  frame: Readonly<{ x: number; y: number; width: number; height: number; angle?: number }> | null = null): SetCropPlacement | null {
  const { crop } = setGeometryOf(operations);
  if (!crop) return null;
  if (!subject) return 'center';
  const angle = frame?.angle ?? 0;
  const rect = frame && angle ? { x: frame.x, y: frame.y, w: frame.width, h: frame.height } : cropRectFromOperationV1(size, crop);
  const cx = subject.x + subject.width / 2 - size.width / 2, cy = subject.y + subject.height / 2 - size.height / 2;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const width = subject.width * Math.abs(cos) + subject.height * Math.abs(sin), height = subject.width * Math.abs(sin) + subject.height * Math.abs(cos);
  const x = size.width / 2 + cx * cos - cy * sin - width / 2, y = size.height / 2 + cx * sin + cy * cos - height / 2;
  // Bounds read from a small copy are a pixel or two loose at full size.
  const slack = Math.max(size.width, size.height) / 200;
  const inside = x >= rect.x - slack && y >= rect.y - slack && x + width <= rect.x + rect.w + slack && y + height <= rect.y + rect.h + slack;
  return inside ? 'product' : 'product-cut';
}
