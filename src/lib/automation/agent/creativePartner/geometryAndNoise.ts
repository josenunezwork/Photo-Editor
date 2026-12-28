import type {
  CreativeAssignmentGraphV1,
  CreativeAssignmentOperationValueV1,
  CreativeAssignmentScopeV1,
  CreativeAssignmentSourceV1,
} from './assignmentTypes';
import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import { repairAskSpellingV1 } from './spellingRepair';
import { SUBJECT_PHRASE_V1 } from './regions/subjectPhrase';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import { cropOperationFromRectV1, cropOutputForV1, cropRectFromOperationV1, reduceAspectRatioV1, type CreativeAssignmentSubjectBoundsV1, type CropOperationValueV1 } from './cropOperationRect';

export {
  cropOperationFromRectV1, cropOutputForV1, cropRectFromOperationV1, sizedCropV1, subjectBoundsFromAlphaMaskV1, subjectBoundsFromRgbaAlphaV1,
  type CreativeAssignmentSubjectBoundsV1, type CropOperationValueV1, type CropRectV1,
} from './cropOperationRect';

export type CreativeAssignmentStraightenProposalV1 =
  | Readonly<{ confident: true; angleMillidegrees: number; tipMillidegrees?: number }>
  | Readonly<{ confident: false }>;

/** Each Less/More nudge on a straighten draft steps by 0.25 degrees (250 millidegrees). */
export const CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1 = 250;

export type StraightenOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'straighten' }>;
export type DenoiseOperationValueV1 = Extract<CreativeAssignmentOperationValueV1, { kind: 'denoise' }>;

export type SquareCropChoiceV1 = 'fit-whole-product' | 'crop-instead';

export function readSquareCropChoiceV1(text: string): SquareCropChoiceV1 | null {
  const clean = stripConversationalEdgesV1(text);
  return clean === 'fit whole product' ? 'fit-whole-product' : clean === 'crop instead' ? 'crop-instead' : null;
}

export function squareCropClipsSubjectV1(
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
  crop: CropOperationValueV1,
  subject: CreativeAssignmentSubjectBoundsV1 | null,
): boolean {
  if (!subject || crop.aspectWidth !== 1 || crop.aspectHeight !== 1) return false;
  const rect = cropRectFromOperationV1(source, crop);
  return subject.x < rect.x || subject.y < rect.y
    || subject.x + subject.width > rect.x + rect.w || subject.y + subject.height > rect.y + rect.h;
}

export type CropIntentV1 =
  | Readonly<{ kind: 'instagram'; centerSubject?: true }>
  | Readonly<{ kind: 'aspect'; aspectWidth: number; aspectHeight: number; orientation?: 'landscape' | 'portrait'; centerSubject?: true }>
  | Readonly<{ kind: 'sized-square'; pixels: number; centered: boolean; centerSubject?: true }>
  | Readonly<{ kind: 'sides'; left: boolean; top: boolean; right: boolean; bottom: boolean; scale: 'small' | 'normal' | 'large' }>
  | Readonly<{ kind: 'tighter'; scale: 'small' | 'normal' | 'large' }>
  | Readonly<{ kind: 'wider'; scale: 'small' | 'normal' | 'large' }>;

export type StraightenIntentV1 =
  | Readonly<{ kind: 'auto' }>
  | Readonly<{ kind: 'explicit'; angleMillidegrees: number }>;

export type DenoiseIntentV1 = Readonly<{
  direction: 1 | -1;
  scale: 'small' | 'normal' | 'large';
  explicitPermille: number | null;
  outOfRange: boolean;
  fromGrainWording: boolean;
}>;

/**
 * Places the largest inscribed crop of `aspectWidth:aspectHeight` inside `source`, shifting from
 * the photo centre only as far as needed to keep `subjectBounds` inside the kept frame.
 */
export function placeCropRectForSubjectV1(
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
  aspectWidth: number,
  aspectHeight: number,
  subjectBounds?: CreativeAssignmentSubjectBoundsV1 | null,
  centerSubject = false,
): CropOperationValueV1 {
  const targetAspect = aspectWidth / aspectHeight;
  let w: number;
  let h: number;
  if (source.width * aspectHeight >= source.height * aspectWidth) {
    h = source.height;
    w = Math.max(1, Math.min(source.width, Math.round(h * targetAspect)));
  } else {
    w = source.width;
    h = Math.max(1, Math.min(source.height, Math.round(w / targetAspect)));
  }
  let x = Math.round((source.width - w) / 2);
  let y = Math.round((source.height - h) / 2);

  if (
    subjectBounds
    && Number.isFinite(subjectBounds.x) && Number.isFinite(subjectBounds.y)
    && subjectBounds.width > 0 && subjectBounds.height > 0
  ) {
    if (centerSubject) {
      x = Math.round(subjectBounds.x + (subjectBounds.width - w) / 2);
      y = Math.round(subjectBounds.y + (subjectBounds.height - h) / 2);
    } else {
      const padX = Math.round(subjectBounds.width * 0.05);
      const padTop = Math.round(subjectBounds.height * 0.08);
      const padBottom = Math.round(subjectBounds.height * 0.04);
      const sLeft = Math.max(0, subjectBounds.x - padX);
      const sRight = Math.min(source.width, subjectBounds.x + subjectBounds.width + padX);
      const sTop = Math.max(0, subjectBounds.y - padTop);
      const sBottom = Math.min(source.height, subjectBounds.y + subjectBounds.height + padBottom);

      if (sRight - sLeft <= w) {
        if (x > sLeft) x = sLeft;
        if (x + w < sRight) x = sRight - w;
      } else {
        x = Math.round(subjectBounds.x + subjectBounds.width / 2 - w / 2);
      }

      if (sBottom - sTop <= h) {
        if (y > sTop) y = sTop;
        if (y + h < sBottom) y = sBottom - h;
      } else {
        y = Math.min(sTop, Math.round(subjectBounds.y + subjectBounds.height * 0.38 - h * 0.42));
      }
    }
  }

  x = Math.max(0, Math.min(source.width - w, x));
  y = Math.max(0, Math.min(source.height - h, y));
  return cropOperationFromRectV1(source, { x, y, w, h }, aspectWidth, aspectHeight);
}

/** Crop, straighten and denoise readings share Ask's one conversational edge normaliser and its everyday words ("square for insta", "it's crooked"). */
function cleanClause(wording: string): string {
  return stripConversationalEdgesV1(repairAskSpellingV1(wording).text);
}

const KNOWN_RATIOS = new Set(['1:1', '4:5', '5:4', '16:9', '9:16', '3:2', '2:3', '4:3', '3:4', '21:9']);
const LISTING_PURPOSE = /(?:,\s*| )for (?:(?:my|our|the|a|an|this) )?(?:(?!(?:and|or|but|then|with|without|except|keep|preserve|only)\b)[\p{L}\d'-]+ ){0,3}(?:listings?|product pages?|catalog(?:ue)?s?|marketplace|shop|store|website)$/u;
const REVISION_TAIL = /(?:,\s*| )instead$/u;
// A subject placement clause belongs to the crop and uses the same estimated subject bounds.
const CROP_SUBJECT_CENTER = new RegExp(
  '(?:,\\s*| )(?:and |while )?keep(?:ing)? ' + SUBJECT_PHRASE_V1 + ' (?:cent(?:ered|red)|in the (?:cent(?:er|re)|middle))$', 'u',
);

/**
 * “Crop to this”, “crop to the selection”, “crop it to the marked area”: a crop to the marked area's bounding box. The
 * area's own pointing words may already be gone (“crop to this area” reaches the interpreter as “crop”), so a bare
 * “crop” counts only when the caller has the area's bounds; without a mark these words need a target.
 */
const CROP_TO_AREA = /^crop(?: (?:it|this|the (?:photo|image|picture)))?(?: (?:in|down))?(?<target> (?:to|around|in on) (?:this|that|it|selection|(?:the|my|this) (?:selection|selected (?:area|part)|marked (?:area|part)|area|mark|box))(?: only)?)?$/u;
export function readCropToAreaIntentV1(wording: string, hasAreaBounds: boolean): boolean {
  const match = CROP_TO_AREA.exec(cleanClause(wording));
  return match !== null && (hasAreaBounds || match.groups?.target !== undefined);
}

/** The crop that keeps exactly the marked area's bounding box, at its own aspect ratio. */
export function cropToAreaOperationV1(
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
  bounds: CreativeAssignmentSubjectBoundsV1,
): CropOperationValueV1 | null {
  if (source.width < 2 || source.height < 2 || ![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite)
    || bounds.width < 1 || bounds.height < 1) return null;
  const x = Math.max(0, Math.floor(bounds.x)), y = Math.max(0, Math.floor(bounds.y));
  const right = Math.min(source.width, Math.ceil(bounds.x + bounds.width)), bottom = Math.min(source.height, Math.ceil(bounds.y + bounds.height));
  if (right - x < 1 || bottom - y < 1) return null;
  return cropOperationFromRectV1(source, { x, y, w: right - x, h: bottom - y }, 0, 0);
}

export function readCropIntentV1(wording: string): CropIntentV1 | null {
  const words = cleanClause(wording).replace(REVISION_TAIL, '').replace(LISTING_PURPOSE, '');
  const center = CROP_SUBJECT_CENTER.exec(words);
  const shape = center ? words.slice(0, center.index).replace(LISTING_PURPOSE, '') : words;
  const intent = readCropShape(shape.replace(REVISION_TAIL, ''), /[\r\n]/u.test(wording.trim()));
  if (!center || !intent) return intent;
  if (intent.kind === 'aspect' || intent.kind === 'instagram' || (intent.kind === 'sized-square' && !intent.centered)) {
    return { ...intent, centerSubject: true };
  }
  return null;
}

const SIDE_ITEM = '(?:the )?(?:left|right|top|bottom)(?: (?:side|edge))?';
const SIDE_PHRASE = `${SIDE_ITEM}(?:(?:,\\s*(?:and )?| and | )${SIDE_ITEM}){0,3}(?: (?:sides?|edges?|corner))?`;
const SIDE_PHOTO_OF = '(?: of (?:it|the (?:photo|image|picture)))?';
const SIDE_REASON_RE = /(?:,\s*|\s+)(?:so(?: that)?|since|because|to (?:get rid of|remove))\b(.*)$/u;
// Any sentence break, clause conjunction, or target shape/look inside a reason means the splitter must see the whole text.
const SIDE_REASON_BLOCK_RE = /[.!?;,]|\b(?:and|then|but|plus|square|portrait|landscape|widescreen|instagram|monochrome|b&w|bw)\b|\d+\s*[:x×]\s*\d+/u;
const SIDE_AMOUNT = '(?:a (?:tiny |little )?(?:bit|little|touch|tad)|slightly|some|a lot|much|way)';
const SIDE_SPACE_FILLER = '(?:off|away|it|some|of|the|a|bit|little|tiny|touch|tad|slightly|lot|much|way|more|extra|empty|space|white|blank|room|area|carpet|floor|wall|background|edges|edge|margins|margin|stuff)';
const SIDE_CROP_PREP_RE = new RegExp(`^(?:crop(?: out)?|trim|cut)(?: (?:the (?:photo|image|picture)|${SIDE_SPACE_FILLER})){0,10} (?:off(?: of)?|from|at|on|of) (${SIDE_PHRASE})${SIDE_PHOTO_OF}(?: (?:off|out|away))?$`, 'u');
const SIDE_CROP_DIRECT_RE = new RegExp(`^(?:crop(?: (?:out|off|away))?|(?:trim|cut)(?: (?:off|away))?) (${SIDE_PHRASE})${SIDE_PHOTO_OF}(?: (?:off|away))?(?: (?:(?:${SIDE_AMOUNT})(?: more)?|more))?$`, 'u');
const SIDE_TAKE_RE = new RegExp(`^take (?:(?:${SIDE_AMOUNT})(?: of)?(?: (?:the|empty|space|white|blank|extra|room|area|carpet|floor|wall|background|edges|edge|stuff)){0,8} (?:off(?: of)?|from) (${SIDE_PHRASE})|off(?: (?:${SIDE_AMOUNT}) of)? (${SIDE_PHRASE})|(${SIDE_PHRASE}) off(?: (?:${SIDE_AMOUNT}))?)${SIDE_PHOTO_OF}$`, 'u');
const SIDE_LESS_SPACE_RE = new RegExp(`^(?:(?:${SIDE_AMOUNT}) )?less (?:(?:empty|white|blank|extra) )*(?:space|room|area|background|carpet|floor|wall|margin) (?:on|at|from) (${SIDE_PHRASE})$`, 'u');
const SIDE_TIGHTER_RE = new RegExp(`^(?:(?:make (?:it |the crop )?|crop (?:it )?)?(?:a )?(?:(?:tiny )?(?:bit|little|touch|tad)|slightly|much|way|a lot) |(?:make )?a |crop (?:it )?)?(?:tighter|closer)(?: crop)? (?:on|at|from) (${SIDE_PHRASE})$`, 'u');
const TRIM_EDGES_RE = new RegExp(`^trim(?: (?:off|in))?(?: (?:${SIDE_AMOUNT})(?: (?:off|of))?)? (?:the |all(?: (?:four|4))? )?(?:edges|sides)${SIDE_PHOTO_OF}(?: (?:${SIDE_AMOUNT}|in|off))?$`, 'u');

function readCropSides(text: string, hasLineBreak: boolean): CropIntentV1 | null {
  if (!text) return null;
  const reason = SIDE_REASON_RE.exec(text);
  if (reason && (hasLineBreak || SIDE_REASON_BLOCK_RE.test(reason[1]!))) return null;
  const core = (reason ? text.slice(0, reason.index) : text).trim();
  if (!core || /\b(?:resize|upscale|downscale|export|save|remove|erase|delete)\b/u.test(core)
    || /\bmore\s+(?:(?:empty|white|blank|extra)\s+)*(?:room|space|area|margins?)\b/u.test(core)) return null;
  const large = /\b(?:much|way|a lot|far)\b/u.test(core);
  const small = /\b(?:a (?:tiny |little )?(?:bit|little|touch|tad)|slightly|some)\b/u.test(core);
  if (TRIM_EDGES_RE.test(core)) return { kind: 'sides', left: true, top: true, right: true, bottom: true, scale: large ? 'large' : 'small' };
  const match = SIDE_CROP_PREP_RE.exec(core) ?? SIDE_CROP_DIRECT_RE.exec(core)
    ?? SIDE_TAKE_RE.exec(core) ?? SIDE_LESS_SPACE_RE.exec(core) ?? SIDE_TIGHTER_RE.exec(core);
  const sides = match?.slice(1).find(Boolean);
  if (!sides) return null;
  return {
    kind: 'sides', left: /\bleft\b/u.test(sides), top: /\btop\b/u.test(sides),
    right: /\bright\b/u.test(sides), bottom: /\bbottom\b/u.test(sides),
    scale: large ? 'large' : small ? 'small' : 'normal',
  };
}

function readCropShape(text: string, hasLineBreak = false): CropIntentV1 | null {
  const sizedSquare = /^crop(?: (?:it|this|the (?:photo|image|picture)))? (?:to |into |as )?(?:a )?(?:(?<centered>cent(?:ered|red)) )?square(?: (?:at|to|and make (?:it|the (?:photo|image))|and resize(?: it)? to))? (?<edge>[1-9]\d{1,4})(?:\s*(?:[x×]|by)\s*(?<height>[1-9]\d{1,4}))?(?: (?:px|pixels?))?(?: for (?:the |my )?(?:product page|listing|catalogue|catalog|shop))?$/u.exec(text)?.groups;
  const requestedSquare = /^(?:make|set) (?:it|this|the (?:photo|image|picture)) (?:to )?(?:a )?(?<edge>[1-9]\d{1,4})\s*(?:[x×]|by)\s*(?<height>[1-9]\d{1,4})(?: (?:px|pixels?))? square$/u.exec(text)?.groups;
  const square = sizedSquare ?? requestedSquare;
  if (square && (!square.height || square.height === square.edge) && Number(square.edge) <= MAX_PROJECT_DIMENSION) {
    return { kind: 'sized-square', pixels: Number(square.edge), centered: Boolean(square.centered) };
  }
  const sides = readCropSides(text, hasLineBreak);
  if (sides) return sides;
  if (!text || /\b(?:resize|upscale|downscale|export|save|crop out|remove|erase|delete)\b/u.test(text)) return null;

  if (/^(?:(?:crop|make|format|frame)(?: (?:it|this|that|the (?:photo|image|picture)))? )?(?:for |to )?instagram(?: (?:feed|post|crop))?$|^instagram(?: (?:feed|post))? crop$/u.test(text)) {
    return { kind: 'instagram' };
  }
  if (/^(?:(?:crop|make|format|frame)(?: (?:it|this|that|the (?:photo|image|picture)))? (?:for |to )?)?instagram portrait(?: crop)?$/u.test(text)) {
    return { kind: 'aspect', aspectWidth: 4, aspectHeight: 5 };
  }
  if (/^(?:(?:crop|make|format|frame)(?: (?:it|this|that|the (?:photo|image|picture)))? (?:for |to )?)?(?:instagram )?(?:story|stories|reel|reels)(?: crop)?$/u.test(text)) {
    // Bare "story" or "reel" without crop/instagram/for is avoided unless it matches social framing wording.
    if (/^(?:story|stories|reel|reels)$/u.test(text)) return null;
    return { kind: 'aspect', aspectWidth: 9, aspectHeight: 16 };
  }
  if (/^(?:(?:crop|make|turn|frame|format)(?: (?:it|this|that|the (?:photo|image|picture)))? (?:to |into |as )?(?:a )?)?(?:instagram )?square(?: crop)?$|^crop (?:it )?square$/u.test(text)) {
    if (text === 'square') return null;
    return { kind: 'aspect', aspectWidth: 1, aspectHeight: 1 };
  }
  if (/^(?:(?:crop|make|turn|frame|format)(?: (?:it|this|that|the (?:photo|image|picture)))? (?:to |into |as )?)?widescreen(?: 16\s*[:x]\s*9)?(?: crop)?$|^crop (?:it )?widescreen(?: 16\s*[:x]\s*9)?$/u.test(text)) {
    return { kind: 'aspect', aspectWidth: 16, aspectHeight: 9 };
  }
  if (/^(?:(?:make|crop|turn|change|switch|frame)(?: (?:it|this|that|the (?:photo|image|picture)))? (?:to |into |in )?landscape(?: orientation| aspect| crop)?|landscape crop|crop landscape)$/u.test(text)) {
    return { kind: 'aspect', aspectWidth: 16, aspectHeight: 9, orientation: 'landscape' };
  }
  if (/^(?:(?:make|crop|turn|change|switch|frame)(?: (?:it|this|that|the (?:photo|image|picture)))? (?:to |into |in )?portrait(?: orientation| aspect| crop)?|portrait crop|crop portrait)$/u.test(text)) {
    return { kind: 'aspect', aspectWidth: 4, aspectHeight: 5, orientation: 'portrait' };
  }

  const ratioMatch = /^(?:(?<verb>crop|make|set|frame|format|change)(?: (?:it|this|that|the (?:photo|image|picture)))?(?: (?:to|at|into|in|as))?(?: a)?\s+)?(?<width>\d{1,2})\s*[:x]\s*(?<height>\d{1,2})(?: (?<orientation>portrait|landscape))?(?: (?<noun>crop|aspect|aspect ratio|ratio))?$/u.exec(text)?.groups;
  if (ratioMatch) {
    const aw = Number(ratioMatch.width);
    const ah = Number(ratioMatch.height);
    if (ratioMatch.orientation === 'portrait' && aw >= ah || ratioMatch.orientation === 'landscape' && aw <= ah) return null;
    const hasVerbOrNoun = Boolean(ratioMatch.verb || ratioMatch.noun || ratioMatch.orientation);
    if (aw >= 1 && aw <= 32 && ah >= 1 && ah <= 32 && (hasVerbOrNoun || KNOWN_RATIOS.has(`${aw}:${ah}`))) {
      const reduced = reduceAspectRatioV1(aw, ah);
      return { kind: 'aspect', aspectWidth: reduced.aspectWidth, aspectHeight: reduced.aspectHeight };
    }
  }

  const tighterMatch = /^(?:(?:crop|make|frame|go|bring)(?: (?:it|this|that|the (?:photo|image|picture)))? )?(?:(a (?:bit|little|touch|tad)|slightly|much|way|a lot|far) )?(?:tighter|closer)(?: crop)?$|^crop in(?: (a (?:bit|little|touch|tad)|slightly|much|way|a lot))?$/u.exec(text);
  if (tighterMatch) {
    const mod = tighterMatch[1] ?? tighterMatch[2] ?? '';
    const scale = /much|way|lot|far/u.test(mod) ? 'large' : mod ? 'small' : 'normal';
    return { kind: 'tighter', scale };
  }

  const widerMatch = /^(?:(?:crop|make|frame|go)(?: (?:it|this|that|the (?:photo|image|picture)))? )?(?:(a (?:bit|little|touch|tad)|slightly|much|way|a lot|far) )?(?:wider|looser|less tight)(?: crop)?$/u.exec(text);
  if (widerMatch) {
    const mod = widerMatch[1] ?? '';
    const scale = /much|way|lot|far/u.test(mod) ? 'large' : mod ? 'small' : 'normal';
    return { kind: 'wider', scale };
  }

  return null;
}

export function applyCropIntentV1(
  intent: CropIntentV1,
  source: Readonly<Pick<CreativeAssignmentSourceV1, 'width' | 'height'>>,
  currentCrop: CropOperationValueV1 | null | undefined,
  subjectBounds?: CreativeAssignmentSubjectBoundsV1 | null,
): Readonly<{ operation: CropOperationValueV1 | null; support: 'executable' | 'already-satisfied' | 'guided'; remove?: boolean }> {
  // A 1x1 synthetic probe has no integer sub-rectangle to crop into.
  if (source.width < 2 || source.height < 2) {
    return { operation: null, support: 'guided' };
  }

  const cur = cropRectFromOperationV1(source, currentCrop);
  const outputSquarePixels = currentCrop?.outputSquarePixels ?? 0;
  const hasCurrentCrop = cur.x > 0 || cur.y > 0 || cur.w < source.width || cur.h < source.height || outputSquarePixels > 0;

  if (intent.kind === 'sized-square') {
    if (!hasCurrentCrop && source.width === intent.pixels && source.height === intent.pixels) return { operation: null, support: 'already-satisfied' };
    const placed = placeCropRectForSubjectV1(source, 1, 1, intent.centered ? null : subjectBounds, intent.centerSubject);
    return { operation: { ...placed, outputSquarePixels: intent.pixels }, support: 'executable' };
  }

  if (intent.kind === 'instagram' || intent.kind === 'aspect') {
    const aspectWidth = intent.kind === 'instagram' ? (source.height > source.width ? 4 : 1) : intent.aspectWidth;
    const aspectHeight = intent.kind === 'instagram' ? (source.height > source.width ? 5 : 1) : intent.aspectHeight;
    const placed = placeCropRectForSubjectV1(source, aspectWidth, aspectHeight, subjectBounds, intent.centerSubject);
    const nextIsFull = placed.leftPixels === 0 && placed.topPixels === 0 && placed.rightPixels === 0 && placed.bottomPixels === 0;
    if (nextIsFull && !hasCurrentCrop) {
      return { operation: null, support: 'already-satisfied' };
    }
    // A size of its own goes along with the new frame; a square one belonged to the square before.
    const sized = currentCrop?.outputHeightPixels ? cropOutputForV1(cropRectFromOperationV1(source, placed), currentCrop) : {};
    return { operation: { ...placed, ...sized }, support: 'executable', ...(nextIsFull && !currentCrop?.outputHeightPixels ? { remove: true } : {}) };
  }

  if (intent.kind === 'sides') {
    const frac = intent.scale === 'small' ? 0.08 : intent.scale === 'large' ? 0.25 : 0.15;
    const dx = Math.max(1, Math.round(cur.w * frac)), dy = Math.max(1, Math.round(cur.h * frac));
    let left = cur.x + (intent.left ? dx : 0), right = cur.x + cur.w - (intent.right ? dx : 0);
    let top = cur.y + (intent.top ? dy : 0), bottom = cur.y + cur.h - (intent.bottom ? dy : 0);
    if (subjectBounds && Number.isFinite(subjectBounds.x) && Number.isFinite(subjectBounds.y)
      && subjectBounds.width > 0 && subjectBounds.height > 0) {
      const padX = subjectBounds.width * 0.04, padY = subjectBounds.height * 0.04;
      if (intent.left) left = Math.min(left, Math.max(cur.x, Math.floor(subjectBounds.x - padX)));
      if (intent.right) right = Math.max(right, Math.min(cur.x + cur.w, Math.ceil(subjectBounds.x + subjectBounds.width + padX)));
      if (intent.top) top = Math.min(top, Math.max(cur.y, Math.floor(subjectBounds.y - padY)));
      if (intent.bottom) bottom = Math.max(bottom, Math.min(cur.y + cur.h, Math.ceil(subjectBounds.y + subjectBounds.height + padY)));
    }
    if (right <= left || bottom <= top || (left === cur.x && top === cur.y && right === cur.x + cur.w && bottom === cur.y + cur.h)) {
      return { operation: null, support: 'guided' };
    }
    const w = right - left, h = bottom - top;
    const base = cropOperationFromRectV1(source, { x: left, y: top, w, h }, 0, 0);
    // Free side cuts carry no requested aspect ratio unless a resized output height relies on aspectWidth > 0.
    const free = currentCrop?.outputHeightPixels ? cropOutputForV1({ w, h }, currentCrop) : { aspectWidth: 0, aspectHeight: 0 };
    return { operation: { ...base, ...free }, support: 'executable' };
  }

  // A free side crop carries aspectWidth/Height = 0 so follow-up "more"/"less" moves only the active side(s).
  const isSideCrop = Boolean(currentCrop && currentCrop.aspectWidth === 0 && currentCrop.aspectHeight === 0
    && outputSquarePixels === 0 && !currentCrop.outputHeightPixels
    && (cur.x > 0 || cur.y > 0 || cur.x + cur.w < source.width || cur.y + cur.h < source.height));

  if (intent.kind === 'tighter') {
    if (isSideCrop) {
      return applyCropIntentV1({
        kind: 'sides',
        left: cur.x > 0, top: cur.y > 0, right: cur.x + cur.w < source.width, bottom: cur.y + cur.h < source.height,
        scale: intent.scale,
      }, source, currentCrop, subjectBounds);
    }
    const factor = intent.scale === 'small' ? 0.9 : intent.scale === 'large' ? 0.72 : 0.82;
    const aw = cur.aspectWidth > 0 && cur.aspectHeight > 0 ? cur.aspectWidth : cur.w;
    const ah = cur.aspectWidth > 0 && cur.aspectHeight > 0 ? cur.aspectHeight : cur.h;
    const aspect = aw / ah;
    const minEdge = Math.min(source.width, source.height, 16);
    let w = Math.max(minEdge, Math.min(cur.w - 1, Math.round(cur.w * factor)));
    const h = Math.max(minEdge, Math.min(cur.h - 1, Math.round(w / aspect)));
    if (w >= cur.w && h >= cur.h) {
      return { operation: currentCrop ?? cropOperationFromRectV1(source, cur, aw, ah), support: 'executable' };
    }
    // Refine width to keep the target aspect ratio exact after height clamping.
    w = Math.max(minEdge, Math.min(source.width, Math.round(h * aspect)));
    let x: number;
    let y: number;
    if (!hasCurrentCrop && subjectBounds) {
      x = Math.round((source.width - w) / 2);
      y = Math.round((source.height - h) / 2);
      const padX = Math.round(subjectBounds.width * 0.04);
      const padTop = Math.round(subjectBounds.height * 0.06);
      const padBottom = Math.round(subjectBounds.height * 0.03);
      const sLeft = Math.max(0, subjectBounds.x - padX);
      const sRight = Math.min(source.width, subjectBounds.x + subjectBounds.width + padX);
      const sTop = Math.max(0, subjectBounds.y - padTop);
      const sBottom = Math.min(source.height, subjectBounds.y + subjectBounds.height + padBottom);
      if (sRight - sLeft <= w) {
        if (x > sLeft) x = sLeft;
        if (x + w < sRight) x = sRight - w;
      } else {
        x = Math.round(subjectBounds.x + subjectBounds.width / 2 - w / 2);
      }
      if (sBottom - sTop <= h) {
        if (y > sTop) y = sTop;
        if (y + h < sBottom) y = sBottom - h;
      } else {
        y = Math.min(sTop, Math.round(subjectBounds.y + subjectBounds.height * 0.38 - h * 0.42));
      }
    } else {
      x = Math.round(cur.x + cur.w / 2 - w / 2);
      y = Math.round(cur.y + cur.h / 2 - h / 2);
    }
    const reduced = reduceAspectRatioV1(aw, ah);
    return {
      operation: { ...cropOperationFromRectV1(source, { x, y, w, h }, reduced.aspectWidth, reduced.aspectHeight),
        ...cropOutputForV1({ w, h }, currentCrop) },
      support: 'executable',
    };
  }

  // intent.kind === 'wider'
  if (!hasCurrentCrop) {
    return { operation: null, support: 'already-satisfied' };
  }
  const factor = intent.scale === 'small' ? 1 / 0.9 : intent.scale === 'large' ? 1 / 0.72 : 1 / 0.82;
  const aw = cur.aspectWidth > 0 && cur.aspectHeight > 0 ? cur.aspectWidth : cur.w;
  const ah = cur.aspectWidth > 0 && cur.aspectHeight > 0 ? cur.aspectHeight : cur.h;
  const aspect = aw / ah;
  const maxW = source.width * ah >= source.height * aw
    ? Math.max(1, Math.min(source.width, Math.round(source.height * aspect)))
    : source.width;
  const maxH = source.width * ah >= source.height * aw
    ? source.height
    : Math.max(1, Math.min(source.height, Math.round(source.width / aspect)));

  if (!isSideCrop && (cur.w < maxW - 1 || cur.h < maxH - 1)) {
    let w = Math.min(maxW, Math.max(cur.w + 1, Math.round(cur.w * factor)));
    const h = Math.min(maxH, Math.max(cur.h + 1, Math.round(w / aspect)));
    w = Math.min(maxW, Math.round(h * aspect));
    const x = Math.max(0, Math.min(source.width - w, Math.round(cur.x + cur.w / 2 - w / 2)));
    const y = Math.max(0, Math.min(source.height - h, Math.round(cur.y + cur.h / 2 - h / 2)));
    const nextOp = { ...cropOperationFromRectV1(source, { x, y, w, h }, aw, ah),
      ...cropOutputForV1({ w, h }, currentCrop) };
    const nextIsFull = nextOp.leftPixels === 0 && nextOp.topPixels === 0 && nextOp.rightPixels === 0 && nextOp.bottomPixels === 0;
    return { operation: nextOp, support: 'executable', ...(nextIsFull && outputSquarePixels === 0 ? { remove: true } : {}) };
  }

  if (outputSquarePixels > 0 && currentCrop) return { operation: currentCrop, support: 'executable' };

  // Already at maximum size for that aspect ratio (or a free side crop): relax the active crop insets outward
  // so "wider" / "less" visibly opens the frame rather than stalling or wiping out a two-side cut.
  const relax = intent.scale === 'small' ? 0.65 : intent.scale === 'large' ? 0.25 : 0.5;
  const left = Math.floor(cur.x * relax);
  const right = Math.floor((source.width - cur.x - cur.w) * relax);
  const top = Math.floor(cur.y * relax);
  const bottom = Math.floor((source.height - cur.y - cur.h) * relax);
  const w = Math.max(1, source.width - left - right);
  const h = Math.max(1, source.height - top - bottom);
  const reduced = reduceAspectRatioV1(w, h);
  const baseOp = cropOperationFromRectV1(source, { x: left, y: top, w, h }, reduced.aspectWidth, reduced.aspectHeight);
  const nextOp = isSideCrop ? { ...baseOp, aspectWidth: 0, aspectHeight: 0 } : baseOp;
  const nextIsFull = nextOp.leftPixels === 0 && nextOp.topPixels === 0 && nextOp.rightPixels === 0 && nextOp.bottomPixels === 0;
  return { operation: nextOp, support: 'executable', ...(nextIsFull ? { remove: true } : {}) };
}

export function readStraightenIntentV1(wording: string): StraightenIntentV1 | null {
  const text = cleanClause(wording);
  if (!text) return null;

  const explicit = /^(?:(straighten|level|tilt|rotate)(?: (?:it|this|that|the (?:photo|image|picture|horizon)))?(?: by)?)\s+([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*(?:°|deg(?:rees?)?)?$/u.exec(text);
  if (explicit) {
    const verb = explicit[1]!;
    const degrees = Number(explicit[2]);
    if (!Number.isFinite(degrees)) return null;
    // Leave 90/180/270 degree turns to the editor's cardinal rotation commands.
    if (verb === 'rotate' && Math.abs(degrees) >= 45) return null;
    if (Math.abs(degrees) > 45) return null;
    return { kind: 'explicit', angleMillidegrees: Math.round(degrees * 1000) };
  }

  if (/^(?:straighten(?: (?:it|this|that|the (?:photo|image|picture|horizon|lines)))?|level(?: (?:it|this|that|the (?:photo|image|picture|horizon)))?|fix (?:the )?(?:horizon|tilt)|make (?:it|the (?:photo|image|horizon)) (?:straight|level)|(?:(?:it(?:'s| is)|the (?:photo|image|horizon) is) )?(?:crooked|tilted)(?: horizon)?)$/u.test(text)) {
    return { kind: 'auto' };
  }
  // Leaning walls, buildings, verticals, and perspective wording all use the same turn-and-tip auto-level.
  if (
    /^(?:fix|correct|straighten|adjust|undo|reduce) (?:(?:the|this|that|vertical|camera|wide[- ]angle) )*(?:perspective|keyston(?:e|ing))(?: distortion)?$/u.test(text)
    || /^(?:straighten|align|level) (?:(?:the|this|that|these|those|my) )?(?:(?:vertical|falling|leaning|tilted|slanted|crooked) )?(?:lines|edges|walls?|buildings?|houses?|towers?|pillars?|columns?|doorways?|verticals)(?: (?:up|out))?$/u.test(text)
    || /^(?:fix|correct) (?:(?:the|this|that|these|those|my) )?(?:(?:vertical|falling|leaning|tilted|slanted|crooked) (?:lines|edges|walls?|buildings?|houses?|towers?|pillars?|columns?|doorways?|verticals)|verticals)$/u.test(text)
    || /^(?:make|set|stand) (?:(?:the|this|that|these|those|my) )?(?:(?:vertical|falling|leaning|tilted|slanted|crooked) )?(?:lines|edges|walls?|buildings?|houses?|towers?|pillars?|columns?|doorways?|verticals) (?:stand )?(?:straight|upright|vertical|plumb|level)$/u.test(text)
    || /^(?:(?:the|this|that|these|those|my) )?(?:(?:vertical|falling) )?(?:lines|walls?|buildings?|houses?|towers?|pillars?|columns?|doorways?|verticals) (?:(?:is|are|looks?|seems?) (?:(?:a (?:bit|little|touch|tad)|slightly|kinda|kind of|sort of|so|really|very|pretty|quite|too) )?(?:leaning|tilted|slanted|crooked|skewed|falling(?: in| inward| back| backwards?)?|not straight|not upright|not vertical)|(?:leans?|slants?|tilts?))(?: (?:a (?:bit|little|touch|tad)|slightly|in|inward|outward|back|backwards?|to the (?:left|right)))*$/u.test(text)
  ) {
    return { kind: 'auto' };
  }
  return null;
}

export function isStraightenRequestV1(text: string): boolean {
  const clauses = text.split(/\s+(?:and|with|plus|but|then)\s+|[;,\n]+/iu).map(part => part.trim()).filter(Boolean);
  return clauses.length > 0 && clauses.some(clause => readStraightenIntentV1(clause) !== null);
}

export function stepStraightenFollowUpV1(
  followKind: 'undo' | 'half' | 'double' | 'more' | 'less' | 'much-more' | 'much-less',
  beforeMillidegrees: number,
  deltaMillidegrees: number,
  currentMillidegrees: number,
): number {
  const clamp = (value: number): number => {
    const rounded = Math.round(value);
    const bounded = Math.max(-45000, Math.min(45000, rounded));
    return Object.is(bounded, -0) ? 0 : bounded;
  };
  if (followKind === 'undo') return clamp(beforeMillidegrees);
  if (followKind === 'half') return clamp(beforeMillidegrees + deltaMillidegrees / 2);
  if (followKind === 'double') return clamp(beforeMillidegrees + deltaMillidegrees * 2);
  const sign = Math.sign(deltaMillidegrees) || Math.sign(currentMillidegrees) || 1;
  const step = CREATIVE_ASSIGNMENT_STRAIGHTEN_STEP_MILLIDEGREES_V1;
  if (followKind === 'more') return clamp(currentMillidegrees + sign * step);
  if (followKind === 'much-more') return clamp(currentMillidegrees + sign * step * 2);
  if (followKind === 'less') return clamp(currentMillidegrees - sign * step);
  return clamp(currentMillidegrees - sign * step * 2);
}

export function readDenoiseIntentV1(wording: string): DenoiseIntentV1 | null {
  const text = cleanClause(wording);
  if (!text) return null;

  const pctMatch = /([+-]?(?:\d+(?:\.\d+)?|\.\d+))\s*%$/u.exec(text);
  let explicitPermille: number | null = null;
  let outOfRange = false;
  const body = pctMatch ? text.slice(0, pctMatch.index).trim().replace(/\b(?:by|to|at)$/u, '').trim() : text;
  if (pctMatch) {
    const pct = Number(pctMatch[1]);
    if (!Number.isFinite(pct) || pct < 0 || pct > 100) outOfRange = true;
    else explicitPermille = Math.round(pct * 10);
  }

  const small = /\b(?:a (?:bit|little|touch|tad)|slightly|subtle|subtly|gently|light)\b/u.test(body);
  const large = /\b(?:much|way|a lot|heavy|heavily|strong|strongly|aggressive|aggressively)\b/u.test(body);
  const scale: DenoiseIntentV1['scale'] = large ? 'large' : small ? 'small' : 'normal';

  if (/^(?:(?:a (?:bit|little|touch|tad) |slightly |much )?less noise reduction|reduce noise reduction)$/u.test(body)) {
    return { direction: -1, scale, explicitPermille, outOfRange, fromGrainWording: false };
  }
  if (/^(?:(?:a (?:bit|little|touch|tad) |slightly |much )?more noise reduction)$/u.test(body)) {
    return { direction: 1, scale, explicitPermille, outOfRange, fromGrainWording: false };
  }

  const noiseReduction = /^(?:(?:(?:a (?:bit|little|touch|tad)|slightly|much|way|a lot|strong|heavy|subtle|gently)\s+)*(?:reduce|remove|less|lower|decrease|fix|clean|clean up|smooth|smooth out|tame|soften)(?: (?:the|some|high[- ]iso|color|colour|luminance|digital))? noise|(?:(?:a (?:bit|little|touch|tad)|slightly|much|way|a lot|strong|heavy|subtle|gently)\s+)*(?:de-?noise|noise reduction)(?: (?:it|this|that|the (?:photo|image|picture)))?|(?:(?:it(?:'s| is)|the (?:photo|image|picture) is)\s+)?(?:(?:a (?:bit|little|touch|tad)|way|much|very|really|too)\s+)*(?:too noisy|less noisy))$/u.test(body);
  if (noiseReduction) {
    return { direction: 1, scale, explicitPermille, outOfRange, fromGrainWording: false };
  }

  const grainReduction = /^(?:(?:(?:a (?:bit|little|touch|tad)|slightly|much|way|a lot)\s+)*(?:reduce|remove|less|lower|decrease|fix|clean|clean up|smooth|smooth out)(?: (?:the|some))? grain|de-?grain(?: (?:it|this|that|the (?:photo|image|picture)))?|(?:(?:it(?:'s| is)|the (?:photo|image|picture) is)\s+)?(?:(?:a (?:bit|little|touch|tad)|way|much|very|really)\s+)*(?:too grainy|less grainy)|(?:a (?:bit|little|touch|tad)|slightly) less grainy)$/u.test(body);
  if (grainReduction) {
    return { direction: 1, scale, explicitPermille, outOfRange, fromGrainWording: true };
  }

  return null;
}

export function applyDenoiseIntentV1(
  intent: DenoiseIntentV1,
  currentPermille: number,
): DenoiseOperationValueV1 | 'needs-clarification' {
  if (intent.outOfRange) return 'needs-clarification';
  if (intent.explicitPermille !== null) {
    return Object.freeze({ kind: 'denoise', denoisePermille: Math.max(0, Math.min(1000, intent.explicitPermille)) });
  }
  const step = intent.scale === 'small' ? 200 : intent.scale === 'large' ? 850 : 500;
  if (intent.direction < 0) {
    const delta = intent.scale === 'small' ? 150 : 250;
    return Object.freeze({ kind: 'denoise', denoisePermille: Math.max(0, currentPermille - delta) });
  }
  const next = currentPermille > 0
    ? Math.min(1000, currentPermille + (intent.scale === 'small' ? 150 : intent.scale === 'large' ? 400 : 250))
    : step;
  return Object.freeze({ kind: 'denoise', denoisePermille: next });
}

export function findWholePhotoCropV1(graph: CreativeAssignmentGraphV1): CropOperationValueV1 | null {
  const found = graph.operations.find(
    (op): op is CropOperationValueV1 & { instanceId: string; scope: CreativeAssignmentScopeV1 } =>
      op.kind === 'crop' && op.scope.kind === 'whole-photo',
  );
  if (!found) return null;
  const { instanceId: _id, scope: _scope, ...value } = found;
  return value;
}

export function formatStraightenDegreesV1(angleMillidegrees: number): string {
  const degrees = angleMillidegrees / 1000;
  const sign = degrees > 0 ? '+' : degrees < 0 ? '−' : '';
  const formatted = Math.abs(degrees).toFixed(2).replace(/0$/u, '').replace(/\.0$/u, '');
  return `${sign}${formatted}°`;
}


/** The document geometry path treats crop and straightening as one frame transform. */
export function orderedCreativeAssignmentFrameV1(graph: CreativeAssignmentGraphV1): boolean {
  return graph.operationOrder === 'request'
    && graph.operations.some(op => op.kind === 'crop' && (op.leftPixels || op.topPixels || op.rightPixels || op.bottomPixels || op.outputHeightPixels)
      || op.kind === 'straighten' && (op.angleMillidegrees !== 0 || (op.tipMillidegrees ?? 0) !== 0))
    && graph.operations.some(op => op.kind !== 'crop' && op.kind !== 'straighten');
}

/**
 * The crop frame Ask draws over a draft, or null when the draft is already the photo Keep makes. This one answer
 * decides both what the draft shows and whether a frame is drawn on it, so the two cannot disagree: a frame and looks
 * kept in the order asked (`orderedCreativeAssignmentFrameV1`) are shown cropped and turned as Keep makes them, with no
 * frame; any other crop is shown on the whole photo, turned if it is turned, with this frame over it.
 */
export function creativeAssignmentDraftCropFrameV1(graph: CreativeAssignmentGraphV1): CropOperationValueV1 | null {
  return orderedCreativeAssignmentFrameV1(graph) ? null : findWholePhotoCropV1(graph);
}

/**
 * A look asked for while a crop or turn draft is open, or a crop or turn asked for while a look draft is open, is
 * the compound that both said in one message make: it keeps the order they were asked in. Sorted by kind instead, the
 * look would lie on the old frame, where a crop lays a vignette out again and a turn cannot carry the product-only
 * mask a light background gives a look, so the draft was refused. `before` is the draft the request was sent to;
 * with no operation of it left, the request alone decided the order.
 */
export function creativeAssignmentFrameFollowUpV1(graph: CreativeAssignmentGraphV1, before: CreativeAssignmentGraphV1): CreativeAssignmentGraphV1 {
  if (graph.operationOrder === 'request') return graph;
  const asked = new Map(before.operations.map((operation, index) => [operation.instanceId, index]));
  const earlier = graph.operations.filter(operation => asked.has(operation.instanceId));
  const ordered: CreativeAssignmentGraphV1 = { ...graph, operationOrder: 'request',
    operations: [...earlier.sort((a, b) => asked.get(a.instanceId)! - asked.get(b.instanceId)!),
      ...graph.operations.filter(operation => !asked.has(operation.instanceId))] };
  return earlier.length > 0 && earlier.length < graph.operations.length && orderedCreativeAssignmentFrameV1(ordered) ? ordered : graph;
}
