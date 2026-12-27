import { HAND_FAULTS, HAND_LIGHTS, type HandFault, type HandSeen } from './contract';
import { shrunk } from './patch';
import { findFeet } from './placesFoot';
import { findStains, type OfferedPlace } from './placesStain';
import { findGlares } from './softLight';
import type { HandPhoto, HandPoint } from './snapPath';

/**
 * The app looks through the whole photo for what a wish could mean, and offers it as numbered places. A small model sees
 * that a shirt has a stain, but its points lie beside it; a number it can say. What was picked becomes an ordinary stroke
 * with its outline and its amount before it is played, so the stroke that is kept says exactly what was done.
 */
type Raw = Readonly<Record<string, unknown>>;
export type PickedAnswer = { readonly stroke: Raw; readonly told: string } | { readonly wrong: string };
/** The app's own face finder, wherever it runs: beside the page or in a program without a window. */
export type FaceFinder = (photo: HandPhoto) => Promise<readonly OfferedPlace[]>;

/** Longer side of the picture that is looked through, and the most places that are offered. */
const LOOKED = 1000, MOST = 9;

/** The surest places for `what`, in pixels of the photo and in the order one reads: from the top, and from the left within a row. */
export async function offerPlaces(photo: HandPhoto, what: HandFault, faces: FaceFinder): Promise<OfferedPlace[]> {
  const k = Math.max(1, Math.max(photo.width, photo.height) / LOOKED), small = shrunk(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, k), kx = photo.width / small.width, ky = photo.height / small.height;
  const found = what === 'stain' ? findStains(small) : what === 'glare' ? findGlares(small) : what === 'missing shadow' ? findFeet(small) : await faces(small);
  const first = [...found].sort((a, b) => b.score - a.score).slice(0, MOST).map((one) => ({ ...one, soft: one.soft * kx, outline: one.outline.map((p) => ({ x: p.x * kx, y: p.y * ky })) }));
  const row = (one: OfferedPlace) => Math.round(middleOf(one.outline, photo).y / photo.height * 6);
  return first.sort((a, b) => row(a) - row(b) || middleOf(a.outline, photo).x - middleOf(b.outline, photo).x);
}

/** The middle of what a person sees of a place: a glare may reach far out of the photo. */
export function middleOf(outline: readonly HandPoint[], { width, height }: { readonly width: number; readonly height: number }): HandPoint {
  const xs = outline.map((p) => Math.min(width, Math.max(0, p.x))), ys = outline.map((p) => Math.min(height, Math.max(0, p.y)));
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

const GROWS = { larger: 1.15, smaller: 0.87 } as const;

/** The stroke that mends the place with the number `pick`; `size` corrects its outline once found too small or too large. */
export function strokePicked(places: readonly OfferedPlace[], raw: Raw, { width, height }: { readonly width: number; readonly height: number }): PickedAnswer {
  const what = HAND_FAULTS.find((name) => name === raw.what), size = raw.size === undefined ? undefined : Object.hasOwn(GROWS, raw.size as string) ? raw.size as keyof typeof GROWS : null;
  if (!what) return { wrong: `"what" is one of ${HAND_FAULTS.join(', ')}.` };
  if (size === null) return { wrong: '"size" is "larger" or "smaller", for an outline that was off.' };
  if (!places.length) return { wrong: `The app found no ${what} in this photo. Outline the place yourself.` };
  const place = Number.isInteger(raw.pick) ? places[raw.pick as number - 1] : undefined;
  if (!place) return { wrong: `"pick" is the number of a place in the picture, 1 to ${places.length}.` };
  if (raw.lightFrom !== undefined && (what !== 'missing shadow' || !HAND_LIGHTS.some((name) => name === raw.lightFrom))) return { wrong: `"lightFrom" is one of ${HAND_LIGHTS.join(', ')}, for a missing shadow.` };
  const by = size ? GROWS[size] : 1, middle = { x: place.outline.reduce((sum, p) => sum + p.x, 0) / place.outline.length, y: place.outline.reduce((sum, p) => sum + p.y, 0) / place.outline.length }, inside = (v: number, long: number) => Math.round(Math.min(1.49 * long, Math.max(-0.49 * long, v)) * 10) / 10;
  const path = place.outline.map((p) => [inside(middle.x + (p.x - middle.x) * by, width), inside(middle.y + (p.y - middle.y) * (what === 'missing shadow' ? 1 : by), height)] as const), seen: HandSeen = { box: [0, 0, width, height], size: [width, height] };
  const stops = Math.round((place.stops ?? 1) * 100) / 100, soft = Math.min(2000, Math.round(place.soft));
  switch (what) {
    case 'stain': return { stroke: { seen, tool: 'lighten', area: true, even: true, corners: true, hold: 'none', soft, path }, told: `Place ${raw.pick}: light and color come from the ring around it.` };
    case 'missing shadow': return { stroke: { seen, tool: 'darken', lightFrom: raw.lightFrom ?? 'above', path }, told: `Place ${raw.pick}: the shadow falls from the foot of the thing.` };
    case 'glare': return { stroke: { seen, tool: 'darken', area: true, keep: 'white', hold: 'none', amount: stops, soft, path }, told: `Place ${raw.pick}: ${stops} stops of light too much, measured across its rim.` };
    case 'dark face': return { stroke: { seen, tool: 'lighten', area: true, hold: 'none', amount: stops, soft, path }, told: `Place ${raw.pick}: ${stops} stops of light were missing, measured across its rim.` };
  }
}
