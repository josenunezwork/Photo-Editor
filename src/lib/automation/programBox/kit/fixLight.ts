/** A whole photo lighter or darker, and without the color of the lamp: nothing burns out, black stays black, colors keep their hue. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { samplesOf } from './colorsIn';
import { checkedPicture, cut, inRange, type Box, type Picture } from './pictures';

export interface LightOptions { /** -1 to 1: 0.3 is a little lighter, 0.6 clearly. */ readonly by?: number; /** A place that is white or gray in truth. */ readonly white?: Box }

const LINEAR = Float32Array.from({ length: 256 }, (_, value) => srgbToLinearChannel(value / 255));
const FINE = 4095, SHOWN = Uint8ClampedArray.from({ length: FINE + 1 }, (_, value) => Math.round(linearToSrgbChannel(value / FINE) * 255));
/** Dark values need finer steps than a table of even ones has. */
const FAINT = 0.02, FAINTLY = Uint8ClampedArray.from({ length: FINE + 1 }, (_, value) => Math.round(linearToSrgbChannel(value / FINE * FAINT) * 255));
const shownOf = (value: number): number => (value < FAINT ? FAINTLY[Math.round(Math.max(0, value) / FAINT * FINE)]! : SHOWN[Math.round(Math.min(1, value) * FINE)]!);
const lumaOf = (r: number, g: number, b: number): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/** Of `by` 1 the deep tones get so many times the light. */
const MOST = 5;
/** Below this, in linear light, is noise in the black, which is not lifted as much. */
const BLACK = 0.0012;
/** A photo in good light has its middle here, 0 to 1 as it is shown; by itself it is not made more than so much lighter. */
const USUAL = 0.5, BY_ITSELF = 0.8;
/** Paper that is white in truth is not further off than this under any lamp, and not darker than this. */
const /** Of the cast, as it is told; a rest of it stays, or what another light falls on turns blue. */ TAKEN = 0.85, MOST_CAST = 1.8, LEAST_WHITE = 0.12, BURNT = 251;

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
function castOf(photo: Picture, white: Box): readonly [number, number, number] {
  const { data } = cut(photo, white), sum = [0, 0, 0];
  let count = 0, burnt = 0;
  for (let at = 0; at < data.length; at += 4) if (data[at + 3]! > 250) { count += 1; if (Math.min(data[at]!, data[at + 1]!, data[at + 2]!) > BURNT) burnt += 1; for (let c = 0; c < 3; c += 1) sum[c]! += LINEAR[data[at + c]!]!; }
  const place = 'fixLight(photo, {white: seen(photo, [left, top, right, bottom])}): ';
  if (!count) throw new Error(`${place}nothing is painted there.`);
  const [r, g, b] = sum.map((value) => value / count) as [number, number, number], light = lumaOf(r, g, b), far = Math.max(r, g, b) / Math.max(1e-4, Math.min(r, g, b));
  if (burnt * 2 > count) throw new Error(`${place}that place is pure white already, so it does not tell the color of the lamp. Take one that is pale and a little darker, or leave \`white\` out.`);
  if (light < LEAST_WHITE || far > MOST_CAST ** 2) throw new Error(`${place}that place is ${light < LEAST_WHITE ? 'too dark' : 'of a color of its own'}, so it cannot be white in truth. Take paper, a label, a wall, or leave \`white\` out.`);
  return [(light / r) ** TAKEN, (light / g) ** TAKEN, (light / b) ** TAKEN];
}

export function fixLight<T extends Picture>(photo: T, how: LightOptions = {}): T {
  const wrong = Object.keys(how).find((name) => name !== 'by' && name !== 'white');
  if (wrong) throw new Error(`fixLight takes {by, white}, not ${wrong}.`);
  const of = checkedPicture(photo), cast = how.white ? castOf(of, how.white) : [1, 1, 1] as const, by = how.by === undefined ? how.white ? 0 : usualFor(of) : inRange(how.by, -1, 1, 'by', '0.3 is a little lighter, 0.6 clearly, -0.3 a little darker.');
  const times = MOST ** Math.abs(by), out = new Uint8ClampedArray(of.data.length), { data } = of;
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (alpha === 0) continue;
    let r = LINEAR[data[at]!]! * cast[0], g = LINEAR[data[at + 1]!]! * cast[1], b = LINEAR[data[at + 2]!]! * cast[2];
    const more = timesFor(r, g, b, by, times);
    r *= more; g *= more; b *= more;
    out[at] = shownOf(r); out[at + 1] = shownOf(g); out[at + 2] = shownOf(b); out[at + 3] = alpha;
  }
  return { ...photo, data: out };
}
