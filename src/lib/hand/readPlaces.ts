import type { HandPlan, HandStroke } from './contract';
import { cornersOf, rectAround, type HandRect } from './shape';
import type { HandPoint } from './snapPath';
import type { HandThing } from './thing';

/**
 * Which parts of the photo a plan needs to read, one for strokes that lie close together. Apart from `play.ts`, because the
 * page asks this before it hands the pixels to the hand's worker, and needs none of the hand's own math for it.
 */
export interface HandPlaceGroup { readonly rect: HandRect; readonly indices: readonly number[] }

export const outsideStroke = (index: number): string => `Stroke ${index + 1} lies outside the photo.`;

/** What a stroke that borrows from its surroundings needs around it. */
const AROUND_LEAST = 220;

/** How far beyond the outline of a healed thing, or a point beside it, its shadow and the ground around that are looked at (`withWhatIsLeft`, `spotNear`). */
const besideHealed = (across: number, { area, scale, path }: HandStroke): number => {
  const fine = Math.max(1, scale);
  return 1.5 * Math.min(92 * fine, Math.max(26 * fine, across)) + 4 + (area || !path.length ? 0 : 40 * fine);
};

/** How far from its path a stroke itself can reach. */
function strokeReach(stroke: HandStroke): number {
  if (stroke.tool === 'smudge') return stroke.size + (stroke.hold !== 'none' ? 32 * stroke.scale : 0);
  if (stroke.tool === 'heal' && !stroke.area) {
    return stroke.path.length === 1
      ? Math.max(stroke.size / 2 + 2, 14 * stroke.scale) + 10 * Math.max(1, stroke.scale)
      : Math.max(stroke.size / 2, 11 * stroke.scale) + 28 * stroke.scale + 4;
  }
  const body = stroke.area ? Math.max(1, stroke.soft) + 1 : stroke.size / 2 + Math.max(1, stroke.soft) / 2 + 1;
  return body + (stroke.hold !== 'none' ? 32 * stroke.scale : 0);
}

/** The part of the photo one stroke needs to read, or null when the stroke lies wholly outside the photo. */
export function strokeReadRect(stroke: HandStroke, photo: { readonly width: number; readonly height: number }, thing: HandThing | null = null): HandRect | null {
  // The app's own tools judge a mark by the whole photo: dust on a print is dust because the print is full of it.
  if (stroke.exact) return rectAround(stroke.path, 0, photo) && { x: 0, y: 0, w: photo.width, h: photo.height };
  const reach = strokeReach(stroke), path = stroke.path.length ? stroke.path : thing?.on.flatMap(({ rect }) => cornersOf(rect)) ?? stroke.thing;
  if (!rectAround(path, reach, photo)) return null;
  const points: HandPoint[] = [...path, ...stroke.to];
  if (stroke.from) {
    const dx = stroke.from.x - stroke.path[0]!.x, dy = stroke.from.y - stroke.path[0]!.y;
    points.push(stroke.from, ...stroke.path.map((p) => ({ x: p.x + dx, y: p.y + dy })));
  }
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y), spanX = Math.max(...xs) - Math.min(...xs), spanY = Math.max(...ys) - Math.min(...ys);
  let margin: number;
  if (stroke.tool === 'heal') margin = Math.ceil(Math.max(stroke.area || stroke.path.length < 2 ? besideHealed(Math.max(stroke.size, Math.sqrt(spanX * spanY)), stroke) : 0, AROUND_LEAST, (stroke.size + stroke.soft) * 1.5, stroke.area ? Math.min(Math.min(spanX, spanY) * 0.75, 1600) : 0, 72 * stroke.scale));
  else if ((stroke.tool === 'lighten' || stroke.tool === 'darken') && stroke.even) margin = Math.ceil(Math.max(AROUND_LEAST, stroke.size + stroke.soft * 3.5, Math.max(spanX, spanY) * 0.35));
  else if (stroke.lightFrom) margin = Math.ceil(Math.max(AROUND_LEAST, (stroke.lightFrom === 'left' || stroke.lightFrom === 'right' ? 1.8 : 1.2) * spanX + 72 * stroke.scale));
  else if (stroke.tool === 'level') margin = Math.ceil(Math.max(AROUND_LEAST, Math.max(8, stroke.soft) * 2 + Math.max(5, stroke.size || Math.max(8, stroke.soft) / 3.5) * 4 + 16 + (stroke.hold !== 'none' ? 72 * stroke.scale : 0)));
  else if (stroke.tool === 'clone') margin = Math.ceil(Math.max(AROUND_LEAST, (stroke.size + stroke.soft) * 1.5));
  else {
    const extra = (stroke.hold !== 'none' ? 72 * stroke.scale : 0) + (stroke.area && stroke.hold === 'edge' ? 36 : 0) + (stroke.tool === 'blur' || stroke.tool === 'sharpen' ? 48 : 0);
    margin = Math.ceil(Math.max(reach + extra, stroke.size / 2 + stroke.soft + extra + 16));
  }
  // The edge of a thing is measured beside it, and single hairs stand out from it.
  if (stroke.part || stroke.thing.length + stroke.not.length) margin = Math.max(margin, AROUND_LEAST);
  return rectAround(points, margin + stroke.hair * 2, photo);
}

export const rectsOverlap = (a: HandRect, b: HandRect): boolean => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
const uniteRects = (a: HandRect, b: HandRect): HandRect => { const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y); return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y }; };

/** Groups in-bounds strokes into disjoint read rectangles; strokes wholly outside the photo are omitted. `things` are what the strokes touch, by their numbers. */
export function planPlaces(plan: HandPlan, photo: { readonly width: number; readonly height: number }, things: readonly (HandThing | null)[] = []): readonly HandPlaceGroup[] {
  const groups: { rect: HandRect; indices: number[] }[] = [];
  for (let i = 0; i < plan.strokes.length; i += 1) {
    const rect = strokeReadRect(plan.strokes[i]!, photo, things[i]);
    if (!rect) continue;
    let merged = { rect, indices: [i] };
    let again = true;
    while (again) {
      again = false;
      for (let g = groups.length - 1; g >= 0; g -= 1) {
        if (!rectsOverlap(merged.rect, groups[g]!.rect)) continue;
        merged = { rect: uniteRects(merged.rect, groups[g]!.rect), indices: [...groups[g]!.indices, ...merged.indices] };
        groups.splice(g, 1);
        again = true;
      }
    }
    merged.indices.sort((a, b) => a - b);
    groups.push(merged);
  }
  return groups;
}
