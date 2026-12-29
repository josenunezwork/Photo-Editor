import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { SUBJECT_PRODUCT_NOUN_SOURCE } from './regions/subjectNouns';

export const PRODUCT_FRAME_MAX_SIDE_V1 = 8192;
export const PRODUCT_FRAME_MAX_ENLARGEMENT_V1 = 2;

type Frame = Extract<CreativeAssignmentOperationValueV1, { kind: 'frame-subject' }>;
export type SizedProductFrameV1 = Frame & Readonly<{ square: 1; squarePixels: number }>;
export type ProductFramingIntentV1 = SizedProductFrameV1 | Readonly<{ kind: 'invalid-product-frame' }>;

const SIZE = '(\\d{1,6})\\s*[x×]\\s*(\\d{1,6})(?:\\s*(?:px|pixels))?';
const WHITE = '(?:pure )?white(?: (?:background|backdrop))?';
const PRODUCT = '(?:it|(?:this|that|the|my)(?: (?:product|subject|item|locker|mailbox|photo|image|picture))?)';
const MARGIN = / (?:with|and) (?:an? )?(\d+(?:\.\d+)?)\s*% margins?$/u;
const PATTERNS = [
  new RegExp(`^cent(?:er|re) ${PRODUCT} on ${WHITE} (?:at|to|in) (?:an? )?${SIZE}(?: (?:square|frame|canvas))?$`, 'u'),
  new RegExp(`^(?:frame|fit)(?: ${PRODUCT})? (?:as|in|into) (?:an? )?${SIZE} (?:square |white )?product (?:photo|image)(?: on ${WHITE})?$`, 'u'),
  new RegExp(`^(?:make (?:it|this) )?square (?:at )?${SIZE}(?: on ${WHITE})?$`, 'u'),
  new RegExp(`^cent(?:er|re) ${PRODUCT} (?:at|to|in) (?:an? )?${SIZE}(?: (?:square|frame|canvas))? on ${WHITE}$`, 'u'),
];

export function readProductFramingIntentV1(wording: string): ProductFramingIntentV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const margin = MARGIN.exec(text);
  const body = margin ? text.slice(0, margin.index) : text;
  const size = PATTERNS.map(pattern => pattern.exec(body)).find(Boolean);
  if (!size) return null;
  const side = Number(size[1]);
  const marginPermille = margin ? Math.round(Number(margin[1]) * 10) : 75;
  if (side !== Number(size[2]) || side < 1 || side > PRODUCT_FRAME_MAX_SIDE_V1 || marginPermille < 20 || marginPermille > 350) {
    return { kind: 'invalid-product-frame' };
  }
  return { kind: 'frame-subject', square: 1, squarePixels: side, marginPermille };
}

/** The margin a product crop leaves round the product: the project look's default framing margin. */
export const PRODUCT_CROP_MARGIN_PERMILLE_V1 = 75;

/**
 * “Crop to the product”, “tighten on the item”, “square crop around the bottle”: a crop draft placed on the product's
 * bounds. `fit` keeps the product with the framing margin, `square` is the 1:1 crop centred on it, `tighter` steps
 * in towards it. A crop, not `frame-subject`: it needs no clean backdrop, so it drafts on any photo.
 */
export type ProductCropIntentV1 = Readonly<{ kind: 'product-crop'; shape: 'fit' | 'square' | 'tighter' }>;
/** “Square” with no verb, as in “square, sharper”: what “make it square” does, the photo's largest square, placed on the product. */
export type SquarePhotoIntentV1 = Readonly<{ kind: 'square-photo' }>;

const CROP_TARGET = `(?:the |this |that |my |our )?(?:${SUBJECT_PRODUCT_NOUN_SOURCE}|subject|object)`;
const CROP_PHOTO = '(?: (?:it|this|that|the (?:photo|image|picture)))?';
const PRODUCT_CROP_PATTERNS: readonly (readonly [RegExp, ProductCropIntentV1['shape']])[] = [
  [new RegExp(`^(?:square(?: crop)?|crop${CROP_PHOTO} (?:to (?:a )?)?square)(?: (?:on|around|to|round))? ${CROP_TARGET}$|^square(?: up)? ${CROP_TARGET}$|^crop ${CROP_TARGET} (?:to (?:a )?)?square$`, 'u'), 'square'],
  [new RegExp(`^(?:tighten|tighter|closer|crop in|zoom in)(?: (?:the )?(?:crop|frame|framing))?(?: (?:on|around|to|in on|round)) ${CROP_TARGET}$|^tighten ${CROP_TARGET}$`, 'u'), 'tighter'],
  [new RegExp(`^(?:crop${CROP_PHOTO}(?: (?:in|down|tight|close))?(?: (?:to|around|on|in on|round|to fit|to just)) ${CROP_TARGET}(?: only)?|crop (?:in )?(?:close|tight) (?:to|on|around) ${CROP_TARGET})$`, 'u'), 'fit'],
];

export function readProductCropIntentV1(wording: string): ProductCropIntentV1 | SquarePhotoIntentV1 | null {
  if (typeof wording !== 'string' || wording.length > 2000) return null;
  const text = stripConversationalEdgesV1(wording);
  if (/^square(?: format| shape)?$/u.test(text)) return Object.freeze({ kind: 'square-photo' });
  const found = PRODUCT_CROP_PATTERNS.find(([pattern]) => pattern.test(text));
  return found ? Object.freeze({ kind: 'product-crop', shape: found[1] }) : null;
}

/**
 * The crop rectangle for a product crop, in source pixels, or null when there is no product to place it on. The
 * margin is a share of the product's longer side, so a small product and a large one keep the same look.
 */
export function productCropRectV1(
  intent: ProductCropIntentV1,
  source: Readonly<{ width: number; height: number }>,
  subject: Readonly<{ x: number; y: number; width: number; height: number }> | null | undefined,
): Readonly<{ x: number; y: number; w: number; h: number; square: boolean }> | null {
  if (!subject || ![subject.x, subject.y, subject.width, subject.height].every(Number.isFinite)
    || subject.width < 1 || subject.height < 1 || source.width < 2 || source.height < 2) return null;
  const margin = Math.round(Math.max(subject.width, subject.height) * PRODUCT_CROP_MARGIN_PERMILLE_V1 / 1000);
  const cx = subject.x + subject.width / 2, cy = subject.y + subject.height / 2;
  const clampRect = (w: number, h: number) => {
    const cw = Math.max(1, Math.min(source.width, Math.round(w)));
    const ch = Math.max(1, Math.min(source.height, Math.round(h)));
    return { x: Math.max(0, Math.min(source.width - cw, Math.round(cx - cw / 2))), y: Math.max(0, Math.min(source.height - ch, Math.round(cy - ch / 2))), w: cw, h: ch };
  };
  if (intent.shape === 'square') {
    const side = Math.min(source.width, source.height, Math.max(subject.width, subject.height) + 2 * margin);
    return { ...clampRect(side, side), square: true };
  }
  if (intent.shape === 'tighter') {
    // Half way from the whole photo to the product's own fit: a step in, never a cut into the product.
    const fit = { w: subject.width + 2 * margin, h: subject.height + 2 * margin };
    return { ...clampRect((source.width + fit.w) / 2, (source.height + fit.h) / 2), square: false };
  }
  return { ...clampRect(subject.width + 2 * margin, subject.height + 2 * margin), square: false };
}

export function isSizedProductFrameV1(operation: CreativeAssignmentOperationValueV1 | null | undefined): operation is SizedProductFrameV1 {
  return operation?.kind === 'frame-subject' && operation.square === 1 && operation.squarePixels !== undefined;
}

export function stepProductFramingV1(wording: string, current: SizedProductFrameV1): SizedProductFrameV1 | null {
  const text = stripConversationalEdgesV1(wording);
  const match = /^(?:(a (?:bit|little|touch)) )?(?:(more|wider|bigger|larger|less|tighter|smaller|narrower) margins?|(tighter))$/u.exec(text);
  if (!match) return null;
  const more = /^(?:more|wider|bigger|larger)$/u.test(match[2] ?? '');
  const step = match[1] ? 20 : 40;
  return { kind: 'frame-subject', square: 1, squarePixels: current.squarePixels, marginPermille: Math.max(20, Math.min(350, current.marginPermille + (more ? step : -step))) };
}
