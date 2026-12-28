import { HAND_FAULTS, HAND_LIGHTS, type HandFault, type HandSeen } from './contract';
import type { OfferedPlace } from './placesStain';
import type { HandPoint } from './snapPath';

/** From a number to a stroke. Apart from the finders in `offerPlaces.ts`, which only a worker or a program without a window loads. */
type Raw = Readonly<Record<string, unknown>>;
export type PickedAnswer = { readonly stroke: Raw; readonly told: string } | { readonly wrong: string };

/** The middle of what a person sees of a place: a face may reach out of the photo. */
export function middleOf(outline: readonly HandPoint[], { width, height }: { readonly width: number; readonly height: number }): HandPoint {
  const xs = outline.map((p) => Math.min(width, Math.max(0, p.x))), ys = outline.map((p) => Math.min(height, Math.max(0, p.y)));
  return { x: (Math.min(...xs) + Math.max(...xs)) / 2, y: (Math.min(...ys) + Math.max(...ys)) / 2 };
}

/** A shadow is drawn along the foot of a thing and a scratch along itself; every other place has an outline. */
export const isClosed = (what: HandFault): boolean => what !== 'missing shadow' && what !== 'thin line';

/** From this share of the photo on a gray place is a whole thing, which has to be told its color; a smaller one takes it from around it. */
const THING = 0.05;
/** The rim of a thing is measured a little inside it, as a share of the photo's longer side. */
const OUTWARD = 0.004;
/** A line fades out at its ends and is found a little short: it is healed this much farther, in pixels of the picture it was found in. */
const PAST = 22;
function pastEnds(path: readonly (readonly [number, number])[], by: number): readonly (readonly [number, number])[] {
  const beyond = (end: readonly [number, number], from: readonly [number, number]): readonly [number, number] => {
    const long = Math.hypot(end[0] - from[0], end[1] - from[1]) || 1;
    return [end[0] + (end[0] - from[0]) / long * by, end[1] + (end[1] - from[1]) / long * by];
  };
  const step = Math.min(4, path.length - 1);
  return path.length < 2 ? path : [beyond(path[0]!, path[step]!), ...path, beyond(path.at(-1)!, path.at(-1 - step)!)];
}
/** Longer side of the picture that places are looked for in. */
export const LOOKED = 1000;
const GROWS = { larger: 1.15, smaller: 0.87 } as const;

/** The stroke that mends the place with the number `pick`; `resize` corrects its outline once found too small or too large. */
export function strokePicked(places: readonly OfferedPlace[], raw: Raw, { width, height }: { readonly width: number; readonly height: number }): PickedAnswer {
  const what = HAND_FAULTS.find((name) => name === raw.what), resize = raw.resize === undefined ? undefined : Object.hasOwn(GROWS, raw.resize as string) ? raw.resize as keyof typeof GROWS : null;
  if (!what) return { wrong: `"what" is one of ${HAND_FAULTS.join(', ')}.` };
  if (resize && what === 'thin line') return { wrong: 'A thin line has no "resize": the app finds how wide it is.' };
  if (resize === null) return { wrong: '"resize" is "larger" or "smaller", for an outline that was off.' };
  if (!places.length) return { wrong: `The app found no ${what} in this photo. Outline the place yourself.` };
  const place = Number.isInteger(raw.pick) ? places[raw.pick as number - 1] : undefined;
  if (!place) return { wrong: `"pick" is the number of a place in the picture, 1 to ${places.length}.` };
  if (raw.lightFrom !== undefined && (what !== 'missing shadow' || !HAND_LIGHTS.some((name) => name === raw.lightFrom))) return { wrong: `"lightFrom" is one of ${HAND_LIGHTS.join(', ')}, for a missing shadow.` };
  if (raw.keep !== undefined && (what !== 'missing shadow' || raw.keep !== 'shadow')) return { wrong: '"keep" is "shadow", for strengthening an existing shadow.' };
  const named = what === 'lost color' && raw.color !== undefined && Math.abs(place.outline.reduce((sum, p, i) => { const q = place.outline[(i + 1) % place.outline.length]!; return sum + p.x * q.y - q.x * p.y; }, 0)) / 2 > THING * width * height;
  // The rim is measured halfway through it: a stain goes on a little beyond.
  const by = (resize ? GROWS[resize] : 1) * (what === 'stain' ? 1.08 : what === 'lost color' && !named ? 1.03 : 1), middle = { x: place.outline.reduce((sum, p) => sum + p.x, 0) / place.outline.length, y: place.outline.reduce((sum, p) => sum + p.y, 0) / place.outline.length }, inside = (v: number, long: number) => Math.round(Math.min(1.49 * long, Math.max(-0.49 * long, v)) * 10) / 10;
  // A whole thing keeps its hollows: its rim moves outward everywhere by the same little step.
  const line = !named ? place.outline : place.outline.map((p, i, all) => { const a = all[(i + all.length - 2) % all.length]!, b = all[(i + 2) % all.length]!, long = Math.hypot(b.x - a.x, b.y - a.y) || 1, step = OUTWARD * Math.max(width, height) / long; return { x: p.x + (b.y - a.y) * step, y: p.y - (b.x - a.x) * step }; });
  const path = line.map((p) => [inside(middle.x + (p.x - middle.x) * by, width), inside(middle.y + (p.y - middle.y) * (what === 'missing shadow' ? 1 : by), height)] as const), seen: HandSeen = { box: [0, 0, width, height], size: [width, height] };
  const stops = Math.round((place.stops ?? 1) * 100) / 100, soft = Math.min(2000, Math.round(place.soft));
  switch (what) {
    case 'stain': return { stroke: { seen, tool: 'lighten', area: true, even: true, corners: true, hold: 'none', soft, path }, told: `Place ${raw.pick}: light and color come from the ring around it.` };
    // Light direction starts from explicit `lightFrom`, else what the photo's shadow or shading shows, else 'above'.
    case 'missing shadow': return raw.keep === 'shadow'
      ? { stroke: { seen, tool: 'darken', keep: 'shadow', hold: 'none', lightFrom: raw.lightFrom ?? place.lightFrom ?? 'above', amount: 1.5, path }, told: `Place ${raw.pick}: strengthens the existing shadow in place without adding a second light.` }
      : { stroke: { seen, tool: 'darken', lightFrom: raw.lightFrom ?? place.lightFrom ?? 'above', amount: 2.4, path }, told: `Place ${raw.pick}: the shadow falls from the foot of the thing, as strong as a real one: keep its strength.` };
    case 'lost color': return !named
      ? { stroke: { seen, tool: 'tint', area: true, even: true, corners: true, path }, told: `Place ${raw.pick}: its color comes from all around it, its light stays.` }
      : { stroke: { seen, tool: 'tint', area: true, keep: 'light', corners: true, hold: 'none', soft: 0, color: raw.color, path }, told: `Place ${raw.pick}: this color comes back wherever it is gone there, the light stays.` };
    // A line is as exact as the picture it was found in, and is felt for once more from there.
    case 'thin line': { const k = Math.max(1, Math.max(width, height) / LOOKED); return { stroke: { seen: { box: seen.box, size: [Math.round(width / k), Math.round(height / k)] }, tool: 'heal', path: pastEnds(path, PAST * k).map(([x, y]) => [Math.round(x / k * 10) / 10, Math.round(y / k * 10) / 10]) }, told: `Place ${raw.pick}: the line is taken out along its whole way, as wide as it is.` }; }
    case 'dark face': return { stroke: { seen, tool: 'lighten', area: true, hold: 'none', amount: stops, soft, path }, told: `Place ${raw.pick}: ${stops} stops of light were missing, measured across its rim.` };
  }
}
