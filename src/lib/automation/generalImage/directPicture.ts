import type { GeneralImageAsset } from './types';

/**
 * A direct picture: one press of Send makes one call with the person's own words and their photo, with no planner before
 * it, and only what the reply changed is laid into the photo (`laidInReply.ts`). ADR draft-quickedit.
 */

/** `with-send`: the press of Send takes the whole photo, as the card says above it. `own-click`: only a press named for it does. */
export type DirectPictureWholePhoto = 'with-send' | 'own-click';
/** The one line that decides it, for the card, the run and the engine. */
export const DIRECT_PICTURE_WHOLE_PHOTO: DirectPictureWholePhoto = 'with-send';

/** What leaves the device: the photo as it is open, or only the part around the person's mark. */
export type DirectPictureShare = 'whole-photo' | 'marked-part';
/** Which press it was. A press of Send takes the whole photo only while the rule above says so. */
export type DirectPicturePress = 'send' | 'whole-photo-button';

/** The one check of a yes: `rule` is a parameter so that both settings stay tested. */
export function directPicturePressCovers(press: DirectPicturePress, share: DirectPictureShare, rule: DirectPictureWholePhoto = DIRECT_PICTURE_WHOLE_PHOTO): boolean {
  return share === 'marked-part' || press === 'whole-photo-button' || rule === 'with-send';
}

/** One press by the person. `directPicturePress.ts` alone makes one, in the press's own handler, and it is good for one call. */
export interface DirectPicturePressed { readonly press: DirectPicturePress }

/** The box of the photo that was cut out for `marked-part`, and the photo's own size. */
export interface DirectPicturePart {
  readonly box: Readonly<{ x: number; y: number; width: number; height: number }>;
  readonly photo: Readonly<{ width: number; height: number }>;
}

/** What a task started by such a press carries. The words are the person's own, without anything Ask adds for the planner. */
export interface DirectPictureTurn {
  readonly pressed: DirectPicturePressed;
  readonly share: DirectPictureShare;
  /** What the capture cut out. The run sends no `marked-part` without one that is less than the photo (`isPartOfPhoto`). */
  readonly part: DirectPicturePart | null;
  readonly words: string;
  /** Where the picture may change, by alpha on the photo's working grid; null: anywhere. */
  readonly mark: GeneralImageAsset | null;
  /** The mark points at one thing, to take out or to put there, instead of bounding the change. */
  readonly markPoints: boolean;
}

/** No picture came: what that means for what stands beside the line that says why. */
export interface DirectPictureNone {
  /** Nothing left the device, so the turn names nobody who got the photo. */
  readonly unsent: boolean;
  /** The engine's own limit, its key or its account at Google is in the way. The planner needs the same, so its way is not offered. */
  readonly blocked: boolean;
}

/** The only recipient of a direct picture. */
export const DIRECT_PICTURE_SERVICE = Object.freeze({ provider: 'gemini', model: 'gemini-nano-banana-3' });
export const isDirectPictureService = (service: Readonly<{ provider: string; model: string }> | null | undefined): boolean =>
  service?.provider === DIRECT_PICTURE_SERVICE.provider && service.model === DIRECT_PICTURE_SERVICE.model;

/** The engine offers the two direct-picture routes. An older engine does not, and then no card offers the picture. */
export const DIRECT_PICTURE_HEADER = 'X-Gimpshop-Direct-Picture';
export const DIRECT_PICTURE_FEATURE = 'general-image-direct-picture-v1';

/** What a 2K picture of one photo and one sentence really cost, about 5.5 cents in each measured call. */
export const DIRECT_PICTURE_TYPICAL_MICROS = 55_000;

/**
 * Where a mark lies: the part of the picture in a word, and one point on it as shares of 1000 from the top left, the way
 * the model itself names points. Never a box: that reads as leave to change everything inside it.
 */
export interface DirectPictureMarkPlace { readonly part: string; readonly y: number; readonly x: number }

/** With a mark the words alone do not say where, so its place follows them. The mark itself is never sent. */
export function directPictureWords(words: string, place: DirectPictureMarkPlace | null, share: DirectPictureShare): string {
  const asked = words.trim();
  if (place === null) return asked;
  const about = `about the point [${place.y}, ${place.x}], given as [y, x] normalized to 0-1000, in the ${place.part}`;
  return share === 'marked-part' ? `${asked}\n(This is a part of a larger photo. It is ${about} of it.)` : `${asked}\n(This is ${about} of the picture.)`;
}

/**
 * Millionths of a dollar per token, from the reviewed row in `scripts/generalImageWorker/imagePrices.ts`; a test holds the
 * two level. The model takes no limit for its answer, so its own limit of 65,536 tokens is held back in full.
 */
const HOLD = Object.freeze({
  input: 1.5, textOutput: 7.5, picture2K: 50_400, answerTokens: 65_536,
  /** The largest 2K canvas is 12 tiles of 768 px at 258 tokens; the whole input is counted twice. */
  pictureTokens: 12 * 258, framingTokens: 512, placeTokens: 160,
});

/** The most one direct picture with these words may cost, in whole cents: what its call sets aside until the bill is in. */
export function directPictureHoldMicros(words: string): number {
  // A token is at least one byte of text.
  const wordTokens = new TextEncoder().encode(words.trim()).length + HOLD.placeTokens;
  const most = 2 * (HOLD.pictureTokens + HOLD.framingTokens + wordTokens) * HOLD.input + HOLD.picture2K + HOLD.answerTokens * HOLD.textOutput;
  return Math.ceil(most / 10_000) * 10_000;
}
