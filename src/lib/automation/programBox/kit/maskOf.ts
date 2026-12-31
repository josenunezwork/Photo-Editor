/** A mask as a thing of its own: what of a photo belongs to something, 0 to 255 for each pixel, with small exact tools. Each gives a new mask; the photo is never written. */
import { ofSeen, onPlain } from './clearGround';
import { asCover } from './grids';
import { withFibers } from './fiberRim';
import { flooded, ofColor, toEdge, withoutGround } from './maskColors';
import { evened } from './maskEven';
import { biggest, grown, HALF, hangingTogether, holesFilled, shrunk, softened, stroke, withoutThin } from './maskPixels';
import type { CutThing } from './photoTools';
import { checkedPicture, inRange, type Box, type Picture } from './pictures';
import { evenWhereFaint } from './rimPath';
import { strokesIn } from './strokes';
import { inside } from './traced';

/** A place where a cut that was refused is wrong, in the photo's own pixels. */
export interface WrongPlace extends Box { readonly what: 'missing' | 'ground' | 'hole'; readonly say: string }
type Spot = readonly [number, number];
interface Near { readonly apart?: number; readonly where?: unknown }
interface NearColor extends Near { /** Also where it does not hang together with the spot. */ readonly all?: boolean }

const HOW = 'It takes a mask, what cutOut gave, a box or an outline seen(photo, [[x, y], [x, y], …]), or a list of these';
/** A hole up to this share of the thing is a flaw in its mask; a larger one may be the opening of a handle. */
const FLAW = 0.01;
/** With less of it left than this share, more went than anybody meant. */
const LEAST_LEFT = 0.1;
const isPoint = (value: unknown): value is Spot => Array.isArray(value) && value.length === 2 && value.every((one) => Number.isFinite(one));
/** Two covers as one. Where both are there in part and lie on opposite sides, each has its own share of the pixel, and the shares add up: else the new ground would show as a line between a jar and its lid. A rim that both have is one rim. */
function join(one: Uint8Array, two: Uint8Array, width: number): Uint8Array {
  const out = new Uint8Array(one.length), slope = (of: Uint8Array, p: number, x: number): readonly [number, number] => [(x < width - 1 ? of[p + 1]! : of[p]!) - (x ? of[p - 1]! : of[p]!), (of[p + width] ?? of[p]!) - (of[p - width] ?? of[p]!)];
  for (let p = 0; p < out.length; p += 1) {
    const a = one[p]!, b = two[p]!;
    out[p] = Math.max(a, b);
    if (!a || !b || a === 255 || b === 255) continue;
    const x = p % width, [u, v] = slope(one, p, x), [s, t] = slope(two, p, x);
    if (u * s + v * t < 0) out[p] = Math.min(255, a + b);
  }
  return out;
}

export class Mask {
  readonly width: number;
  readonly height: number;
  constructor(private readonly photo: Picture, readonly data: Uint8Array, readonly wrong: readonly WrongPlace[] = []) { this.width = photo.width; this.height = photo.height; }

  /** The picture it was made with: a new mask of the same picture is made with it. */
  get picture(): Picture { return this.photo; }
  /** Its pixels, a half-covered one as half. */
  get size(): number { const { data } = this; let sum = 0; for (let p = 0; p < data.length; p += 1) sum += data[p]!; return Math.round(sum / 255); }
  /** Around all of it; without width where it is empty. */
  get box(): Box {
    const { data, height, width } = this;
    let left = width, top = height, right = 0, bottom = 0;
    // Most of a photo is outside of a mask: four pixels at a time tell it.
    const fours = data.byteOffset % 4 ? null : new Uint32Array(data.buffer, data.byteOffset, data.length >> 2);
    for (let y = 0; y < height; y += 1) { let x = 0; const row = y * width; while (x < width && !data[row + x]) x += fours && (row + x) % 4 === 0 && x + 4 <= width && !fours[(row + x) >> 2] ? 4 : 1; if (x === width) continue; let end = width; while (!data[row + end - 1]) end -= 1; left = Math.min(left, x); right = Math.max(right, end); top = Math.min(top, y); bottom = y + 1; }
    return right ? { left, top, right, bottom } : { left: 0, top: 0, right: 0, bottom: 0 };
  }
  /** Works on the mask's own place and some room, not on the whole photo. */
  private on(room: number, work: (cover: Uint8Array, size: { width: number; height: number }, at: Box) => Uint8Array): Mask {
    const box = this.box;
    if (!box.right) return this;
    const at = { left: Math.max(0, box.left - room), top: Math.max(0, box.top - room), right: Math.min(this.width, box.right + room), bottom: Math.min(this.height, box.bottom + room) }, width = at.right - at.left, height = at.bottom - at.top, part = new Uint8Array(width * height), out = this.data.slice();
    for (let y = 0; y < height; y += 1) part.set(this.data.subarray((y + at.top) * this.width + at.left, (y + at.top) * this.width + at.right), y * width);
    const made = work(part, { width, height }, at);
    for (let y = 0; y < height; y += 1) out.set(made.subarray(y * width, (y + 1) * width), (y + at.top) * this.width + at.left);
    return new Mask(this.photo, out);
  }
  private spot(at: unknown, called: string): Spot {
    if (!isPoint(at)) throw new Error(`${called} begins at a spot: seen(photo, [x, y]).`);
    return [Math.round(inRange(at[0], 0, this.width - 1, 'x')), Math.round(inRange(at[1], 0, this.height - 1, 'y'))];
  }
  private where(value: unknown): Box { return value === undefined ? { left: 0, top: 0, right: this.width, bottom: this.height } : maskOf(this.photo, value).box; }
  private bounded(made: Uint8Array, where: unknown): Mask { return where === undefined ? new Mask(this.photo, made) : new Mask(this.photo, made).only(where); }

  biggest(many = 1): Mask { return this.on(1, (cover, size) => biggest(cover, size, inRange(many, 1, 1000, 'biggest(many)'))); }
  withoutThin(px: number): Mask {
    const made = this.on(1, (cover, size) => withoutThin(cover, size, inRange(px, 1, 500, 'withoutThin(px)')));
    if (this.box.right && !made.box.right) throw new Error(`withoutThin(${px.toString()}): all of it is thinner than that, so nothing is left. Take a smaller number.`);
    return made;
  }
  fillHoles(most = this.size * FLAW): Mask { return this.on(1, (cover, size) => holesFilled(cover, size, inRange(most, 0, Infinity, 'fillHoles(most)'))); }
  grow(px: number): Mask { return this.on(Math.ceil(inRange(px, 0.1, 500, 'grow(px)')) + 2, (cover, size) => grown(cover, size, px)); }
  shrink(px: number): Mask { return this.on(1, (cover, size) => shrunk(cover, size, inRange(px, 0.1, 500, 'shrink(px)'))); }
  soften(px: number): Mask { return this.on(Math.ceil(inRange(px, 1, 200, 'soften(px)')) + 2, (cover, size) => softened(cover, size, px)); }
  smooth(px = 4): Mask { return this.on(Math.ceil(inRange(px, 1, 60, 'smooth(px)') * 1.5) + 3, (cover, size) => evened(cover, size, px)); }
  join(what: unknown): Mask { return new Mask(this.photo, join(this.data, maskOf(this.photo, what).data, this.width)); }
  without(what: unknown): Mask {
    const off = maskOf(this.photo, what).data, out = new Uint8Array(off.length);
    for (let p = 0; p < out.length; p += 1) out[p] = Math.min(this.data[p]!, 255 - off[p]!);
    const made = new Mask(this.photo, out), was = this.size;
    if (was && made.size < was * LEAST_LEFT) throw new Error(`without(…) took ${Math.round((1 - made.size / was) * 100).toString()} % of the mask away, so what was to go ran over into the thing itself. Give the flood or color a smaller \`apart\`, or keep it in a place: {where: seen(photo, [left, top, right, bottom])}, or an outline.`);
    return made;
  }
  only(what: unknown): Mask { const on = maskOf(this.photo, what).data, out = new Uint8Array(on.length); for (let p = 0; p < out.length; p += 1) out[p] = Math.min(this.data[p]!, on[p]!); return new Mask(this.photo, out); }
  toEdge(px = 6): Mask { inRange(px, 1, 100, 'toEdge(px)'); const { picture } = onPlain(this.photo); return this.on(Math.ceil(px) + 9, (cover, size, at) => evenWhereFaint(picture, cover, toEdge(picture, cover, size, px, at, true), size, px, at)); }

  color(at: unknown, { all = false, apart = 12, where }: NearColor = {}): Mask {
    const spot = this.spot(at, 'color([x, y])'), made = ofColor(onPlain(this.photo).picture, spot, inRange(apart, 1, 200, 'apart'), this.where(where));
    return this.bounded(all ? made : hangingTogether(made, this, spot), where);
  }
  flood(at: unknown, { apart, where }: Near = {}): Mask {
    const spot = this.spot(at, 'flood([x, y])'), box = this.where(where);
    if (spot[0] < box.left || spot[0] >= box.right || spot[1] < box.top || spot[1] >= box.bottom) throw new Error('flood([x, y], {where}): the spot lies outside of `where`.');
    return this.bounded(flooded(onPlain(this.photo).picture, spot, apart === undefined ? null : inRange(apart, 1, 200, 'apart'), box), where);
  }
  line(points: unknown, width: number): Mask {
    if (!Array.isArray(points) || points.length < 2 || !points.every(isPoint)) throw new Error('line([[x, y], [x, y], …], width) needs two points or more: seen(photo, [[x, y], [x, y], [x, y]]).');
    return new Mask(this.photo, stroke(points, this, inRange(width, 1, 2000, 'line(points, width)')));
  }

  /** Its rim one even line where it is a haze and the photo's edge faint; the same mask when it is so nowhere. */
  evenFaint(px: number): Mask { let isSame = true; const { picture } = onPlain(this.photo), made = this.on(px + 9, (cover, size, at) => { const now = evenWhereFaint(picture, cover, cover, size, px, at, true); isSame = now === cover; return now; }); return isSame ? this : made; }
  /** Only the letters, lines and fine marks in it, of the one ink that stands out from its ground; `px`: the widest stroke. */
  letters(px?: number): Mask {
    const { box } = this, side = Math.min(box.right - box.left, box.bottom - box.top), made = new Mask(this.photo, strokesIn(onPlain(this.photo).picture, box, px === undefined ? Math.min(80, Math.max(8, side / 8)) : inRange(px, 1, 200, 'letters(px)'), this.data));
    if (!made.box.right) throw new Error('letters(): no letters or lines stand out from their ground there. Give a box or an outline close around them, or the width of the widest stroke: letters(12).');
    return made;
  }

  /** The thing by itself, as `cutOut` gives one. `isLine`: its rim stays the line of the mask, also through hair and fur. */
  cut(name = 'the thing', isLine = false): CutThing {
    // Where the photo itself is clear, nothing is cut out of it.
    const { photo } = this, own = ofSeen(this.data, photo), { bottom, left, right, top } = new Mask(photo, own).box, ends = new Set<string>();
    if (!right) throw new Error('This mask is empty, so there is nothing to cut out.');
    const at = { left: Math.max(0, left - ROOM), top: Math.max(0, top - ROOM), right: Math.min(this.width, right + ROOM), bottom: Math.min(this.height, bottom + ROOM) }, wide = at.right - at.left, size = { width: wide, height: at.bottom - at.top }, cover = new Uint8Array(size.width * size.height);
    for (let y = 0; y < size.height; y += 1) cover.set(own.subarray((y + at.top) * this.width + at.left, (y + at.top) * this.width + at.right), y * wide);
    const all = withoutGround(photo, cover, size, at), width = right - left, height = bottom - top, data = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) { const from = ((y + top - at.top) * wide + left - at.left) * 4; data.set(all.subarray(from, from + width * 4), y * width * 4); }
    const isAt = (x: number, y: number): boolean => own[y * this.width + x]! >= HALF;
    let foot = top;
    for (let y = top; y < bottom; y += 1) { if (isAt(0, y)) ends.add('left'); if (isAt(this.width - 1, y)) ends.add('right'); }
    for (let x = left; x < right; x += 1) { if (isAt(x, 0)) ends.add('top'); if (isAt(x, this.height - 1)) ends.add('bottom'); }
    for (let y = bottom - 1; y >= top && foot === top; y -= 1) for (let x = left; x < right; x += 1) if (isAt(x, y)) { foot = y + 1; break; }
    const made: CutThing = { width, height, left: left + (photo.left || 0), top: top + (photo.top || 0), data, name: name.trim().slice(0, 60), foot: foot + (photo.top || 0), cutOff: ['left', 'top', 'right', 'bottom'].filter((one) => ends.has(one)) };
    return isLine ? made : withFibers(photo, made, own);
  }
}
/** Around a cut, so that the ground beside it can be read. */
const ROOM = 30;

/** Lays a cover of its own size into the photo, at a place of it. */
export function laidIn(photo: Picture, cover: (p: number) => number, { height, left, top, width }: { readonly width: number; readonly height: number; readonly left: number; readonly top: number }): Uint8Array {
  const out = new Uint8Array(photo.width * photo.height);
  for (let y = Math.max(0, -top); y < Math.min(height, photo.height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(width, photo.width - left); x += 1) out[(y + top) * photo.width + x + left] = cover(y * width + x);
  return out;
}

export function maskOf(photo: Picture, what?: unknown): Mask {
  const { height, width } = checkedPicture(photo), all = width * height;
  if (what === undefined || what === null) return new Mask(photo, new Uint8Array(all));
  if (what instanceof Promise) throw new Error('A mask is made of what has come: put `await` before cutOut.');
  if (what instanceof Mask && what.width === width && what.height === height) return new Mask(photo, what.data, what.wrong);
  if (Array.isArray(what)) {
    if (what.length === 4 && what.every((one) => Number.isFinite(one))) { const [left, top, right, bottom] = (what as number[]).map(Math.round); return new Mask(photo, laidIn(photo, () => 255, { left: left!, top: top!, width: right! - left!, height: bottom! - top! })); }
    if (what.length >= 3 && what.every(isPoint)) return new Mask(photo, inside(what, width, height).map((is) => is * 255));
    if (what.length && !what.every((one) => typeof one === 'number')) return new Mask(photo, what.map((one) => maskOf(photo, one).data).reduce((one, two) => join(one, two, width)));
  }
  if (typeof what === 'object') {
    const { bottom, data, left, right, top, ...of } = what as Record<string, unknown>;
    const own = of.width === width && of.height === height ? asCover(what) : null;
    if (own) return new Mask(photo, own.data);
    if (data instanceof Uint8ClampedArray && data.length === Number(of.width) * Number(of.height) * 4) return new Mask(photo, laidIn(photo, (p) => data[p * 4 + 3]!, { left: Number(left) - (photo.left || 0), top: Number(top) - (photo.top || 0), width: Number(of.width), height: Number(of.height) }));
    if ([left, top, right, bottom].every((one) => Number.isFinite(one))) return maskOf(photo, [left, top, right, bottom]);
  }
  throw new Error(`This is no place in the photo. ${HOW}.`);
}

/** `mask[p]` is `mask.data[p]`: programs write it so, and what is undefined would leave their pixels as they were, without a word. */
Object.setPrototypeOf(Mask.prototype, new Proxy(Object.prototype, { get: (own, name, whom: Mask) => { const first = typeof name === 'string' ? name.charCodeAt(0) : 0; return first >= 48 && first <= 57 ? whom.data[Number(name)] : Reflect.get(own, name, whom) as unknown; } }));
/** The same picture of a thing, with the sides where its photo cuts it off, as `Mask.cut` tells them. */
export function withSides<T extends Picture>(photo: Picture, thing: T): T & { readonly cutOff: readonly string[] } {
  const { data, height, left, top, width } = thing, isAt = (x: number, y: number): boolean => data[(y * width + x) * 4 + 3]! >= HALF;
  const along = (length: number, at: (n: number) => boolean): boolean => Array.from({ length }, (_, n) => n).some(at);
  const cutOff = [
    ...(left <= 0 && along(height, (y) => isAt(-left, y)) ? ['left'] : []), ...(top <= 0 && along(width, (x) => isAt(x, -top)) ? ['top'] : []),
    ...(left + width >= photo.width && along(height, (y) => isAt(photo.width - 1 - left, y)) ? ['right'] : []), ...(top + height >= photo.height && along(width, (x) => isAt(x, photo.height - 1 - top)) ? ['bottom'] : []),
  ];
  return Object.assign(thing, { cutOff });
}
