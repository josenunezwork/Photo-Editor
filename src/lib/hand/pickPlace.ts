import { HAND_FAULTS, HAND_LIGHTS, type HandFault, type HandSeen } from './contract';
import type { OfferedPlace } from './placesStain';
import type { HandPoint } from './snapPath';

/** From a number to a stroke. Apart from the finders in `offerPlaces.ts`, which only a worker or a program without a window loads. */
type Raw = Readonly<Record<string, unknown>>;
export type PickedAnswer = { readonly stroke: Raw; readonly told: string } | { readonly wrong: string };

/** What to do with the numbers, said beside the picture. */
export const pickWords = (what: HandFault): string => (what === 'glare' ? 'The places lie over each other: take ONE number, that of the line which goes around all that is washed out.' : 'Take the number of the right place.');
/** Two glares over each other would darken the same light twice. */
export const pickedTwice = (strokes: readonly unknown[]): string | null => (strokes.filter((one) => (one as Raw | null)?.what === 'glare').length > 1 ? 'Take one glare only: the places lie over each other, and one of them goes around all that is washed out.' : null);

/** The middle of what a person sees of a place: a glare may reach far out of the photo. */
export function middleOf(outline: readonly HandPoint[], { width, height }: { readonly width: number; readonly height: number }): HandPoint {
  const xs = outline.map((p) => Math.min(width, Math.max(0, p.x))), ys = outline.map((p) => Math.min(height, Math.max(0, p.y)));
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

const GROWS = { larger: 1.15, smaller: 0.87 } as const;

/** The stroke that mends the place with the number `pick`; `resize` corrects its outline once found too small or too large. */
export function strokePicked(places: readonly OfferedPlace[], raw: Raw, { width, height }: { readonly width: number; readonly height: number }): PickedAnswer {
  const what = HAND_FAULTS.find((name) => name === raw.what), resize = raw.resize === undefined ? undefined : Object.hasOwn(GROWS, raw.resize as string) ? raw.resize as keyof typeof GROWS : null;
  if (!what) return { wrong: `"what" is one of ${HAND_FAULTS.join(', ')}.` };
  if (resize === null) return { wrong: '"resize" is "larger" or "smaller", for an outline that was off.' };
  if (!places.length) return { wrong: `The app found no ${what} in this photo. Outline the place yourself.` };
  const place = Number.isInteger(raw.pick) ? places[raw.pick as number - 1] : undefined;
  if (!place) return { wrong: `"pick" is the number of a place in the picture, 1 to ${places.length}.` };
  if (raw.lightFrom !== undefined && (what !== 'missing shadow' || !HAND_LIGHTS.some((name) => name === raw.lightFrom))) return { wrong: `"lightFrom" is one of ${HAND_LIGHTS.join(', ')}, for a missing shadow.` };
  // The rim is measured halfway through it: a stain goes on a little beyond, and light that was let in near white comes back slower than it went.
  const by = (resize ? GROWS[resize] : 1) * (what === 'stain' ? 1.08 : 1), middle = { x: place.outline.reduce((sum, p) => sum + p.x, 0) / place.outline.length, y: place.outline.reduce((sum, p) => sum + p.y, 0) / place.outline.length }, inside = (v: number, long: number) => Math.round(Math.min(1.49 * long, Math.max(-0.49 * long, v)) * 10) / 10;
  const path = place.outline.map((p) => [inside(middle.x + (p.x - middle.x) * by, width), inside(middle.y + (p.y - middle.y) * (what === 'missing shadow' ? 1 : by), height)] as const), seen: HandSeen = { box: [0, 0, width, height], size: [width, height] };
  const stops = Math.round((place.stops ?? 1) * 100) / 100, soft = Math.min(2000, Math.round(place.soft));
  switch (what) {
    case 'stain': return { stroke: { seen, tool: 'lighten', area: true, even: true, corners: true, hold: 'none', soft, path }, told: `Place ${raw.pick}: light and color come from the ring around it.` };
    case 'missing shadow': return { stroke: { seen, tool: 'darken', lightFrom: raw.lightFrom ?? 'above', amount: 2.4, path }, told: `Place ${raw.pick}: the shadow falls from the foot of the thing, as strong as a real one: keep its strength.` };
    case 'glare': return { stroke: { seen, tool: 'darken', area: true, keep: 'white', hold: 'none', amount: Math.min(3, stops * 1.7), soft, path }, told: `Place ${raw.pick}: ${stops} stops of light too much, measured across its rim.` };
    case 'dark face': return { stroke: { seen, tool: 'lighten', area: true, hold: 'none', amount: stops, soft, path }, told: `Place ${raw.pick}: ${stops} stops of light were missing, measured across its rim.` };
  }
}
