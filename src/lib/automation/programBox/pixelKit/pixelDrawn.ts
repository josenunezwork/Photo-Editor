/**
 * DRAWN of the deep floor: new pictures, and plain shapes laid on a picture. Places and lengths count the pixels of the picture, from its own
 * upper left corner; half a pixel of every rim is soft, so that a slanting edge shows no steps. The picture that is given is never written.
 */
import { drawnBy } from '@/lib/automation/programBox/kit/lineRules';
import { stroke } from '@/lib/automation/programBox/kit/maskPixels';
import { blankPicture, colorText, fill, inRange, type Box, type Picture } from '@/lib/automation/programBox/kit/pictures';
import { inside } from '@/lib/automation/programBox/kit/traced';
import { isRecord } from '@/lib/guards';

import { checkPoints, readHow, readPaint, takePicture, type Paint, type PaintBytes } from './pixelFilters';

type Bytes = Uint8ClampedArray<ArrayBuffer>;
type Point = readonly [x: number, y: number];
/** A color for a place of the picture, x and y from 0 to 1. */
type PaintRule = (x: number, y: number) => Paint;
/** How far inside a shape a place lies, in pixels; below 0 outside of it. */
type Depth = (x: number, y: number) => number;
/** The line of a shape: it lies inside the rim, so wide. */
interface Stroke { readonly color: PaintBytes; readonly width: number }

const within = (value: number): number => (value < 0 ? 0 : value > 1 ? 1 : value);
const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** One color laid over a pixel, as much of it as `share` says. */
function layOn(data: Bytes, at: number, color: PaintBytes, share: number): void {
  const above = share * color[3] / 255;
  if (above <= 0) return;
  const below = data[at + 3]! / 255, kept = below * (1 - above), all = above + kept;
  data[at] = (color[0] * above + data[at]! * kept) / all; data[at + 1] = (color[1] * above + data[at + 1]! * kept) / all; data[at + 2] = (color[2] * above + data[at + 2]! * kept) / all; data[at + 3] = all * 255;
}

const CANVAS = "canvas(1200, 800, '#ffffff')";
/** A new picture of one color, clear when none is given; the color may be a rule `(x, y) => color` with x and y from 0 to 1. */
function canvas(width: number, height: number, color: Paint | PaintRule = 'transparent', how?: undefined): Picture {
  readHow(how, [], CANVAS);
  if (typeof color !== 'function') {
    const [r, g, b, a] = readPaint(color, 'The color of canvas', true), made = fill(width, height, a ? colorText([r, g, b]) : 'transparent');
    if (a > 0 && a < 255) for (let at = 3; at < made.data.length; at += 4) made.data[at] = a;
    return made;
  }
  // The colors are the kit's own even picture of a rule, as the step `ground` of a line has it; how much each covers is kept beside it.
  const { height: high, width: wide } = blankPicture(width, height), covers = new Uint8ClampedArray(wide * high).fill(255), known = new Map<string, PaintBytes>();
  const made = drawnBy(wide, high, (x, y) => {
    const given: unknown = color(x, y), paint = typeof given === 'string' ? known.get(given) ?? readPaint(given, 'What the rule of canvas gave', true) : readPaint(given, 'What the rule of canvas gave', true);
    if (typeof given === 'string') known.set(given, paint);
    if (paint[3] < 255) covers[Math.floor(y * high) * wide + Math.floor(x * wide)] = paint[3];
    return paint;
  });
  for (let p = 0, at = 0; p < covers.length; p += 1, at += 4) if (covers[p]! < 255) { made.data[at + 3] = covers[p]!; if (!covers[p]) made.data.fill(0, at, at + 3); }
  return made;
}

/** A long run of colors shows as stripes: each pixel is rounded up or down by its place, less than one step. */
const UNEVEN = Float32Array.from([0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5], (one) => (one + 0.5) / 16);
const GRADIENT = "gradient(1200, 800, ['#ffffff', '#d9d4cc'], {angle: 180})";
/** A new picture that runs from the first color to the last through those between: `angle` 180 from top to bottom, 90 from left to right, or `radial` from the middle outward. */
function gradient(width: number, height: number, colors: readonly Paint[], how?: { readonly angle?: number; readonly radial?: boolean }): Picture {
  const { angle, radial = false } = readHow(how, ['angle', 'radial'], GRADIENT);
  if (typeof radial !== 'boolean') throw new Error(`${GRADIENT}: radial is true or false, not ${String(radial)}.`);
  if (radial && angle !== undefined) throw new Error(`${GRADIENT}: a radial one runs from the middle outward and has no angle. Leave one of the two out.`);
  if (!Array.isArray(colors) || colors.length < 2) throw new Error(`${GRADIENT} needs a list of two colors or more, from the first to the last. One color alone is canvas(width, height, color).`);
  const turn = inRange(angle ?? 180, -360, 360, 'angle', 'It is in degrees, clockwise: 180 runs from top to bottom, 90 from left to right.') * Math.PI / 180, stops = colors.map((one, n) => readPaint(one, `Color ${(n + 1).toString()} of gradient`, true));
  const made = blankPicture(width, height), { data, height: high, width: wide } = made, last = stops.length - 1, hasClear = stops.some((one) => one[3] < 255);
  // Clear has no color: colors are mixed by how much they cover, so that a run into clear does not turn gray on its way.
  const mixed = Float32Array.from(stops.flatMap(([r, g, b, a]) => [r * a / 255, g * a / 255, b * a / 255, a]));
  const right = Math.sin(turn), down = -Math.cos(turn), long = Math.abs(wide * right) + Math.abs(high * down);
  for (let y = 0, at = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, at += 4) {
    const u = (x + 0.5 - wide / 2), v = (y + 0.5 - high / 2), along = radial ? Math.sqrt((u * 2 / wide) ** 2 + (v * 2 / high) ** 2) / Math.SQRT2 : (u * right + v * down) / long + 0.5;
    const place = within(along) * last, first = Math.min(last - 1, Math.floor(place)), part = place - first, from = first * 4, odd = UNEVEN[(y & 3) * 4 + (x & 3)]!;
    const cover = mixed[from + 3]! + (mixed[from + 7]! - mixed[from + 3]!) * part, times = hasClear ? (cover > 0 ? 255 / cover : 0) : 1;
    data[at] = Math.floor((mixed[from]! + (mixed[from + 4]! - mixed[from]!) * part) * times + odd); data[at + 1] = Math.floor((mixed[from + 1]! + (mixed[from + 5]! - mixed[from + 1]!) * part) * times + odd);
    data[at + 2] = Math.floor((mixed[from + 2]! + (mixed[from + 6]! - mixed[from + 2]!) * part) * times + odd); data[at + 3] = Math.floor(cover + odd);
  }
  return made;
}

// ── Shapes ──

const nothingDrawn = (width: number, height: number, what: string): Error => new Error(`This ${what} lies outside the picture, so nothing would be drawn. The picture is ${width.toString()} by ${height.toString()}, and places count from its own upper left corner.`);

/**
 * A copy of the picture with a shape on it. `paint` covers all of it; `ring` only what lies less than its width deep, counted from the rim
 * inward, so that a box keeps its size. In `calm`, where every pixel lies deeper than any rim, nobody is asked.
 */
function withShape(picture: Picture, around: Box, depth: Depth, paint: PaintBytes | null, ring: Stroke | null, calm: Box | null, what: string): Picture {
  const { data, height, width } = picture, out = new Uint8ClampedArray(data), left = Math.max(0, Math.floor(around.left)), top = Math.max(0, Math.floor(around.top)), right = Math.min(width, Math.ceil(around.right)), bottom = Math.min(height, Math.ceil(around.bottom));
  if (right <= left || bottom <= top) throw nothingDrawn(width, height, what);
  const rim = (x: number, y: number): void => {
    const deep = depth(x + 0.5, y + 0.5), whole = within(deep + 0.5), at = (y * width + x) * 4;
    if (whole <= 0) return;
    if (paint) layOn(out, at, paint, whole);
    if (ring) layOn(out, at, ring.color, whole - within(deep - ring.width + 0.5));
  };
  const from = calm ? Math.max(left, Math.ceil(calm.left - 0.5)) : right, to = calm ? Math.min(right, Math.floor(calm.right - 0.5) + 1) : right, calmTop = calm ? Math.ceil(calm.top - 0.5) : 0, calmBottom = calm ? Math.floor(calm.bottom - 0.5) : -1;
  const solid = paint && paint[3] === 255 ? (255 << 24 | Math.round(paint[2]) << 16 | Math.round(paint[1]) << 8 | Math.round(paint[0])) >>> 0 : null, words = solid === null ? null : new Uint32Array(out.buffer);
  for (let y = top; y < bottom; y += 1) {
    const isCalm = to > from && y >= calmTop && y <= calmBottom, row = y * width;
    for (let x = left; x < (isCalm ? from : right); x += 1) rim(x, y);
    if (!isCalm) continue;
    if (words) words.fill(solid!, row + from, row + to); else if (paint) for (let x = from; x < to; x += 1) layOn(out, (row + x) * 4, paint, 1);
    for (let x = to; x < right; x += 1) rim(x, y);
  }
  return { ...picture, data: out };
}

/** A line that is given no width is seen on a photo as it is on a small drawing: two pixels wide, or that share of the shorter side. */
const FINE = 1 / 250;
const usualWidth = ({ height, width }: Picture): number => Math.max(2, Math.round(Math.min(width, height) * FINE));

/** What a shape is painted with: a `color` that fills it, a `stroke` {color, width} for its line, or both. */
function readLook(how: Readonly<Record<string, unknown>>, call: string, name: string, usual: number): { readonly paint: PaintBytes | null; readonly ring: Stroke | null } {
  const { color, stroke: asked } = how, paint = color === undefined ? null : readPaint(color, `The color of ${name}`);
  if (asked === undefined) { if (!paint) throw new Error(`${call} needs a color to fill it with, a stroke for its line, or both: {color: '#2f6b46'} or {stroke: {color: '#111111', width: 2}}.`); return { paint, ring: null }; }
  if (!isRecord(asked)) throw new Error(`${call}: stroke is {color, width}, like {color: '#111111', width: 2}, not ${String(asked)}.`);
  const { color: ink = '#000000', width = usual } = readHow(asked, ['color', 'width'], `stroke: {color: '#111111', width: 2}`);
  return { paint, ring: { color: readPaint(ink, `The color of the stroke of ${name}`), width: inRange(width, 0.5, 2000, 'The width of the stroke', 'It is in pixels, and counts from the rim inward.') } };
}

const BOX_FORMS = '{left, top, right, bottom} or [left, top, right, bottom], in pixels of the picture';
function readBox(value: unknown, call: string): Box {
  const given = isRecord(value) ? value : {}, across = given.left ?? given.x, down = given.top ?? given.y;
  const [left, top, right, bottom] = Array.isArray(value) && value.length === 4 ? value as unknown[] : [across, down, given.right ?? (isNumber(across) && isNumber(given.width) ? across + given.width : undefined), given.bottom ?? (isNumber(down) && isNumber(given.height) ? down + given.height : undefined)];
  if (!isNumber(left) || !isNumber(top) || !isNumber(right) || !isNumber(bottom)) throw new Error(`${call} needs a box as ${BOX_FORMS}.`);
  if (right <= left || bottom <= top) throw new Error(`${call}: this box has no size, for its right is ${right.toString()} and its left ${left.toString()}, its bottom ${bottom.toString()} and its top ${top.toString()}. A box is ${BOX_FORMS}.`);
  return { left, top, right, bottom };
}
function readPoint(value: unknown, name: string, call: string): Point {
  const given = isRecord(value) ? [value.x, value.y] : value;
  if (!Array.isArray(given) || given.length !== 2 || !isNumber(given[0]) || !isNumber(given[1])) throw new Error(`${call}: ${name} is a point [x, y] in pixels of the picture, not ${Array.isArray(value) ? `[${value.join(', ')}]` : String(value)}.`);
  return [given[0], given[1]];
}

const RECT = "rect(picture, {left: 40, top: 40, right: 400, bottom: 200}, {color: '#ffffff', radius: 12})";
/** A picture with a box drawn on it: filled with `color`, its corners round by `radius`; `stroke: {color, width}` draws its line, alone when no color is given. */
function rect(given: Picture, box: Box | readonly number[], how?: { readonly color?: Paint; readonly radius?: number; readonly stroke?: { readonly color?: Paint; readonly width?: number } }): Picture {
  const picture = takePicture(given, RECT), asked = readHow(how, ['color', 'radius', 'stroke'], RECT), { bottom, left, right, top } = readBox(box, RECT), { paint, ring } = readLook(asked, RECT, 'rect', usualWidth(picture));
  const halfWide = (right - left) / 2, halfHigh = (bottom - top) / 2, x0 = left + halfWide, y0 = top + halfHigh, round = Math.min(inRange(asked.radius ?? 0, 0, 30_000, 'radius', 'It is the round of the corners in pixels; more than half a side makes the ends wholly round.'), halfWide, halfHigh);
  const inner = Math.max(round, (ring?.width ?? 0) + 1);
  return withShape(picture, { left: left - 1, top: top - 1, right: right + 1, bottom: bottom + 1 }, (x, y) => {
    const across = Math.abs(x - x0) - halfWide + round, down = Math.abs(y - y0) - halfHigh + round, u = across > 0 ? across : 0, v = down > 0 ? down : 0;
    return round - Math.sqrt(u * u + v * v) - Math.min(0, Math.max(across, down));
  }, paint, ring, { left: left + inner, top: top + inner, right: right - inner, bottom: bottom - inner }, 'box');
}

const CIRCLE = "circle(picture, [200, 150], 60, {color: '#e2702a'})";
/** A picture with a circle drawn on it, around `center` [x, y] with the radius `r`, or [rx, ry] for an oval; `color` and `stroke` as for `rect`. */
function circle(given: Picture, center: Point, r: number | readonly [number, number], how?: { readonly color?: Paint; readonly stroke?: { readonly color?: Paint; readonly width?: number } }): Picture {
  const picture = takePicture(given, CIRCLE), [x0, y0] = readPoint(center, 'the center', CIRCLE), { paint, ring } = readLook(readHow(how, ['color', 'stroke'], CIRCLE), CIRCLE, 'circle', usualWidth(picture));
  const [wide, high] = (Array.isArray(r) && r.length === 2 ? r : [r, r]).map((one) => inRange(one, 0.5, 30_000, 'r', 'It is the radius in pixels, or [rx, ry] for an oval.')) as [number, number];
  // A place that lies at a share of the way from the middle to the rim is at least the rest of the shorter radius deep.
  const calm = (1 - ((ring?.width ?? 0) + 1) / Math.min(wide, high)) / Math.SQRT2;
  return withShape(picture, { left: x0 - wide - 1, top: y0 - high - 1, right: x0 + wide + 1, bottom: y0 + high + 1 }, (x, y) => {
    // Along the ray from the middle to the rim, and from there straight across it: for a circle that is its radius less the way from the middle.
    const u = x - x0, v = y - y0, far = Math.sqrt((u / wide) ** 2 + (v / high) ** 2), steep = Math.sqrt((u / (wide * wide)) ** 2 + (v / (high * high)) ** 2);
    return steep > 0 ? far * (1 - far) / steep : Math.min(wide, high);
  }, paint, ring, calm > 0 ? { left: x0 - calm * wide, top: y0 - calm * high, right: x0 + calm * wide, bottom: y0 + calm * high } : null, 'circle');
}

/** How deep each pixel of a place lies in an outline, as far as `reach`: by the kit's own count of what is inside, and by the nearest side for the pixels along the rim. */
function depthIn(points: readonly Point[], { bottom, left, right, top }: Box, reach: number): Depth {
  const wide = right - left, high = bottom - top, isIn = inside(points.map(([x, y]) => [x - left, y - top] as const), wide, high), far = new Float32Array(wide * high).fill(reach);
  points.forEach(([ax, ay], n) => {
    const [bx, by] = points[(n + 1) % points.length]!, u = bx - ax, v = by - ay, long = u * u + v * v, lean = v === 0 ? Infinity : Math.sqrt(long) / Math.abs(v), least = Math.min(ax, bx), most = Math.max(ax, bx);
    for (let y = Math.max(top, Math.floor(Math.min(ay, by) - reach)); y < Math.min(bottom, Math.ceil(Math.max(ay, by) + reach)); y += 1) {
      const py = y + 0.5, on = v === 0 ? least : Math.min(most, Math.max(least, ax + (py - ay) * u / v)), near = v === 0 ? most : on;
      for (let x = Math.max(left, Math.floor(Math.max(least - reach, on - reach * lean))); x < Math.min(right, Math.ceil(Math.min(most + reach, near + reach * lean))); x += 1) {
        const px = x + 0.5, t = long ? within(((px - ax) * u + (py - ay) * v) / long) : 0, off = Math.sqrt((px - ax - t * u) ** 2 + (py - ay - t * v) ** 2), p = (y - top) * wide + x - left;
        if (off < far[p]!) far[p] = off;
      }
    }
  });
  return (x, y) => { const p = (Math.floor(y) - top) * wide + Math.floor(x) - left; return isIn[p] ? far[p]! : -far[p]!; };
}
function readPoints(points: unknown, call: string): Point[] {
  if (!Array.isArray(points) || points.length < 3) throw new Error(`${call} needs three points or more, one after the other round the shape: [[x, y], [x, y], [x, y]].`);
  checkPoints(points, call);
  return points.map((one, n) => readPoint(one, `point ${(n + 1).toString()}`, call));
}
const aroundOf = (points: readonly Point[], room: number, { height, width }: Picture): Box => ({ left: Math.max(0, Math.floor(Math.min(...points.map(([x]) => x)) - room)), top: Math.max(0, Math.floor(Math.min(...points.map(([, y]) => y)) - room)), right: Math.min(width, Math.ceil(Math.max(...points.map(([x]) => x)) + room)), bottom: Math.min(height, Math.ceil(Math.max(...points.map(([, y]) => y)) + room)) });

const POLYGON = "polygon(picture, [[40, 200], [120, 40], [200, 200]], {color: '#2f6b46'})";
/** A picture with a shape of straight sides drawn on it, through `points` [[x, y], …] one after the other; where its sides cross, what they go round twice stays open; `color` and `stroke` as for `rect`. */
function polygon(given: Picture, points: readonly Point[], how?: { readonly color?: Paint; readonly stroke?: { readonly color?: Paint; readonly width?: number } }): Picture {
  const picture = takePicture(given, POLYGON), all = readPoints(points, POLYGON), { paint, ring } = readLook(readHow(how, ['color', 'stroke'], POLYGON), POLYGON, 'polygon', usualWidth(picture)), reach = (ring?.width ?? 0) + 1.5, around = aroundOf(all, 1, picture);
  if (around.right <= around.left || around.bottom <= around.top) throw nothingDrawn(picture.width, picture.height, 'shape');
  return withShape(picture, around, depthIn(all, around, reach), paint, ring, null, 'shape');
}

/** A copy of the picture with one color laid on through a cover of 0 to 1 for each pixel of a place. */
function withCover(picture: Picture, cover: Float32Array, { bottom, left, right, top }: Box, color: PaintBytes): Picture {
  const out = new Uint8ClampedArray(picture.data);
  for (let y = top, p = 0; y < bottom; y += 1) for (let x = left, at = (y * picture.width + left) * 4; x < right; x += 1, p += 1, at += 4) layOn(out, at, color, cover[p]!);
  return { ...picture, data: out };
}
/** The kit's own stroke between two points, as `mask.line` draws it, for the place around it alone. */
function strokeIn(from: Point, to: Point, wide: number, around: Box, { height, width }: Picture): Float32Array {
  const all = stroke([from, to], { width, height }, wide), across = around.right - around.left, cover = new Float32Array(across * (around.bottom - around.top));
  for (let y = around.top, p = 0; y < around.bottom; y += 1) for (let x = around.left; x < around.right; x += 1, p += 1) cover[p] = all[y * width + x]! / 255;
  return cover;
}

const LINE = "line(picture, [40, 40], [400, 200], {color: '#111111', width: 2})";
/** A picture with a straight line drawn on it from one point [x, y] to another, `width` pixels wide (a 250th of the shorter side, 2 at least, when none is given) with round ends and smooth edges. */
function line(given: Picture, from: Point, to: Point, how?: { readonly color?: Paint; readonly width?: number }): Picture {
  const picture = takePicture(given, LINE), start = readPoint(from, 'from', LINE), end = readPoint(to, 'to', LINE), { color = '#000000', width = usualWidth(picture) } = readHow(how, ['color', 'width'], LINE);
  const wide = inRange(width, 0.5, 2000, 'width', 'It is in pixels.'), paint = readPaint(color, 'The color of line'), around = aroundOf([start, end], wide / 2 + 1, picture);
  if (around.right <= around.left || around.bottom <= around.top) throw nothingDrawn(picture.width, picture.height, 'line');
  return withCover(picture, strokeIn(start, end, wide, around, picture), around, paint);
}

/** The line of an arrow ends so far inside its head, as a share of the head: its round end is hidden there. */
const IN_HEAD = 0.5;
const ARROW = "arrow(picture, [40, 40], [400, 200], {color: '#111111', width: 2})";
/** A picture with an arrow drawn on it from one point [x, y] to another: a line of `width` pixels, as wide as `line` has it when none is given, with a head of `head` pixels at its end, 4 times the width. */
function arrow(given: Picture, from: Point, to: Point, how?: { readonly color?: Paint; readonly width?: number; readonly head?: number }): Picture {
  const picture = takePicture(given, ARROW), start = readPoint(from, 'from', ARROW), tip = readPoint(to, 'to', ARROW), { color = '#000000', head, width = usualWidth(picture) } = readHow(how, ['color', 'width', 'head'], ARROW);
  const wide = inRange(width, 0.5, 2000, 'width', 'It is in pixels.'), size = inRange(head ?? 4 * wide, 1, 8000, 'head', 'It is the length of the head in pixels, 4 times the width when none is given.'), paint = readPaint(color, 'The color of arrow'), long = Math.hypot(tip[0] - start[0], tip[1] - start[1]);
  if (!long) throw new Error(`${ARROW}: from and to are the same point, so the arrow points nowhere. Give two points.`);
  const u = (tip[0] - start[0]) / long, v = (tip[1] - start[1]) / long, foot: Point = [tip[0] - u * size, tip[1] - v * size], corners: Point[] = [tip, [foot[0] - v * size / 2, foot[1] + u * size / 2], [foot[0] + v * size / 2, foot[1] - u * size / 2]];
  const shaft = Math.max(0, long - size * IN_HEAD), end: Point = [start[0] + u * shaft, start[1] + v * shaft], around = aroundOf([start, ...corners], wide / 2 + 1, picture);
  if (around.right <= around.left || around.bottom <= around.top) throw nothingDrawn(picture.width, picture.height, 'arrow');
  const cover = strokeIn(start, end, wide, around, picture), deep = depthIn(corners, around, 1.5);
  for (let y = around.top, p = 0; y < around.bottom; y += 1) for (let x = around.left; x < around.right; x += 1, p += 1) cover[p] = Math.max(cover[p]!, within(deep(x + 0.5, y + 0.5) + 0.5));
  return withCover(picture, cover, around, paint);
}

export const DRAWN = { canvas, gradient, rect, circle, polygon, line, arrow } as const;
export const DRAWN_ALSO = {
  create: 'canvas', solid: 'canvas', newImage: 'canvas', createImage: 'canvas', blank: 'canvas', linearGradient: 'gradient', roundRect: 'rect', roundedRect: 'rect', drawRect: 'rect', fillRect: 'rect', rectangle: 'rect',
  disc: 'circle', ellipse: 'circle', drawCircle: 'circle', drawLine: 'line', drawArrow: 'arrow',
} as const satisfies Readonly<Record<string, keyof typeof DRAWN>>;
