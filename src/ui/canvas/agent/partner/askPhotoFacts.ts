import { analyseLightBackground } from '@/lib/automation/agent/creativePartner/lightBackground';

/** What the starter thumbnails' own small copy of the photo shows about it. Read on this device; never stored or sent. */
export interface AskPhotoFacts {
  /** A cutout: clear pixels around solid ones, not a stray clear pixel or an evenly faded layer. */
  readonly transparent: boolean;
  /** Nothing painted yet (for example a new blank canvas): photo edits would have nothing to change. */
  readonly empty?: boolean;
  /** The backdrop at the photo's edges: already white, another plain light tone, or neither. */
  readonly backdrop: 'white' | 'light' | null;
}

/** Every channel of the backdrop's mean at or above this reads as white; JPEG noise keeps a white sweep just under 255. */
const WHITE_BACKDROP_MIN = 250;
/** A backdrop may pass on three edges, so a white wall above a table would; nearly the whole border must be white. */
const WHITE_BACKDROP_BORDER = 0.9;
const CUTOUT_MIN_SHARE = 0.01;

export function readAskPhotoFacts(photo: Readonly<{ width: number; height: number; data: Uint8Array }>): AskPhotoFacts {
  let clear = 0;
  let solid = 0;
  let nonClear = 0;
  for (let offset = 3; offset < photo.data.length; offset += 4) {
    const alpha = photo.data[offset]!;
    if (alpha === 0) clear += 1;
    else {
      if (alpha >= 8) nonClear += 1;
      if (alpha >= 240) solid += 1;
    }
  }
  if (nonClear === 0) return { transparent: false, empty: true, backdrop: null };
  const least = photo.width * photo.height * CUTOUT_MIN_SHARE;
  if (clear > 0 && clear >= least && solid >= least) return { transparent: true, backdrop: null };
  const light = analyseLightBackground(photo);
  const white = light !== null && light.borderFraction >= WHITE_BACKDROP_BORDER && light.rgb.every(channel => channel >= WHITE_BACKDROP_MIN);
  return { transparent: false, backdrop: white ? 'white' : light ? 'light' : null };
}

/**
 * Whether an edit put solid colour where the photo was clear, as a white background on a cutout does. The visible-change
 * test weighs each pixel by its lower alpha, so it reads that fill as no change at all.
 */
export function fillsClearPixels(before: Uint8Array, after: Uint8Array): boolean {
  let filled = 0;
  for (let offset = 3; offset < before.length; offset += 4) if (after[offset]! - before[offset]! >= 128) filled += 1;
  return filled >= before.length / 4 * CUTOUT_MIN_SHARE && filled > 0;
}
