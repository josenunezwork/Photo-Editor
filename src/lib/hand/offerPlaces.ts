import type { HandFault } from './contract';
import { shrunk } from './patch';
import { LOOKED, middleOf } from './pickPlace';
import { findFeet } from './placesFoot';
import { findGray } from './placesGray';
import { findThinLines } from './placesLine';
import { findStains, SURE_STAIN, type OfferedPlace } from './placesStain';
import type { HandPhoto } from './snapPath';

/**
 * The app looks through the whole photo for what a wish could mean, and offers it as numbered places. A small model sees
 * that a shirt has a stain, but its points lie beside it; a number it can say. What was picked becomes an ordinary stroke
 * with its outline and its amount before it is played, so the stroke that is kept says exactly what was done.
 */

/** The app's own face finder, wherever it runs: beside the page or in a program without a window. */
export type FaceFinder = (photo: HandPhoto) => Promise<readonly OfferedPlace[]>;

/** The most places that are offered: with more, one cannot be told from the next. */
const MOST = 6;
/** A stain, a gray place or a line the app is not sure of gets no number: too little, or far less than the best one. The stain floor is capped so one strong stain does not hide a clear fainter stain beside it. */
const SURE_GRAY = 0.15, NEAR_BEST = 0.35, NEAR_STAIN = 0.12, STAIN_FLOOR_CAP = 0.58;

/** The surest places for `what`, in pixels of the photo: stains surest first so the plain stain is #1; every other kind in reading order. */
export async function offerPlaces(photo: HandPhoto, what: HandFault, faces: FaceFinder): Promise<OfferedPlace[]> {
  const k = Math.max(1, Math.max(photo.width, photo.height) / LOOKED), small = shrunk(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, k), kx = photo.width / small.width, ky = photo.height / small.height;
  const found = what === 'stain' ? findStains(small) : what === 'missing shadow' ? findFeet(small) : what === 'lost color' ? findGray(small) : what === 'thin line' ? findThinLines(small) : await faces(small);
  const best = Math.max(0, ...found.map((one) => one.score)), least = what === 'lost color' ? Math.max(SURE_GRAY, NEAR_BEST * best) : what === 'stain' ? Math.max(SURE_STAIN, Math.min(STAIN_FLOOR_CAP, NEAR_STAIN * best)) : what === 'thin line' ? NEAR_BEST * best : 0;
  const first = found.filter((one) => one.score >= least).sort((a, b) => b.score - a.score).slice(0, MOST).map((one) => ({ ...one, soft: one.soft * kx, outline: one.outline.map((p) => ({ x: p.x * kx, y: p.y * ky })) }));
  if (what === 'stain') return first;
  const row = (one: OfferedPlace) => Math.round(middleOf(one.outline, photo).y / photo.height * 6);
  return first.sort((a, b) => row(a) - row(b) || middleOf(a.outline, photo).x - middleOf(b.outline, photo).x);
}
