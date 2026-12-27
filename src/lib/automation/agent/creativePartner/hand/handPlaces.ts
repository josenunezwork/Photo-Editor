import type { HandPlan } from '@/lib/hand/contract';
import type { HandReport } from '@/lib/hand/play';
import { rectAround, type HandRect } from '@/lib/hand/shape';

interface Size { readonly width: number; readonly height: number }

/** How many places are looked at closely in one go. */
export const HAND_PLACES = 3;
/** A close-up never shows less of the photo than this: a stroke needs its surroundings to be judged. */
const LEAST_PLACE = 256;
/** The longest place that a picture for a model still shows at full size. */
const FULL_SIZE = 1024;

const long = (r: HandRect) => Math.max(r.w, r.h);
const around = (a: HandRect, b: HandRect): HandRect => {
  const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y);
  return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
};

/** The same place, large enough to show its surroundings, inside the photo and on whole pixels. */
export function placeWithin(place: HandRect, photo: Size): HandRect {
  const w = Math.round(Math.min(photo.width, Math.max(LEAST_PLACE, place.w))), h = Math.round(Math.min(photo.height, Math.max(LEAST_PLACE, place.h)));
  const x = Math.round(Math.min(photo.width - w, Math.max(0, place.x + (place.w - w) / 2))), y = Math.round(Math.min(photo.height - h, Math.max(0, place.y + (place.h - h) / 2)));
  return { x, y, w, h };
}

/** Up to three places that hold all these strokes, where they were played if they were, each small enough to be seen at full size where that can be done. */
export function placesOf(plans: readonly { readonly plan: HandPlan; readonly reports?: readonly HandReport[] }[], photo: Size): readonly HandRect[] {
  const strokes = plans.flatMap(({ plan, reports }) => plan.strokes.map((stroke, n) => ({ ...stroke, path: [reports?.[n]?.path, stroke.path, stroke.thing].find((points) => points?.length) ?? [] })));
  // Pad review crops with a share of the photo so nearby edges and subjects stay visible on 24 MP photos.
  const margin = Math.max(48, Math.round(Math.min(photo.width, photo.height) * 0.06));
  const places = strokes.flatMap((stroke) => rectAround(stroke.path, Math.max(margin, stroke.size + stroke.soft), photo) ?? []);
  while (places.length > 1) {
    let near: { readonly a: number; readonly b: number; readonly joined: HandRect; readonly same: boolean } | null = null;
    for (let a = 0; a < places.length; a += 1) for (let b = a + 1; b < places.length; b += 1) {
      const joined = around(places[a]!, places[b]!);
      // Two strokes over the same place are looked at once, however long it is.
      const same = long(joined) <= Math.max(long(places[a]!), long(places[b]!)) * 1.25;
      if (!near || (same === near.same ? long(joined) < long(near.joined) : same)) near = { a, b, joined, same };
    }
    if (!near || (places.length <= HAND_PLACES && !near.same && long(near.joined) > FULL_SIZE)) break;
    places.splice(near.b, 1);
    places[near.a] = near.joined;
  }
  // Split only long thin linear strokes (cables, horizons); keep 2D outlines, frames, words and signs whole in one frame.
  const [only] = places, slim = only ? Math.max(only.w, only.h) / Math.max(1, Math.min(only.w, only.h)) >= 2.2 : false;
  const pieces = places.length === 1 && slim && !strokes.some((stroke) => stroke.area || stroke.drawn) ? Math.min(HAND_PLACES, Math.ceil(long(only!) / FULL_SIZE)) : 1;
  if (only && pieces > 1) {
    const step = long(only) / pieces, across = only.w >= only.h;
    return Array.from({ length: pieces }, (_, i) => placeWithin(across ? { ...only, x: only.x + step * i, w: step } : { ...only, y: only.y + step * i, h: step }, photo));
  }
  return places.map((place) => placeWithin(place, photo));
}
