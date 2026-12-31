/** What the steps of front 4 alone are made of (photoChain.ts): each is one call into the deep floor, which a line is handed and this file never imports, and the laying of what that gives. */
import type { PixelKit } from '@/lib/automation/programBox/pixelKit/pixelKit';

import { Calm, marginOf, meet } from './lettering/place';
import { SOFT } from './castShadow';
import type { LightFrom, ShadowHow } from './lineFront';
import { laidAt } from './lineAdd';
import type { Mask } from './maskOf';
import { HALF } from './maskPixels';
import { blankPicture, inkBox, inRange, type Box, type Picture } from './pictures';

type Point = readonly [number, number];
const run = (px: PixelKit, name: string, ...given: readonly unknown[]): Picture => (px[name] as unknown as (...all: readonly unknown[]) => Picture)(...given);

/** The sliders: what `by` says, and what a person is told above and below 0. */
export const SLIDERS = {
  contrast: ['0.3 is a little more contrast, -0.3 a little flatter.', 'it has more contrast now', 'it has less contrast now'],
  saturation: ['0.3 is a little more color, -1 leaves only grays.', 'its colors are stronger now', 'its colors are paler now'],
  warmth: ['0.3 is a touch warmer, -0.3 a touch cooler.', 'its light is warmer now', 'its light is cooler now'],
  sharpen: ['0.5 is clearly crisp without halos, -0.5 clearly softer.', 'it is crisper now', 'it is softer now'],
  shadows: ['0.4 opens the dark tones, -0.4 deepens them.', 'its dark tones are lighter now', 'its dark tones are deeper now'],
  highlights: ['-0.4 brings the light tones back, 0.4 lifts them.', 'its light tones are lighter now', 'its light tones are softer now'],
} as const;
export type Slider = keyof typeof SLIDERS;
/** At -1 a photo is softened by so many pixels as they are seen. */
const SOFTEST = 9;
export const sliderIn = (name: Slider, by: number): number => inRange(by, -1, 1, `${name}(by)`, `It is a slider from -1 to 1, and 0 changes nothing: ${SLIDERS[name][0]}`);
/** `unit`: how many pixels of the photo one is that was seen. */
export const slid = (px: PixelKit, photo: Picture, name: Slider, by: number, unit: number): Picture => (name === 'sharpen' && by < 0 ? run(px, 'blur', photo, -by * SOFTEST * unit) : name === 'shadows' || name === 'highlights' ? run(px, 'adjust', photo, { [name]: by }) : run(px, name, photo, by));
export const effectIn = (called: string, by: number, hint: string): number => inRange(by, 0, 1, called, hint);

/** A thing, words or a picture by itself, and what it lies on; null where it is all there is. */
export interface Subject { readonly over: Picture; readonly under: Picture | null }
/** `by`: how far the photo moved, for a picture that has grown. */
export interface Laid { readonly photo: Picture; readonly left: number; readonly top: number }
/** The thing over what is laid below it. Where there is nothing but clear ground around it the picture grows as far as that needs; a photo keeps its size. */
export function laidBelow({ over, under }: Subject, below: Picture, size: { readonly width: number; readonly height: number }, canGrow: boolean): Laid {
  const ink = canGrow ? inkBox(below) : null, grown = ink ? { left: Math.min(0, ink.left), top: Math.min(0, ink.top), right: Math.max(size.width, ink.right), bottom: Math.max(size.height, ink.bottom) } : { left: 0, top: 0, right: size.width, bottom: size.height };
  const left = -grown.left, top = -grown.top, moved = (one: Picture): Picture => ({ ...one, left: one.left + left, top: one.top + top }), isAsIs = !left && !top && grown.right === size.width && grown.bottom === size.height;
  const ground = under && isAsIs ? under : ((): Picture => { const clear = blankPicture(grown.right - grown.left, grown.bottom - grown.top); return under ? laidAt(clear, { ...under, left, top }) : clear; })();
  return { photo: laidAt(laidAt(ground, moved(below)), moved(over)), left, top };
}
/** A drop shadow by itself, in the pixels of the picture. */
export function dropped(px: PixelKit, over: Picture, given: ShadowHow, unit: number): Picture {
  const { down = 8, right = 0, soft = 16, strength = 0.35 } = droppedFrom(given);
  const whole = run(px, 'dropShadow', over, { right: right * unit, down: down * unit, blur: soft * unit, opacity: strength }), { data, height, left, top, width } = whole, out = new Uint8ClampedArray(data.length), alone = blankPicture(width, height, left, top);
  // The thing itself is laid over it again: here only what lies outside of it counts, or its soft rim would count twice.
  const cast = run(px, 'dropShadow', { ...over, data: blackOf(over) }, { right: right * unit, down: down * unit, blur: soft * unit, opacity: strength });
  for (let at = 3; at < out.length; at += 4) { const x = (at >> 2) % width + left - over.left, y = Math.floor((at >> 2) / width) + top - over.top, own = x >= 0 && y >= 0 && x < over.width && y < over.height ? over.data[(y * over.width + x) * 4 + 3]! / 255 : 0, all = cast.data[at]! / 255; out[at] = own >= 1 ? 0 : Math.round(255 * Math.max(0, (all - own) / (1 - own))); }
  return { ...alone, data: out };
}
const blackOf = ({ data }: Picture): Uint8ClampedArray<ArrayBuffer> => { const out = new Uint8ClampedArray(data.length); for (let at = 3; at < data.length; at += 4) out[at] = data[at]!; return out; };
/** How far a shadow leans to the right on the ground when the light comes from there: 1 is half the height of its thing. */
const LEANS: Readonly<Record<LightFrom, number>> = { left: 1.1, right: -1.1, top: 0, 'top left': 0.55, 'top right': -0.55 };
/** `soft` up to this is a share, and half of it is as soft as a shadow is by itself. */
const SHARE = 1, SHARES = 2;
/** On the ground: what the kit's own cast shadow takes for it. `unit`: how many pixels of the picture one is that was seen. */
export function castBy({ from, soft }: ShadowHow, { height, width }: Picture, unit: number): { readonly toRight?: number; readonly softer?: number } {
  return { ...(from === undefined ? {} : { toRight: LEANS[from] }), ...(soft === undefined ? {} : { softer: soft <= SHARE ? soft * SHARES : soft * unit / 2 / (Math.max(width, height) * SOFT) }) };
}
/** Of words and of a picture that was laid on, which stand on nothing: it falls away from the light. */
export const droppedFrom = ({ from, ...how }: ShadowHow): ShadowHow => (from === undefined || how.right !== undefined ? how : { ...how, right: from === 'top' ? 0 : from.includes('left') ? 10 : -10 });
/** What `shadow` of a line or of `place` was given: true, how strong, or all of it. */
export function shadowIn(given: unknown, called: string): ShadowHow | null {
  if (given === undefined || given === false) return null;
  const how = given === true ? {} : typeof given === 'number' ? { strength: given } : given as ShadowHow, known = ['strength', 'soft', 'right', 'down', 'from'], strange = Object.keys(how).filter((name) => !known.includes(name));
  if (typeof given === 'string' || strange.length) throw new Error(`${called} takes {${known.join(', ')}}${strange.length ? `, and not ${strange.join(', ')}` : ''}. Like {strength: 0.4, soft: 16, down: 8}.`);
  if (how.strength !== undefined) inRange(how.strength, 0, 1, `${called}: strength`, '0.35 is a light shadow, 1 a dark one.');
  if (how.soft !== undefined) inRange(how.soft, 0, 400, `${called}: soft`, 'It counts the pixels of a line: 0 is a hard edge, 16 a soft one.');
  if (how.from !== undefined && !Object.hasOwn(LEANS, how.from)) throw new Error(`${called}: from is the side the light comes from, ${Object.keys(LEANS).map((one) => `'${one}'`).join(', ')}, and the shadow falls to the other side.`);
  for (const side of ['right', 'down'] as const) if (how[side] !== undefined) inRange(how[side], -1000, 1000, `${called}: ${side}`, 'It counts the pixels of a line, and below 0 the shadow falls to the other side.');
  return how;
}

/** The mirror image of a thing below it, without the thing. */
export function mirrorBelow(px: PixelKit, thing: Picture, strength: number): Picture {
  const both = run(px, 'reflection', thing, { strength }), data = new Uint8ClampedArray(both.data);
  for (let y = 0; y < Math.min(both.height, thing.height); y += 1) for (let x = 0; x < Math.min(both.width, thing.width); x += 1) if (thing.data[(y * thing.width + x) * 4 + 3]) data[(y * both.width + x) * 4 + 3] = 0;
  return { ...both, data };
}
/** The corner of a photo where the least is going on, as `px.calmest` has it; null where none is free. */
export function calmCorner(px: PixelKit, photo: Picture, size: { readonly width: number; readonly height: number }, keep: readonly Mask[]): Box | null {
  try { return (px.calmest as unknown as (...all: readonly unknown[]) => Box)(photo, size, { corners: true, margin: CORNER_MARGIN, ...(keep.length ? { keep } : {}) }); } catch (error) { if (error instanceof Error && /^calmest\(/u.test(error.message)) return null; throw error; }
}
/** As far from the edges as words and badges stand. */
export const CORNER_MARGIN = 0.06;

/** Dark or white, whichever is read better over what lies along this way. */
export function lineColor({ data, height, width }: Picture, [x1, y1]: Point, [x2, y2]: Point): string {
  let sum = 0;
  for (let n = 0; n <= 40; n += 1) { const x = Math.min(width - 1, Math.max(0, Math.round(x1 + (x2 - x1) * n / 40))), y = Math.min(height - 1, Math.max(0, Math.round(y1 + (y2 - y1) * n / 40))), at = (y * width + x) * 4; sum += 0.2126 * data[at]! + 0.7152 * data[at + 1]! + 0.0722 * data[at + 2]!; }
  return sum / 41 > 120 ? '#1a1a1a' : '#ffffff';
}
/** From the middle of a thing toward a point, the last place on it, and `gap` more. */
export function rimToward({ box, data, width }: Mask, [toX, toY]: Point, gap: number): Point {
  const [x, y] = middleOf(box), far = Math.hypot(toX - x, toY - y) || 1, [dx, dy] = [(toX - x) / far, (toY - y) / far];
  let last = 0;
  for (let at = 0; at <= far; at += 1) { const px = Math.round(x + dx * at), py = Math.round(y + dy * at); if (px >= box.left && py >= box.top && px < box.right && py < box.bottom && data[py * width + px]! >= HALF) last = at; }
  return [x + dx * Math.min(far, last + gap), y + dy * Math.min(far, last + gap)];
}
export const middleOf = ({ bottom, left, right, top }: Box): Point => [(left + right) / 2, (top + bottom) / 2];
/** A spot that lies on it: its middle, or what of it is nearest to that. */
export function spotOn({ box, data, width }: Mask): Point {
  const [x, y] = middleOf(box);
  let best: Point = [x, y], least = Infinity;
  for (let v = box.top; v < box.bottom; v += 1) for (let u = box.left; u < box.right; u += 1) if (data[v * width + u]! >= HALF) { const off = Math.hypot(u + 0.5 - x, v + 0.5 - y); if (off < least) { least = off; best = off < 1 ? [x, y] : [u + 0.5, v + 0.5]; } }
  return best;
}

/** Where words stand by a line, off what stays free and in the photo, where the least is going on; null where nowhere. */
export function besideLine(photo: Picture, [x1, y1]: Point, [x2, y2]: Point, words: { readonly width: number; readonly height: number }, gap: number, keep: readonly Mask[]): Box | null {
  const long = Math.hypot(x2 - x1, y2 - y1) || 1, [nx, ny] = [-(y2 - y1) / long, (x2 - x1) / long], edge = marginOf(photo) * 0.25, calm = new Calm(photo), boxes = keep.map(({ box }) => box);
  // So far off that the line does not touch the box of the words, however it slants.
  const off = (Math.abs(nx) * words.width + Math.abs(ny) * words.height) / 2 + gap;
  let best: Box | null = null, least = Infinity;
  for (const share of [0.5, 0.35, 0.65, 0.2, 0.8]) for (const side of [1, -1]) {
    const left = x1 + (x2 - x1) * share + nx * off * side - words.width / 2, top = y1 + (y2 - y1) * share + ny * off * side - words.height / 2, box = { left, top, right: left + words.width, bottom: top + words.height };
    if (left < edge || top < edge || box.right > photo.width - edge || box.bottom > photo.height - edge || boxes.some((one) => meet(one, box))) continue;
    const { over, rough, uneven } = calm.at(box), going = 5 * rough + 1.6 * uneven + 16 * over + Math.abs(share - 0.5) * 0.6;
    if (going < least - 1e-6) { least = going; best = box; }
  }
  return best;
}
/** A line with a short stroke across each of its ends. */
export function withEnds(px: PixelKit, photo: Picture, [x1, y1]: Point, [x2, y2]: Point, color: string, width: number): Picture {
  const long = Math.hypot(x2 - x1, y2 - y1) || 1, half = Math.max(width * 2.5, 5), [nx, ny] = [-(y2 - y1) / long * half, (x2 - x1) / long * half];
  return ([[[x1, y1], [x2, y2]], [[x1 - nx, y1 - ny], [x1 + nx, y1 + ny]], [[x2 - nx, y2 - ny], [x2 + nx, y2 + ny]]] as const).reduce((now, [from, to]) => run(px, 'line', now, from, to, { color, width }), photo);
}
