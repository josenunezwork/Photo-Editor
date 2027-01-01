/** A whole photo lighter or darker, and without the color of the lamp: nothing burns out, black stays black, colors keep their hue. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { changedColors } from './byColor';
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
/**
 * What a camera got of the light is told by the brightest half hundredth of a photo, by its strongest channel in linear light: in photos in good light that is 0.7 or more, whatever stands there. Below DARK a photo may be too dark, and then it is brought to GOOD.
 * Where next to nothing is lighter than its plain ground, as with a black bag, that ground may be gray in truth. It is taken for gray where a buckle or a button shines out of it (SHINES), and where it is as gray as studio paper is (GRAY). From there on it stays as it is, darker it is made pale (PALE) and not white. A person who names it as white settles it.
 */
const DARK = 0.53, GOOD = 0.83, PALE = 0.55, GRAY = [0.15, 0.27] as const, BESIDE = 1.25, SHINES = 1.3, /** Beside pale paper nothing can be so many times lighter: then such a ground is gray, and the light is right. Boards are less even than paper. */ PALER = 1.8, PAPER = 1.4;
/** So many times the light a clean photo bears, and a grainy one: grain is how much two neighbors in the calmest parts differ, as a share of their light. What then is still below LOOKS_DARK is told. */
const MOST_TIMES = 24, MOST_IN_GRAIN = 6, CLEAN = 0.075, GRAINY = 0.11, CALM = 0.3, LOOKS_DARK = 0.6;
/** A plain ground that is so dark, and so many times darker than what shines before it, was chosen so; a scene has to be darker yet. */
const BLACK_GROUND = 0.03, PLAINLY = 6, IN_SCENE = 20, EVEN = 2.5;
/** A lamp in the night, and the blue of it. */
const LAMP = 0.6, NIGHT_BLUE = 2.2;
/** From here on what comes near to white runs out softly. */
const KNEE = 0.8;
/** Paper that is white in truth is not further off than this under any lamp, and not darker than this. */
const /** Of the cast. White things are a little warm in truth: with all of it gone the rest of the photo turns too blue. */ TAKEN = 0.9, MOST_CAST = 1.8, LEAST_WHITE = 0.12, BURNT = 251;
/** Of a whole thing that part tells the color of the lamp on which the lamp falls: the rest of it has the color of the room. */
const LIT = 0.5;

/** So light, in linear light, is a white thing in a good photo; from this on a place is meant to be white and not gray; and no photo gets more than so many times its light for it. */
const WHITE = 0.85, NO_WHITE = 0.17, MOST_OPENED = 2, /** Nearer to pure white than this a place begins to burn out. */ NEARLY = 0.86, /** Darker than this what was to be white still looks gray. */ LOOKS_WHITE = 0.72;
/** As a longer exposure would have it: a dark thing beside the white one gets no paler, and what comes near to white runs out softly. */
const opened = (light: number, times: number): number => (times === 1 ? light : Math.min(light * times, 1 - (1 - Math.min(1, light)) ** times));
const lifted = (light: number, times: number): number => { const now = 1 + (times - 1) * light / (light + BLACK); return light * now / (1 + (now - 1) * light); };
const lowered = (light: number, times: number): number => light / (times - (times - 1) * light);

/** By its strongest channel, so that none is pushed past white and a color keeps its hue and its strength. */
const timesFor = (r: number, g: number, b: number, by: number, times: number): number => { const most = Math.min(1, Math.max(r, g, b)); return most <= 0 || by === 0 ? 1 : (by > 0 ? lifted(most, times) : lowered(most, times)) / most; };

/** As a longer exposure would have it: everything gets the same times the light, only the noise in the black less, and nothing burns out. */
function exposed(light: number, times: number): number {
  const much = light * (1 + (times - 1) * light / (light + BLACK)), over = (much - KNEE) / (1 - KNEE);
  return over <= 0 ? much : KNEE + (1 - KNEE) * over / (1 + over);
}

/** A white thing is the lightest in a photo, or nearly: where something shines so many times more, what was named is gray. */
const LIGHTEST = 1.6;
/** 'enough': as light as photos usually are. 'meant': dark, and it looks chosen. 'still dark': it got all the light that it bears. 'gray ground': nothing is lighter than its ground, so nobody can see whether that is white. 'gray': what was named as white lost its tint and is gray. 'made white': it was the lightest in a dark photo, so all of it got lighter. */
export type LightWord = 'enough' | 'meant' | 'still dark' | 'gray ground' | 'gray' | 'made white';
const SAMPLES = 160, BORDER = 0.04;
/** How many times the light a photo lacks. Its border tells of its ground. A thing that was cut out has none: a black one is known by its gleam alone. */
function lacking({ data, height, width }: Picture, white: number | null): { readonly times: number; readonly word: LightWord | null; /** What was named as white tells how many. */ readonly isByWhite?: boolean } {
  const step = Math.max(1, Math.floor(Math.min(width, height) / SAMPLES)), rim = Math.min(width, height) * BORDER, all: number[] = [], ground: number[] = [], grain: number[] = [], colors: (readonly [light: number, red: number, blue: number])[] = [];
  let edge = 0;
  for (let y = step >> 1; y < height; y += step) for (let x = step >> 1; x < width; x += step) {
    const at = (y * width + x) * 4, isRim = x < rim || y < rim || x >= width - rim || y >= height - rim;
    if (isRim) edge += 1;
    if (data[at + 3]! <= 250) continue;
    const red = LINEAR[data[at]!]!, blue = LINEAR[data[at + 2]!]!, light = Math.max(red, LINEAR[data[at + 1]!]!, blue);
    all.push(light); colors.push([light, red, blue]);
    if (isRim) ground.push(light);
    if (x + 1 < width && data[at + 7]! > 250 && light > BLACK) grain.push(Math.abs(light - Math.max(LINEAR[data[at + 4]!]!, LINEAR[data[at + 5]!]!, LINEAR[data[at + 6]!]!)) / light);
  }
  const upTo = (one: number, other: number): number => one - other, part = (list: readonly number[], share: number): number => list[Math.min(list.length - 1, Math.floor(list.length * share))] ?? 1;
  all.sort(upTo); ground.sort(upTo);
  const top = part(all, 0.995);
  if (top >= DARK) return { times: 1, word: 'enough' };
  grain.sort(upTo);
  const rough = Math.min(1, Math.max(0, (part(grain, CALM) - CLEAN) / (GRAINY - CLEAN))), bears = MOST_TIMES + (MOST_IN_GRAIN - MOST_TIMES) * rough;
  const told = (to: number, word: LightWord | null): { readonly times: number; readonly word: LightWord | null } => { const times = Math.max(1, Math.min(bears, to / Math.max(1e-4, top))); return { times, word: top * times < Math.min(LOOKS_DARK, to * 0.9) ? 'still dark' : word }; };
  if (white !== null && top < white * LIGHTEST) return { ...told(WHITE * top / white, 'made white'), isByWhite: true };
  if (ground.length * 2 <= edge) return part(all, 0.5) * PLAINLY < top ? { times: 1, word: 'meant' } : told(PALE, null);
  const middle = part(ground, 0.5), isPlain = part(ground, 0.9) < EVEN * part(ground, 0.1);
  if (middle < BLACK_GROUND && middle * (isPlain ? PLAINLY : IN_SCENE) < top) return { times: 1, word: 'meant' };
  const isMiddle = middle >= GRAY[0] && middle < GRAY[1];
  if (isMiddle && top > middle * PALER && part(ground, 0.9) < PAPER * part(ground, 0.1)) return { times: 1, word: 'enough' };
  if (isPlain && top < middle * BESIDE) {
    const isGray = part(all, 0.999) > middle * SHINES || isMiddle;
    if (isGray) return middle >= GRAY[0] ? { times: 1, word: 'gray ground' } : told(PALE, 'gray ground');
  }
  if (!isPlain) {
    const from = part(all, 0.97), lit = colors.filter(([light]) => light >= from), sum = (c: 1 | 2): number => lit.reduce((so, one) => so + one[c], 0);
    if (part(all, 0.999) >= LAMP || sum(2) > NIGHT_BLUE * sum(1)) return { times: 1, word: 'meant' };
  }
  return told(GOOD, null);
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

/** The photo in its new light, and what is to be said of it. One that is light enough, or dark as it was meant, comes back as it is. */
export function mendedLight<T extends Picture>(photo: T, { warmer: warm, ...how }: LightOptions = {}): { readonly made: T; readonly word: LightWord | null } {
  const wrong = Object.keys(how).find((name) => name !== 'by' && name !== 'white');
  if (wrong) throw new Error(`fixLight takes {by, white, warmer}, not ${wrong}.`);
  if (warm !== undefined) { const { made, word } = how.by === undefined && !how.white ? { made: photo, word: null } : mendedLight(photo, how); return { made: warmer(made, warm), word }; }
  const of = checkedPicture(photo), cast = how.white ? castOf(of, how.white) : [1, 1, 1, 1] as const, by = how.by === undefined ? 0 : inRange(how.by, -1, 1, 'by', '0.3 is a little lighter, 0.6 clearly, -0.3 a little darker.');
  // Said how light, that counts; else the white thing is to be white.
  let open = 1, lacks: ReturnType<typeof lacking> = how.by === undefined ? lacking(of, how.white ? cast[3] : null) : { times: 1, word: null };
  if (how.by === undefined && how.white && cast[3] > NO_WHITE && !lacks.isByWhite) {
    lacks = { times: 1, word: null };
    while (open < MOST_OPENED && opened(cast[3], open) < WHITE) open += 0.02;
  }
  if (!how.white && lacks.times === 1 && lacks.word) return { made: photo, word: lacks.word };
  const times = MOST ** Math.abs(by), out = changedColors(of.data, (red, green, blue, into) => {
    let r = LINEAR[red]!, g = LINEAR[green]!, b = LINEAR[blue]!;
    // What is pure white has no color of the lamp in it: without one taken out it stays white.
    const tinted = 1 - Math.min(1, Math.max(0, (Math.min(r, g, b) - NEARLY) / (1 - NEARLY) * 1.5));
    r *= 1 + (cast[0] - 1) * tinted; g *= 1 + (cast[1] - 1) * tinted; b *= 1 + (cast[2] - 1) * tinted;
    const strongest = Math.max(r, g, b), more = strongest > 0 && lacks.times > 1 ? exposed(strongest, lacks.times) / strongest : open > 1 && strongest > 0 ? opened(strongest, open) / strongest : timesFor(r, g, b, by, times);
    r *= more; g *= more; b *= more;
    into[0] = shownOf(r); into[1] = shownOf(g); into[2] = shownOf(b);
  });
  const isGray = how.by === undefined && !!how.white && lacks.word !== 'still dark' && (lacks.times > 1 ? exposed(cast[3], lacks.times) : opened(cast[3], open)) < LOOKS_WHITE;
  return { made: { ...photo, data: out }, word: isGray ? 'gray' : how.white && lacks.word !== 'still dark' && lacks.word !== 'made white' ? null : lacks.word };
}
export const LIGHT_ENOUGH = 'fixLight(photo): this photo is as light as photos usually are. For more say how much: fixLight(photo, {by: 0.3}).';
export function fixLight<T extends Picture>(photo: T, how: LightOptions = {}): T {
  const { made, word } = mendedLight(photo, how);
  if (word === 'enough') throw new Error(LIGHT_ENOUGH);
  return made;
}
