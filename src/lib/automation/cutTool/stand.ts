/**
 * Lays a cut thing on a new ground so that it stands there: its foot on a line, no larger than its own pixels allow, in the
 * light of the place, with the shadow where it touches. What would look wrong is refused with the step that mends it. Light
 * and shadow are the ones of Add from Another Photo and of the hand; nothing is asked of a model.
 */
import { boxOf, cut, isEmpty, sized, wider, within } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import type { Side } from '@/lib/automation/askChain/wholeness';
import { standsAt, standingSays } from '@/lib/automation/programBox/kit/contact';
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';
import { castShadow } from '@/lib/hand/castShadow';
import type { HandLightFrom, HandStroke } from '@/lib/hand/contract';
import type { HandTask } from '@/lib/hand/play';
import { lightOfPlace, partOf, type Picture } from '@/lib/layer/fitToPlace';
import { standingShadow } from '@/lib/layer/standingShadow';
import { dimensionText } from '@/lib/shell/copyFormat';
import { createRasterLayer } from '@/model/Layer';

import type { CutThing } from './cutOut';

export interface StandAt {
  readonly centerX: number;
  /** The line of the ground it stands on: its lowest point comes to lie here. */
  readonly foot: number;
  /** Of the thing itself; without either it keeps its size. */
  readonly width?: number;
  readonly height?: number;
  readonly lightFrom?: HandLightFrom;
  /** 0 for none, 1 for a full one. */
  readonly shadow?: number;
  /** Whether it takes the light of the place. A product on an even ground never does: that is paper, not light. */
  readonly light?: boolean;
}
export interface StoodLayer { readonly name: string; readonly left: number; readonly top: number; readonly pixels: Pixels }
export type Stood = { readonly ok: true; /** From the bottom up. */ readonly layers: readonly StoodLayer[]; readonly box: Box; readonly say: readonly string[] } | { readonly ok: false; readonly say: string };

/** Past this it looks soft beside anything sharp. */
const MOST_ENLARGED = 1.3;
/** Long sides of the pictures light and shadow are read from. */
const THING = 512, LIGHT = 256;
/** How far around it the light is read, as a share of its size; and how little a ground differs from place to place that is paper and not a place. */
const ROUND = 0.75, EVEN = 3.5;
/** Between other things the soft shadow of a product on paper looks thin: the light it leaves is taken so many times. */
const IN_A_PLACE = 2.2;
/** A shadow toward one side, in stops at its darkest. */
const STOPS = 2.2;
/** The lowest part of a thing touches the ground, as a share of its height. */
const FOOT = 0.16;

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const numbers = (value: number): string => Math.round(value).toString();

export async function stand(ground: Pixels, thing: CutThing, at: StandAt, signal: AbortSignal = new AbortController().signal): Promise<Stood> {
  const name = `“${thing.thing}”`, solid = boxOf(Uint8Array.from({ length: thing.pixels.width * thing.pixels.height }, (_, p) => thing.pixels.data[p * 4 + 3]!), thing.pixels.width);
  if (!solid) return { ok: false, say: `There is nothing in the cut-out ${name}.` };
  const wide = solid.right - solid.left, high = solid.bottom - solid.top, by = at.height ? at.height / high : at.width ? at.width / wide : 1;
  if (!(by > 0) || ![at.centerX, at.foot].every(Number.isFinite)) return { ok: false, say: 'stand() needs centerX and foot in pixels of the ground, and height or width above 0.' };
  if (by > MOST_ENLARGED) return { ok: false, say: `${name} is ${dimensionText(wide, high)} and would be enlarged ${by.toFixed(1)} times: it gets soft. Make it at most ${numbers(high * MOST_ENLARGED)} high, or the whole picture smaller.` };
  const pixels = by === 1 ? thing.pixels : sized(thing.pixels, { width: Math.max(1, Math.round(thing.pixels.width * by)), height: Math.max(1, Math.round(thing.pixels.height * by)) });
  const left = Math.round(at.centerX - (solid.left + solid.right) / 2 * by), top = Math.round(at.foot) - Math.round(solid.bottom * by), box: Box = { left: left + Math.round(solid.left * by), top: top + Math.round(solid.top * by), right: left + Math.round(solid.right * by), bottom: Math.round(at.foot) };
  const wrong = placedWrong(thing.report.cutOff, box, ground, name);
  if (wrong) return { ok: false, say: wrong };
  const around = within(wider(box, Math.round(Math.max(box.right - box.left, box.bottom - box.top) * ROUND)), ground), isPlace = !isEvenIn(ground, around), say: string[] = [];
  const lit = at.light !== false && isPlace ? inLightOf(pixels, thing.seen, ground, around) : pixels, laid: StoodLayer = { name: thing.thing, left, top, pixels: lit };
  const under = at.shadow === 0 || thing.report.cutOff.includes('bottom') ? [] : await shadowsUnder(ground, laid, box, at, isPlace, signal);
  signal.throwIfAborted();
  if (isPlace) { const edge = standsAt(ground, laid); if (edge && edge.edge > edge.foot) say.push(standingSays(thing.thing, edge, ground.height)); }
  return { ok: true, layers: [...under, laid], box, say };
}

/** Where the photo ended it, it may only lie on that edge of the picture; and nothing whole hangs over one. */
function placedWrong(cutOff: readonly Side[], box: Box, { height, width }: Pixels, name: string): string | null {
  const past: Readonly<Record<Side, number>> = { left: -box.left, top: -box.top, right: box.right - width, bottom: box.bottom - height };
  const free = cutOff.filter((side) => past[side] < 0), over = (Object.keys(past) as Side[]).filter((side) => past[side] > 1 && !cutOff.includes(side));
  if (free.length) return `The photo ends in the middle of ${name} at the ${free.join(' and the ')}: standing free, one would see a flat cut there. Lay that side on the ${free[0]!} edge of the picture (${free[0] === 'bottom' ? `foot: ${numbers(height)}` : free[0] === 'top' ? 'its top at 0' : free[0] === 'left' ? 'its left side at 0' : `its right side at ${numbers(width)}`}), or let the image model complete it first.`;
  return over.length ? `${name} would hang ${over.map((side) => `${numbers(past[side])} pixels over the ${side} edge`).join(' and ')}. Move it or make it smaller.` : null;
}

/** A picture's part on a small copy. */
const small = ({ data, height, width }: Pixels, part: Box, longest: number): Picture => partOf({ width, height, data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, { x: part.left, y: part.top, w: part.right - part.left, h: part.bottom - part.top }, Math.min(1, longest / Math.max(part.right - part.left, part.bottom - part.top)));

/** Paper, a fill or a soft studio sweep, told by how little it changes from one spot to the next. */
function isEvenIn(ground: Pixels, around: Box): boolean {
  const { data, height, width } = small(ground, around, 96);
  let sum = 0, n = 0;
  for (let y = 0; y < height - 1; y += 1) for (let x = 0; x < width - 1; x += 1) { const p = (y * width + x) * 4; for (const q of [p + 4, p + width * 4]) for (let c = 0; c < 3; c += 1) { sum += Math.abs(data[p + c]! - data[q + c]!); n += 1; } }
  return n === 0 || sum / n < EVEN / 3;
}

function inLightOf(pixels: Pixels, seen: Picture, ground: Pixels, around: Box): Pixels {
  const { high, low } = lightOfPlace(seen, small(ground, around, LIGHT), small(ground, { left: 0, top: 0, right: ground.width, bottom: ground.height }, LIGHT)), out: Pixels = { ...pixels, data: pixels.data.slice() };
  const table = [0, 1, 2].map((c) => Uint8Array.from({ length: 256 }, (_, v) => Math.round(255 * Math.min(1, linearToSrgbChannel(low[c]! + (high[c]! - low[c]!) * LINEAR[v]!)))));
  for (let at = 0; at < out.data.length; at += 4) for (let c = 0; c < 3; c += 1) out.data[at + c] = table[c]![out.data[at + c]!]!;
  return out;
}

/** Black, as dark as its alpha says, under the thing: the one it throws, where the side of the light is known, and always the one where it touches. */
async function shadowsUnder(ground: Pixels, laid: StoodLayer, box: Box, { lightFrom, shadow = 1 }: StandAt, isPlace: boolean, signal: AbortSignal): Promise<StoodLayer[]> {
  const throws = lightFrom ? await thrown(ground, laid, box, lightFrom, signal) : null, touches = soft(ground, laid);
  return [throws && { ...faded(throws, 1, shadow), name: `Shadow of ${laid.name}` }, touches && { ...faded(touches, isPlace ? IN_A_PLACE : 1, shadow), name: `${throws ? 'Contact shadow' : 'Shadow'} of ${laid.name}` }].filter((one) => one !== null);
}

function faded(made: Omit<StoodLayer, 'name'>, times: number, shadow: number): Omit<StoodLayer, 'name'> {
  const { data } = made.pixels;
  if (times !== 1 || shadow < 1) for (let p = 3; p < data.length; p += 4) data[p] = Math.round(255 * (1 - (1 - data[p]! / 255) ** times) * Math.min(1, shadow));
  return made;
}

function soft(ground: Pixels, { left, pixels, top }: StoodLayer): Omit<StoodLayer, 'name'> | null {
  const layer = { ...createRasterLayer({ name: '', width: pixels.width, height: pixels.height }), offset: { x: left, y: top } }, all: Box = { left: 0, top: 0, right: pixels.width, bottom: pixels.height };
  const made = standingShadow(layer, small(pixels, all, THING), { w: ground.width, h: ground.height });
  if (!made) return null;
  const whole = sized({ width: made.width, height: made.height, data: new Uint8ClampedArray(made.data) }, { width: made.at.w, height: made.at.h }), part = within({ left: made.at.x, top: made.at.y, right: made.at.x + made.at.w, bottom: made.at.y + made.at.h }, ground);
  return isEmpty(part) ? null : { left: part.left, top: part.top, pixels: cut(whole, { left: part.left - made.at.x, top: part.top - made.at.y, right: part.right - made.at.x, bottom: part.bottom - made.at.y }) };
}

/** Away from a light whose side is known, over the ground as it lies there. */
async function thrown(ground: Pixels, { left, pixels, top }: StoodLayer, box: Box, lightFrom: HandLightFrom, signal: AbortSignal): Promise<Omit<StoodLayer, 'name'> | null> {
  const photo: Pixels = { ...ground, data: ground.data.slice() }, path: { x: number; y: number; press: number }[] = [], high = box.bottom - box.top;
  for (let y = Math.max(0, -top); y < Math.min(pixels.height, ground.height - top); y += 1) for (let x = Math.max(0, -left); x < Math.min(pixels.width, ground.width - left); x += 1) { const from = (y * pixels.width + x) * 4, to = ((y + top) * ground.width + x + left) * 4, a = pixels.data[from + 3]! / 255; for (let c = 0; c < 3; c += 1) photo.data[to + c] = Math.round(photo.data[to + c]! * (1 - a) + pixels.data[from + c]! * a); }
  for (let x = Math.max(0, box.left); x < Math.min(ground.width, box.right); x += Math.max(1, Math.round((box.right - box.left) / 160))) for (let y = Math.min(ground.height, box.bottom) - 1; y >= box.bottom - high * FOOT && y >= 0; y -= 1) if (pixels.data[((y - top) * pixels.width + x - left) * 4 + 3]! >= 128) { path.push({ x: x + 0.5, y: y + 1, press: 1 }); break; }
  if (path.length < 2) return null;
  const { patch } = await castShadow({ photo, scale: Math.max(1, Math.max(photo.width, photo.height) / 640), signal, stroke: { path, hold: 'none', lightFrom, amount: STOPS } as unknown as HandStroke } as unknown as HandTask);
  if (!patch) return null;
  const { rect } = patch, out: Pixels = { width: rect.w, height: rect.h, data: new Uint8ClampedArray(rect.w * rect.h * 4) };
  for (let p = 0; p < rect.w * rect.h; p += 1) {
    if (!patch.data[p * 4 + 3]) continue;
    const under = ((Math.floor(p / rect.w) + rect.y) * photo.width + p % rect.w + rect.x) * 4, c = [0, 1, 2].reduce((most, one) => (photo.data[under + one]! > photo.data[under + most]! ? one : most), 0), was = LINEAR[photo.data[under + c]!]!;
    out.data[p * 4 + 3] = was > 0 ? Math.round(255 * Math.max(0, 1 - LINEAR[patch.data[p * 4 + c]!]! / was)) : 0;
  }
  return { left: rect.x, top: rect.y, pixels: out };
}
