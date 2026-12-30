/**
 * A cut-out thing in the light of the photo it was laid on: as bright and as warm as things are there. Paper is no light: on an even ground the thing comes back as it was.
 */
import { lightOfPlace, partOf, type Picture, type Rect } from '@/lib/layer/fitToPlace';
import { deltaE2000Lab, encodeLinear, linearRgbToLab, median, SRGB8_TO_LINEAR as LINEAR, srgb8ToLab } from '@/lib/marketplace/color';
import { dilate } from '@/lib/marketplace/morphology';

/** Straight sRGB bytes; `left` and `top` say where it lies on the canvas. */
export interface Laid { readonly width: number; readonly height: number; readonly left: number; readonly top: number; readonly data: Uint8ClampedArray<ArrayBuffer> }
type Rgb = readonly [number, number, number];

/** Long sides of the small copies; how far around the thing its light is read, as a share of its size (as in cutTool/stand.ts). */
const THING = 512, PLACE = 640, WHOLE = 256, ROUND = 0.75;
/** The ring beside the thing, in pixels of the small copy: the first ones may hold its rim. */
const RIM = 2, BAND = 16;
/** Fewer pixels than this tell nothing. */
const TELLING = 64;
/** Spread of L*: real places, measured, lie well above it; paper, a fill and a studio sweep below. */
const PAPER = 2;
/** Gray on the thing shows its own light. A cast moves gray away from zero, so it is looked for around the middle of all that is pale. */
const PALE = 20, GRAY = 8, GRAYS = 200, DARK = 15, BURNT = 97;
/** A glint is this light (linear) and has little color; it keeps so much of itself. More of a thing than GLINTS is white paint. */
const GLINT = 0.72, GLINT_RISE = 0.24, GLINT_COLOR = 0.35, GLINT_KEEPS = 0.85, GLINTS = 0.03;
/** Skin takes a third of the tint: 2 of 6 steps of Lab were the most that still looked healthy. */
const SKIN = 1 / 3;
/** Mean CIEDE2000 below which the two lights are too alike to tell which is right. */
const ALIKE = 4;
/** Dimmed further than this a white thing is no longer white, but gray. */
const DULL = 0.65;

const held = (value: number, low: number, high: number): number => Math.min(high, Math.max(low, value));
const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const small = ({ data, height, width }: Laid, part: Rect, edge: number): Picture => partOf({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, part, Math.min(1, edge / Math.max(part.w, part.h)));

function glintOf(r: number, g: number, b: number): number {
  const light = lightOf(r, g, b);
  if (light <= GLINT) return 0;
  const most = Math.max(r, g, b), t = Math.min(1, (light - GLINT) / GLINT_RISE);
  return t * t * (3 - 2 * t) * (1 - Math.min(1, (most - Math.min(r, g, b)) / most / GLINT_COLOR));
}

/** 0 to 1. Wood and cardboard lie in the same range, so its ends are soft: hard ones would show as specks. */
function skinOf(r: number, g: number, b: number): number {
  if (r <= g || r <= b) return 0;
  const lab = linearRgbToLab(r, g, b), inside = (value: number, low: number, high: number, soft: number): number => held(Math.min(value - low, high - value) / soft, 0, 1);
  return Math.min(inside(lab.l, 20, 92, 5), inside(Math.hypot(lab.a, lab.b), 7, 52, 5), inside(Math.atan2(lab.b, lab.a) * 180 / Math.PI, 18, 76, 8));
}

/** What `lightOfPlace` reads of a thing without its own photo: the thing, and as its surroundings what is gray on it, or plain gray where nothing is: most product photos are balanced. */
function readable({ data }: Picture, solid: readonly number[]): Picture {
  const labs = solid.map((p) => ({ p, lab: srgb8ToLab(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!) })), pale = labs.filter(({ lab: { a, b, l } }) => l > DARK && l < BURNT && Math.hypot(a, b) < PALE);
  const a0 = median(pale.map(({ lab }) => lab.a)), b0 = median(pale.map(({ lab }) => lab.b)), grays = pale.filter(({ lab: { a, b } }) => Math.hypot(a - a0, b - b0) < GRAY);
  const beside = grays.length >= GRAYS ? grays.map(({ p }) => p) : null, count = solid.length + (beside?.length ?? TELLING), out = new Uint8Array(count * 4).fill(32);
  solid.forEach((p, n) => { out.set(data.subarray(p * 4, p * 4 + 3), n * 4); out[n * 4 + 3] = 255; });
  for (let n = solid.length; n < count; n += 1) { const p = beside?.[n - solid.length]; if (p !== undefined) out.set(data.subarray(p * 4, p * 4 + 3), n * 4); out[n * 4 + 3] = 0; }
  return { width: count, height: 1, data: out };
}

/** `photo` is without the thing and its shadow. The very same thing comes back where there is nothing to do. */
export function inLight<T extends Laid>(thing: T, photo: Laid): T {
  const { data, height, width } = thing, left = thing.left - photo.left, top = thing.top - photo.top, room = Math.round(Math.max(width, height) * ROUND);
  const x0 = Math.max(0, left - room), y0 = Math.max(0, top - room), w = Math.min(photo.width, left + width + room) - x0, h = Math.min(photo.height, top + height + room) - y0;
  if (w < 8 || h < 8) return thing;
  const place = small(photo, { x: x0, y: y0, w, h }, PLACE), across = (p: number): number => (x0 + (p % place.width + 0.5) * w / place.width - left) / width, down = (p: number): number => (y0 + (Math.floor(p / place.width) + 0.5) * h / place.height - top) / height;
  const inside = Uint8Array.from({ length: place.width * place.height }, (_, p) => { const x = Math.floor(across(p) * width), y = Math.floor(down(p) * height); return x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3]! >= 128 ? 1 : 0; });
  const near = dilate(inside, place.width, place.height, RIM), far = dilate(inside, place.width, place.height, RIM + BAND), ring: number[] = [];
  for (let p = 0; p < far.length; p += 1) {
    if (!far[p] || near[p] || place.data[p * 4 + 3]! <= 204) continue;
    ring.push(srgb8ToLab(place.data[p * 4]!, place.data[p * 4 + 1]!, place.data[p * 4 + 2]!).l);
  }
  const own = small(thing, { x: 0, y: 0, w: width, h: height }, THING), solid: number[] = [];
  for (let p = 0; p < own.width * own.height; p += 1) if (own.data[p * 4 + 3]! > 204) solid.push(p);
  if (ring.length < TELLING || solid.length < TELLING) return thing;
  const mean = ring.reduce((sum, l) => sum + l, 0) / ring.length;
  if (Math.sqrt(ring.reduce((sum, l) => sum + (l - mean) ** 2, 0) / ring.length) < PAPER) return thing;

  // Its lift of black is left out: a bright room without a dark corner passes for a faded photo, and a black thing would turn gray.
  const { high, low } = lightOfPlace(readable(own, solid), place, small(photo, { x: 0, y: 0, w: photo.width, h: photo.height }, WHOLE)), gain = (c: 0 | 1 | 2): number => (high[c] - low[c]) / (1 - low[c]);
  const read = lightOf(gain(0), gain(1), gain(2)), level = Math.max(DULL, read), tint: Rgb = [gain(0) / read, gain(1) / read, gain(2) / read], isTinted = Math.max(...tint) - Math.min(...tint) > 0.01;
  const linearAt = (p: number): Rgb => [LINEAR[own.data[p * 4]!]!, LINEAR[own.data[p * 4 + 1]!]!, LINEAR[own.data[p * 4 + 2]!]!];
  const keeps = solid.filter((p) => glintOf(...linearAt(p)) > 0).length > solid.length * GLINTS ? 0 : GLINT_KEEPS, now = [0, 0, 0];
  const light = (r: number, g: number, b: number): void => {
    const keep = keeps && keeps * glintOf(r, g, b), much = isTinted ? 1 - skinOf(r, g, b) * (1 - SKIN) : 0;
    now[0] = r * (keep + (1 - keep) * level * (1 + (tint[0] - 1) * much));
    now[1] = g * (keep + (1 - keep) * level * (1 + (tint[1] - 1) * much));
    now[2] = b * (keep + (1 - keep) * level * (1 + (tint[2] - 1) * much));
  };
  let moved = 0, looked = 0;
  for (let n = 0; n < solid.length; n += 5) {
    const p = solid[n]!, was = linearAt(p);
    light(...was);
    moved += deltaE2000Lab(linearRgbToLab(...was), linearRgbToLab(Math.min(1, now[0]!), Math.min(1, now[1]!), Math.min(1, now[2]!)));
    looked += 1;
  }
  if (moved / looked < ALIKE) return thing;

  const out = data.slice();
  for (let at = 0; at < data.length; at += 4) {
    if (!data[at + 3]) continue;
    light(LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!);
    out[at] = encodeLinear(now[0]!); out[at + 1] = encodeLinear(now[1]!); out[at + 2] = encodeLinear(now[2]!);
  }
  return { ...thing, data: out };
}
