/** Which part of a photo goes to an image model: the hole with enough around it, in one of the shapes the model draws in. */
import type { Box, Size } from './types';

/** Width to height, as the model names them. A part of another shape would come back stretched, and paid. */
export const PART_SHAPES = ['1:1', '5:4', '4:5', '4:3', '3:4', '3:2', '2:3', '16:9', '9:16', '21:9'] as const;
/** What Antigravity's image tool takes. It refuses a call with any other shape. */
export const PLAN_SHAPES: readonly PartShape[] = PART_SHAPES.filter((shape) => !['5:4', '4:5', '21:9'].includes(shape));
export type PartShape = (typeof PART_SHAPES)[number];
export const MOST_PART = 2048;
/** A part this large of the photo is all of it: what the model draws on past a part's side would end there in a straight line. */
const NEARLY_ALL = 0.45;
/** Less around the hole tells the model too little of the ground, and us too little of where its answer lies. */
const ROOM = [0.5, 0.25, 0], LEAST_ROOM = 28, LEAST_PART = 512;

const ratioOf = (shape: PartShape): number => { const [across, down] = shape.split(':').map(Number) as [number, number]; return across / down; };
const between = (value: number, least: number, most: number): number => Math.max(least, Math.min(most, value));

/** The smallest that holds the hole and what is around it; null when no shape fits into the photo, or the place is too large to be drawn as sharp as it is. */
export function partFor(hole: Box, { height, width }: Size): { readonly box: Box; readonly shape: PartShape } | null {
  const longest = Math.max(hole.right - hole.left, hole.bottom - hole.top);
  for (const share of ROOM) {
    const room = Math.max(LEAST_ROOM, Math.round(longest * share));
    const left = Math.max(0, hole.left - room), top = Math.max(0, hole.top - room), right = Math.min(width, hole.right + room), bottom = Math.min(height, hole.bottom + room);
    const found = PART_SHAPES.flatMap((shape) => {
      const ratio = ratioOf(shape), across = Math.max(right - left, (bottom - top) * ratio, Math.min(LEAST_PART, width, height * ratio)), wide = Math.round(across), high = Math.round(across / ratio);
      if (wide > width || high > height || Math.max(wide, high) > MOST_PART) return [];
      const x = Math.round(between((left + right - wide) / 2, 0, width - wide)), y = Math.round(between((top + bottom - high) / 2, 0, height - high));
      return [{ shape, box: { left: x, top: y, right: x + wide, bottom: y + high }, area: wide * high }];
    }).sort((one, other) => one.area - other.area)[0];
    if (!found) continue;
    const all = found.area < width * height * NEARLY_ALL ? undefined : PART_SHAPES.flatMap((shape) => {
      const ratio = ratioOf(shape), wide = Math.round(Math.min(width, height * ratio, MOST_PART, MOST_PART * ratio)), high = Math.min(height, Math.round(wide / ratio)), x = Math.round(between((left + right - wide) / 2, 0, width - wide)), y = Math.round(between((top + bottom - high) / 2, 0, height - high));
      return wide * high > found.area && x <= left && y <= top && x + wide >= right && y + high >= bottom ? [{ shape, box: { left: x, top: y, right: x + wide, bottom: y + high }, area: wide * high }] : [];
    }).sort((one, other) => other.area - one.area)[0];
    return { box: (all ?? found).box, shape: (all ?? found).shape };
  }
  return null;
}

/** Past this, squeezing a photo into a shape changes how things look too much. */
const MOST_SQUEEZED = 1.4;
/** All of a photo in the shape nearest to its own, a little squeezed where none is just like it, so that nothing of it is left out; `by`: how sharp it still is when it is larger than what the model draws. Null when it is far too long for any shape. `whose`: the service that draws it. */
export function wholePart({ height, width }: Size, whose?: 'agy'): { readonly size: Size; readonly shape: PartShape; readonly by: number } | null {
  const off = (shape: PartShape): number => Math.abs(Math.log(ratioOf(shape) * height / width)), [shape] = [...(whose ? PLAN_SHAPES : PART_SHAPES)].sort((one, other) => off(one) - off(other)) as [PartShape], ratio = ratioOf(shape);
  if (off(shape) > Math.log(MOST_SQUEEZED)) return null;
  const wide = Math.max(width, height * ratio), high = Math.max(height, width / ratio), by = Math.min(1, MOST_PART / Math.max(wide, high)), size = { width: Math.round(wide * by), height: Math.round(high * by) };
  // A pixel or two is no reason to draw all of it again.
  return by === 1 && size.width - width <= 2 && size.height - height <= 2 ? { size: { width, height }, shape, by } : { size, shape, by };
}
