/** A whole photo lighter or darker, and without the color of the lamp: nothing burns out, black stays black, colors keep their hue. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { changedColors } from './byColor';
import { samplesOf } from './colorsIn';
import { checkedPicture, cut, inRange, type Box, type Picture } from './pictures';
import { warmer } from './warmth';

export interface LightOptions { /** -1 to 1: 0.3 is a little lighter, 0.6 clearly. */ readonly by?: number; /** What is white in truth, a place or a thing that was cut out: it gets white. */ readonly white?: Box | Picture; /** -1 to 1: 0.3 a touch warmer, below 0 cooler. Alone it leaves the light as strong as it was. */ readonly warmer?: number }

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const FINE = 4095, SHOWN = Uint8ClampedArray.from({ length: FINE + 1 }, (_, value) => Math.round(linearToSrgbChannel(value / FINE) * 255));
/** Dark values need finer steps than a table of even ones has. */
const FAINT = 0.02, FAINTLY = Uint8ClampedArray.from({ length: FINE + 1 }, (_, value) => Math.round(linearToSrgbChannel(value / FINE * FAINT) * 255));
const shownOf = (value: number): number => (value < FAINT ? FAINTLY[Math.round(Math.max(0, value) / FAINT * FINE)]! : SHOWN[Math.round(Math.min(1, value) * FINE)]!);
const lumaOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Of `by` 1 the deep tones get so many times the light. */
const MOST = 8;
/** Below this, in linear light, is noise in the black, which is not lifted as much. */
const BLACK = 0.0012;
/** A photo in good light has its middle here, 0 to 1 as it is shown; by itself it is not made more than so much lighter. */
const USUAL = 0.5, BY_ITSELF = 0.8;
/** Paper that is white in truth is not further off than this under any lamp, and not darker than this. */
const /** Of the cast. White things are a little warm in truth: with all of it gone the rest of the photo turns too blue. */ TAKEN = 0.95, MOST_CAST = 1.8, LEAST_WHITE = 0.12, BURNT = 251;
/** Of a whole thing that part tells the color of the lamp on which the lamp falls: the rest of it has the color of the room. */
const LIT = 0.5;

/** So light, in linear light, is a white thing in a good photo; from this on a place is meant to be white and not gray; and no photo gets more than so many times its light for it. */
const WHITE = 0.85, NO_WHITE = 0.17, MOST_OPENED = 2, /** Nearer to pure white than this a place begins to burn out. */ NEARLY = 0.86;
/** As a longer exposure would have it: a dark thing beside the white one gets no paler, and what comes near to white runs out softly. */
const opened = (light: number, times: number): number => (times === 1 ? light : Math.min(light * times, 1 - (1 - Math.min(1, light)) ** times));
const lifted = (light: number, times: number): number => { const now = 1 + (times - 1) * light / (light + BLACK); return light * now / (1 + (now - 1) * light); };
const lowered = (light: number, times: number): number => light / (times - (times - 1) * light);

/** By its strongest channel, so that none is pushed past white and a color keeps its hue and its strength. */
const timesFor = (r: number, g: number, b: number, by: number, times: number): number => { const most = Math.min(1, Math.max(r, g, b)); return most <= 0 || by === 0 ? 1 : (by > 0 ? lifted(most, times) : lowered(most, times)) / most; };

/** The step that brings the middle of the photo where it usually lies. */
function usualFor(picture: Picture): number {
  const some = samplesOf(picture).map(([r, g, b]) => [LINEAR[r]!, LINEAR[g]!, LINEAR[b]!] as const), aim = srgbToLinearChannel(USUAL);
  const middle = (by: number): number => { const times = MOST ** by, all = some.map(([r, g, b]) => lumaOf(r, g, b) * timesFor(r, g, b, by, times)).sort((a, b) => a - b); return all[all.length >> 1] ?? 1; }, now = middle(0);
  if (now >= aim * 0.92) throw new Error(`fixLight(photo): this photo is as light as photos usually are (its middle is ${linearToSrgbChannel(now).toFixed(2)}). For more say how much: fixLight(photo, {by: 0.3}).`);
  let low = 0, high = BY_ITSELF;
  for (let turn = 0; turn < 7; turn += 1) { const half = (low + high) / 2; if (middle(half) < aim) low = half; else high = half; }
  return high;
}
/** The lit part of a thing; the rest gets clear. What is burnt out in one channel tells a wrong color and counts only where there is nothing else. */
function litOf(thing: Picture): Uint8ClampedArray {
  const data = new Uint8ClampedArray(thing.data), lights: number[] = [], lightAt = (at: number): number => lumaOf(LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!), isBurnt = (at: number): boolean => Math.max(data[at]!, data[at + 1]!, data[at + 2]!) > BURNT;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 250) lights.push(isBurnt(at) ? -1 : lightAt(at));
  const some = lights.filter((light) => light >= 0).sort((one, other) => one - other);
  if (some.length * 4 < lights.length) return data;
  const from = some[Math.floor(some.length * LIT)]!;
  for (let at = 0; at < data.length; at += 4) if (isBurnt(at) || lightAt(at) < from) data[at + 3] = 0;
  return data;
}
function castOf(photo: Picture, white: Box | Picture): readonly [r: number, g: number, b: number, light: number] {
  const data = 'data' in white ? litOf(white) : cut(photo, white).data, sum = [0, 0, 0];
  let count = 0, burnt = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 250) { count += 1; if (Math.min(data[at]!, data[at + 1]!, data[at + 2]!) > BURNT) burnt += 1; for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[data[at + c]!]!; }
  const place = 'fixLight(photo, {white: seen(photo, [left, top, right, bottom])}): ';
  if (!count) throw new Error(`${place}nothing is painted there.`);
  const [r, g, b] = sum.map((value) => value / count) as [number, number, number], light = lumaOf(r, g, b), far = Math.max(r, g, b) / Math.max(1e-4, Math.min(r, g, b));
  if (burnt * 2 > count) throw new Error(`${place}that place is pure white already, so it does not tell the color of the lamp. Take one that is pale and a little darker, or leave \`white\` out.`);
  if (light < LEAST_WHITE || far > MOST_CAST ** 2) throw new Error(`${place}that place is ${light < LEAST_WHITE ? 'too dark' : 'of a color of its own'}, so it cannot be white in truth. Take paper, a label, a wall, or leave \`white\` out.`);
  return [(light / r) ** TAKEN, (light / g) ** TAKEN, (light / b) ** TAKEN, light];
}

export function fixLight<T extends Picture>(photo: T, { warmer: warm, ...how }: LightOptions = {}): T {
  const wrong = Object.keys(how).find((name) => name !== 'by' && name !== 'white');
  if (wrong) throw new Error(`fixLight takes {by, white, warmer}, not ${wrong}.`);
  if (warm !== undefined) return warmer(how.by === undefined && !how.white ? photo : fixLight(photo, how), warm);
  const of = checkedPicture(photo), cast = how.white ? castOf(of, how.white) : [1, 1, 1, 1] as const, by = how.by === undefined ? how.white ? 0 : usualFor(of) : inRange(how.by, -1, 1, 'by', '0.3 is a little lighter, 0.6 clearly, -0.3 a little darker.');
  // Said how light, that counts; else the white thing is to be white.
  let open = 1;
  if (how.by === undefined && cast[3] > NO_WHITE) while (open < MOST_OPENED && opened(cast[3], open) < WHITE) open += 0.02;
  const times = MOST ** Math.abs(by), out = changedColors(of.data, (red, green, blue, into) => {
    let r = LINEAR[red]!, g = LINEAR[green]!, b = LINEAR[blue]!;
    // What is pure white has no color of the lamp in it: without one taken out it stays white.
    const tinted = 1 - Math.min(1, Math.max(0, (Math.min(r, g, b) - NEARLY) / (1 - NEARLY) * 1.5));
    r *= 1 + (cast[0] - 1) * tinted; g *= 1 + (cast[1] - 1) * tinted; b *= 1 + (cast[2] - 1) * tinted;
    const most = Math.max(r, g, b), more = open > 1 && most > 0 ? opened(most, open) / most : timesFor(r, g, b, by, times);
    r *= more; g *= more; b *= more;
    into[0] = shownOf(r); into[1] = shownOf(g); into[2] = shownOf(b);
  });
  return { ...photo, data: out };
}
