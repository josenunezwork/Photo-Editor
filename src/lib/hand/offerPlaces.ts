import type { HandFault } from './contract';
import { lightSeen } from './lightSeen';
import { shrunk } from './patch';
import { middleOf } from './pickPlace';
import { findFeet } from './placesFoot';
import { findGray } from './placesGray';
import { findStains, type OfferedPlace } from './placesStain';
import type { HandPhoto } from './snapPath';

/**
 * The app looks through the whole photo for what a wish could mean, and offers it as numbered places. A small model sees
 * that a shirt has a stain, but its points lie beside it; a number it can say. What was picked becomes an ordinary stroke
 * with its outline and its amount before it is played, so the stroke that is kept says exactly what was done.
 */

/** The app's own face finder, wherever it runs: beside the page or in a program without a window. */
export type FaceFinder = (photo: HandPhoto) => Promise<readonly OfferedPlace[]>;

/** Longer side of the picture that is looked through, and the most places that are offered: with more, one cannot be told from the next. */
const LOOKED = 1000, MOST = 6;
/** What the app is far less sure of than of the best place gets no number: it only stands in the way. */
const NEAR_BEST: Readonly<Partial<Record<HandFault, number>>> = { 'lost color': 0.35 };

/** The surest places for `what`, in pixels of the photo and in the order one reads: from the top, and from the left within a row. */
export async function offerPlaces(photo: HandPhoto, what: HandFault, faces: FaceFinder): Promise<OfferedPlace[]> {
  const k = Math.max(1, Math.max(photo.width, photo.height) / LOOKED), small = shrunk(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, k), kx = photo.width / small.width, ky = photo.height / small.height;
  const found = what === 'stain' ? findStains(small) : what === 'missing shadow' ? findFeet(small).map((one) => ({ ...one, lightFrom: lightSeen(small, one.outline) })) : what === 'lost color' ? findGray(small) : await faces(small);
  const least = (NEAR_BEST[what] ?? 0) * Math.max(0, ...found.map((one) => one.score));
  const first = found.filter((one) => one.score >= least).sort((a, b) => b.score - a.score).slice(0, MOST).map((one) => ({ ...one, soft: one.soft * kx, outline: one.outline.map((p) => ({ x: p.x * kx, y: p.y * ky })) }));
  const row = (one: OfferedPlace) => Math.round(middleOf(one.outline, photo).y / photo.height * 6);
  return first.sort((a, b) => row(a) - row(b) || middleOf(a.outline, photo).x - middleOf(b.outline, photo).x);
}
