import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentSubjectBoundsV1 } from '@/lib/automation/agent/creativePartner/geometryAndNoise';
import { readCreativeAssignmentAreaPrivacyWordsV1 } from './areaPrivacyWords';

/** Words that ask a blur to hide what is under it: a face, a plate, a number, a name. */
const PRIVACY_BLUR_RE = /\b(?:faces?|heads?|people|persons?|(?:licen[cs]e |number )?plates?|numbers?|names?|addresses|address|e-?mails?|phone|signatures?|ids?|identity|private|privacy|hide|unreadable|unrecogni[sz]able|anonymi[sz]e)\b/u;
const LARGE_BLUR_RE = /\b(?:a lot|lots|much|heavily|heavy|really|very|fully|completely|totally|way)\b/u;

/**
 * The first blur of a marked area, in milli-pixels, sized to the photo rather than the whole-photo 1.5 px step that
 * is invisible on a product and useless on a face. The mask's own bounds never reach the interpreter, so the photo's
 * short edge stands in. Only the word blur asks for it: an everyday blur is 0.6 % of that edge (at least 6 px), “a
 * lot” doubles it and “a bit” halves it; a blur that should hide something is the 24 px ceiling. Every value stays
 * inside the native 24 px range. (“Hide”, “censor” and “pixelate” are a pixelation, not a blur: `areaPixelateBlockPixelsV1`.)
 */
export function areaBlurMilliPixelsV1(text: string, source: Readonly<{ width: number; height: number }>,
  flags: Readonly<{ small: boolean; large: boolean }>): number | null {
  const shortEdge = Math.min(source.width, source.height);
  // “Soften the skin” is a gentle smoothing, not a blur that should be seen: it keeps the 1.5 px step.
  if (!Number.isFinite(shortEdge) || shortEdge <= 0 || !/\b(?:blur|blurry|blurrier|blurred)\b/u.test(text)) return null;
  // A blur that should hide something is the strongest the native blur takes. Local blur values are in units of a
  // 1500 px long edge and scale with the photo, so 24 is about 1.6 % of the long edge on every photo; on a 1200 × 900
  // photo the 2 % rule gave 18 units (14 real px) and a 190 px wide face still showed its eyes and mouth.
  if (PRIVACY_BLUR_RE.test(text)) return 24_000;
  const base = Math.max(6_000, shortEdge * 6);
  const scale = flags.small ? 0.5 : flags.large || LARGE_BLUR_RE.test(text) ? 2 : 1;
  return Math.min(24_000, Math.round(base * scale));
}

/** “Pixelate”, “pixelize it”, “mosaic this”: what the privacy words of a marked area are rewritten to, and typed as is. */
export const AREA_PIXELATE_RE = /^(?:pixel(?:l)?ate|pixeli[sz]e|mosaic)(?: (?:it|this|that|(?:the|this) (?:area|part|selection|marked area|selected area)))?$/u;

const AREA_THING = String.raw`(?:it|this|that|(?:the|this|that) (?:marked area|selected area|(?!(?:layers?|photo|image|picture|document|canvas|whole|rest|shadows?|blacks?|whites?|highlights?|mids|midtones?|darks?|lights?|tones?|levels?|colou?rs?|contrast|exposure|brightness|saturation)\b)[a-z]+))`;
const OWN_LAYER = String.raw`(?:(?:its|their) own|a new|a separate|another|new|separate|a) layer`;
/** “Lift this”, “put this on its own layer”, “cut this out onto a layer”: the marked area moves to a new layer. */
const AREA_LIFT_RE = new RegExp(String.raw`^(?:lift ${AREA_THING}(?: out)?(?: (?:on)?to ${OWN_LAYER})?|(?:put|move|place|separate) ${AREA_THING} (?:on|onto|to|into) ${OWN_LAYER}|cut ${AREA_THING}(?: out)? (?:on|onto|to|into) ${OWN_LAYER}|cut out ${AREA_THING} (?:on|onto|to|into) ${OWN_LAYER}|layer via cut)$`, 'u');
/** “Duplicate this”, “copy this to a new layer”: a copy of the marked area on a new layer. */
const AREA_COPY_RE = new RegExp(String.raw`^(?:duplicate ${AREA_THING}(?: (?:on|onto|to|into) ${OWN_LAYER})?|copy ${AREA_THING} (?:on|onto|to|into) ${OWN_LAYER}|(?:make|put) a copy(?: of ${AREA_THING})?(?: (?:on|onto|to|into) ${OWN_LAYER})?|layer via copy)$`, 'u');
/** Whether words ask for the marked area on its own layer: 'lift' clears it from the photo layer, 'copy' leaves it. */
export function readCreativeAssignmentLayerFromAreaV1(wording: string): 'lift' | 'copy' | null {
  const text = stripConversationalEdgesV1(wording).toLowerCase().replace(/[.!]+$/u, '').replace(/\s+/gu, ' ').trim();
  return AREA_LIFT_RE.test(text) ? 'lift' : AREA_COPY_RE.test(text) ? 'copy' : null;
}

/** Whether words ask to pixelate a marked area, so the host measures the mark's bounds only for these and “crop to this”. */
export function readsCreativeAssignmentAreaPixelateV1(wording: string): boolean {
  return readCreativeAssignmentAreaPrivacyWordsV1(wording) !== null || AREA_PIXELATE_RE.test(stripConversationalEdgesV1(wording).replace(/[.!]+$/u, ''));
}

/**
 * Whether words ask a marked area to stop being readable: any pixelation, or a blur with the privacy words that
 * already size it to the ceiling (“blur the plate”, “blur it so it's unreadable”). The host then covers a Point
 * mark's whole extent instead of the colour it followed. A blur of the background behind something is not one.
 */
export function readsCreativeAssignmentAreaHideV1(wording: string): boolean {
  if (readsCreativeAssignmentAreaPixelateV1(wording)) return true;
  const text = wording.toLowerCase();
  return /\b(?:blur|blurry|blurred)\b/u.test(text) && PRIVACY_BLUR_RE.test(text) && !/\b(?:background|backdrop|behind)\b/u.test(text);
}

/**
 * The mosaic block, in source pixels, that hides a marked area: a sixth of the mark's short edge, so about six blocks
 * cross it whatever its size (a 190 px face gets 32 px blocks and shows no eyes or mouth), never finer than 1/250 of
 * the photo's short edge (at least 4 px) and never above the native Pixelize ceiling of 96 px. Without the mark's
 * bounds, a fortieth of the photo's short edge stands in.
 */
export function areaPixelateBlockPixelsV1(source: Readonly<{ width: number; height: number }>,
  bounds: CreativeAssignmentSubjectBoundsV1 | null | undefined): number {
  const photoShort = Math.min(source.width, source.height);
  const floor = Math.max(4, Math.round(photoShort / 250));
  const areaShort = bounds && Number.isFinite(bounds.width) && Number.isFinite(bounds.height) && bounds.width >= 1 && bounds.height >= 1
    ? Math.min(bounds.width, bounds.height) : null;
  const block = areaShort === null ? Math.round(photoShort / 40) : Math.max(Math.min(floor, Math.round(areaShort / 2)), Math.round(areaShort / 6));
  return Math.max(2, Math.min(96, Number.isFinite(block) ? block : 2));
}
