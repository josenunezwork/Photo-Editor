import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';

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
