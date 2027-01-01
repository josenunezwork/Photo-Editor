/** The light a thing stood in, and the thing without it: pale stuff gets white again, and the color of the room goes as far as it can be told. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { checkedPicture, type Picture, type Rgb } from './pictures';

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const lightOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** As pale as this and as bright it may be white in truth, where it is so large a share. */
const PALE = 1.32, BRIGHT = 0.3, SHARE = 0.06;
/** How much of a cast goes: it is only guessed, and still less surely where the thing itself has nothing pale. */
const GUESSED = 0.7, FROM_ROOM = 0.4;
/** Where a white is to lie, as light: about 236 of 255, so that a white thing is still seen on a white ground. */
const WHITE = 0.84, MOST_LIFT = 1.25, LOOKED_AT = 60_000;

/** `gain`: what each channel is multiplied by, in light. `lift`: how much brighter it gets in the middle. */
export interface Light { readonly gain: Rgb; readonly lift: number }

/** A gain that makes this color gray and leaves its light as it is, by so much of the way. */
function neutral([r, g, b]: Rgb, by: number): Rgb {
  const light = lightOf(r, g, b), one = (value: number): number => (light / Math.max(1e-4, value)) ** by;
  return [one(r), one(g), one(b)];
}
const spread = ([r, g, b]: Rgb): number => Math.max(r, g, b) / Math.max(1e-4, Math.min(r, g, b));

/** The mean color of the pale, bright part of a picture, where that is large enough to tell. */
function paleOf({ data, height, width }: Picture): Rgb | null {
  const sum = [0, 0, 0], step = Math.max(1, Math.round(width * height / LOOKED_AT));
  let all = 0, pale = 0;
  for (let at = 0; at < data.length; at += 4 * step) {
    if (data[at + 3]! < 250) continue;
    all += 1;
    const one: Rgb = [LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!];
    // Burnt out it says nothing of the light.
    if (lightOf(...one) < BRIGHT || Math.min(...one) > 0.95 || spread(one) > PALE) continue;
    pale += 1; for (let c = 0; c < 3; c += 1) sum[c]! += one[c]!;
  }
  return pale > all * SHARE ? [sum[0]! / pale, sum[1]! / pale, sum[2]! / pale] : null;
}

/** The light that a thing stood in, as its own pale part and its room tell it. */
export function lightOn(photo: Picture, thing: Picture): Light {
  const own = paleOf(thing), room = paleOf(photo);
  if (!own) return { gain: room ? neutral(room, FROM_ROOM) : [1, 1, 1], lift: 1 };
  // Cream, ivory and sand are pale and warm of their own: warm goes only as far as the whole room is warm.
  const isWarm = own[0] > own[2], isRoomToo = room !== null && room[0] > room[2] === isWarm;
  const by = !isWarm ? GUESSED : isRoomToo ? GUESSED * Math.min(1, (spread(room) - 1) / Math.max(0.01, spread(own) - 1)) * 0.6 : 0;
  return { gain: neutral(own, by), lift: Math.min(MOST_LIFT, Math.max(1, WHITE / Math.max(0.05, lightOf(...own)))) };
}

/** The thing in that light no more. Its own light and shade stay, and what is burnt out stays white. */
export function relit<T extends Picture>(thing: T, { gain, lift }: Light): T {
  if (lift === 1 && gain.every((one) => Math.abs(one - 1) < 0.004)) return thing;
  const from = checkedPicture(thing).data, data = from.slice(), steps = 4096, back = Uint8Array.from({ length: steps + 1 }, (_, value) => Math.round(255 * linearToSrgbChannel(value / steps)));
  for (let at = 0; at < data.length; at += 4) {
    if (!data[at + 3]) continue;
    const r = LINEAR[from[at]!]!, g = LINEAR[from[at + 1]!]!, b = LINEAR[from[at + 2]!]!, light = lightOf(r, g, b);
    // A bend, and no blow: dark stays dark, the middle gets all of it, and the brightest runs out before it is burnt.
    const by = light > 0 ? Math.min(light * lift, 1 - (1 - light) ** lift) / light : 1, burnt = Math.max(0, Math.min(1, (Math.min(r, g, b) - 0.9) * 10));
    const channel = (value: number, one: number): number => back[Math.round(steps * Math.min(1, value * by * (one + (1 - one) * burnt)))]!;
    data[at] = channel(r, gain[0]); data[at + 1] = channel(g, gain[1]); data[at + 2] = channel(b, gain[2]);
  }
  return { ...thing, data };
}
