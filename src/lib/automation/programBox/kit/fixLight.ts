/** A whole photo lighter or darker, and without the color of the lamp: nothing burns out, black stays black, colors keep their hue. */
import { linearToSrgbChannel, srgbToLinearChannel } from '@/lib/color/color';

import { changedColors, middleOf } from './byColor';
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
 * What a camera got of the light is told by the brightest half hundredth of a photo, by its strongest channel in linear light: in photos in good light that is 0.7 or more, whatever stands there. Below DARK a photo may be too dark.
 * Where its pixels settle it, it is brought to GOOD as by a longer exposure. Where they do not, only its middle is brought to USUAL, by no more than BY_ITSELF, which is the smaller step.
 */
const DARK = 0.53, GOOD = 0.83, /** So much at least in a scene, where no ground tells the light. */ FAIR = 0.7, USUAL = 0.5, BY_ITSELF = 0.8;
/** Dark on purpose: there is a real light in it, which a photo that only lacks light has not, more than half of it is DARK_HALF and so many times darker than that light (BESIDE_IT), even a tenth of it is not a third as light (FEW), and the light rises to a point (TIP). In a photo that lacks light the brightest parts are often alike, for they were near to white. */
const DARK_HALF = 0.05, REAL_LIGHT = 0.18, BESIDE_IT = 7, FEW = 0.33, TIP = 1.1;
/** Of the ground that the border shows. Paper is so EVEN and so GRAY in color at most; of a stronger color than DEEP it may be dark in truth. Beside pale paper nothing can be PALER times lighter. Where next to nothing is lighter than it (ALONE), it may be white in bad light or gray in good light: it is taken for gray where a buckle shines out of it (SHINES) and where it is as gray as studio paper (STUDIO). */
const EVEN = 2.5, PAPER = 1.4, GRAY = 0.3, DEEP = 0.75, /** So much less color has a thing that shows the lamp. */ LESS = 0.9, PALER = 1.65, ALONE = 1.25, SHINES = 1.3, STUDIO = [0.15, 0.27] as const, DARK_GROUND = 0.03;
/** Light of so strong a color, its most over its least, hides how strong it is; blue light may be the night. */
const TINTED = 2.2;
/** So many times the light a clean photo bears, and a grainy one: grain is how much two neighbors in the calmest parts differ, as a share of their light. What then is still below LOOKS_DARK is told. */
const MOST_TIMES = 24, MOST_IN_GRAIN = 6, CLEAN = 0.075, GRAINY = 0.11, CALM = 0.3, LOOKS_DARK = 0.35;
/** A ground that got so many times its light and is so light now looks like another one. */
const OTHER_GROUND = 1.5, IS_PALE = 0.3;
/** From here on what comes near to white runs out softly. */
const KNEE = 0.8;
/** Paper that is white in truth is not further off than this under any lamp, and not darker than this. */
const MOST_CAST = 1.8, LEAST_WHITE = 0.12, BURNT = 251;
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
/**
 * 'enough': as light as photos usually are. 'meant': dark, and it looks chosen. 'still dark': it got all the light that it bears. 'held back': it is still dark, for it may have been meant so. 'gray ground': nobody can see whether its ground is gray or white, so it got no more than the smaller step. 'pale ground': a ground that was gray is pale now.
 * 'gray': what was named as white lost its tint and is gray. 'made white': it was the lightest in a dark photo, so all of it got lighter. 'other white': something nearly gray has the opposite color now, so what was named may not be white.
 */
export type LightWord = 'enough' | 'meant' | 'still dark' | 'held back' | 'gray ground' | 'pale ground' | 'gray' | 'made white' | 'other white';
/** What to say with a word: the `by` that gives more light than it got, and whether that brings out grain. */
export interface LightMore { readonly more?: number; readonly isGrainy?: boolean }
/** So many times the light as by a longer exposure, or a step of `by`. */
interface Lack { readonly times: number; readonly by: number; readonly word: LightWord | null; /** It got the smaller step and is dark after it. */ readonly isDark?: boolean; readonly isGrainy?: boolean; /** What was named as white tells how many. */ readonly isByWhite?: boolean }
const STAYS = (word: LightWord): Lack => ({ times: 1, by: 0, word });
type Light = readonly [r: number, g: number, b: number];

/** The step that brings the middle of the photo where it usually lies. */
function toUsual(some: readonly Light[]): number {
  const aim = srgbToLinearChannel(USUAL), middle = (by: number): number => { const times = MOST ** by, all = Float64Array.from(some, ([r, g, b]) => lumaOf(r, g, b) * timesFor(r, g, b, by, times)); return all.length ? middleOf(all) : 1; };
  if (middle(0) >= aim * 0.92) return 0;
  let low = 0, high = BY_ITSELF;
  for (let turn = 0; turn < 7; turn += 1) { const half = (low + high) / 2; if (middle(half) < aim) low = half; else high = half; }
  return high;
}
const SAMPLES = 160, BORDER = 0.04;
/** What light a photo lacks. Its border tells of its ground; a thing that was cut out has none. */
function lacking({ data, height, width }: Picture, white: number | null): Lack {
  const step = Math.max(1, Math.floor(Math.min(width, height) / SAMPLES)), rim = Math.min(width, height) * BORDER, all: number[] = [], ground: number[] = [], grain: number[] = [], colors: Light[] = [], paper: Light[] = [];
  let edge = 0;
  for (let y = step >> 1; y < height; y += step) for (let x = step >> 1; x < width; x += step) {
    const at = (y * width + x) * 4, isRim = x < rim || y < rim || x >= width - rim || y >= height - rim;
    if (isRim) edge += 1;
    if (data[at + 3]! <= 250) continue;
    const color = [LINEAR[data[at]!]!, LINEAR[data[at + 1]!]!, LINEAR[data[at + 2]!]!] as const, light = Math.max(...color);
    all.push(light); colors.push(color);
    if (isRim) { ground.push(light); paper.push(color); }
    if (x + 1 < width && data[at + 7]! > 250 && light > BLACK) grain.push(Math.abs(light - Math.max(LINEAR[data[at + 4]!]!, LINEAR[data[at + 5]!]!, LINEAR[data[at + 6]!]!)) / light);
  }
  const upTo = (one: number, other: number): number => one - other, part = (list: readonly number[], share: number): number => list[Math.min(list.length - 1, Math.floor(list.length * share))] ?? 1;
  all.sort(upTo); ground.sort(upTo);
  const top = part(all, 0.995), half = part(all, 0.5);
  if (top >= DARK) return STAYS('enough');
  grain.sort(upTo);
  const rough = Math.min(1, Math.max(0, (part(grain, CALM) - CLEAN) / (GRAINY - CLEAN)));
  const exposure = (to: number, word: LightWord | null): Lack => {
    const times = Math.max(1, Math.min(MOST_TIMES + (MOST_IN_GRAIN - MOST_TIMES) * rough, to / Math.max(1e-4, top)));
    return { times, by: 0, word: top * times < LOOKS_DARK ? 'still dark' : word };
  };
  const smaller = (word: LightWord | null): Lack => { const by = toUsual(colors); const isDark = by > 0 && lifted(top, MOST ** by) < LOOKS_DARK; return { times: 1, by, isDark, isGrainy: rough >= 0.5, word: word ?? (isDark ? rough >= 0.5 ? 'still dark' : 'held back' : by ? null : 'enough') }; };
  if (white !== null && top < white * LIGHTEST) return { ...exposure(WHITE * top / white, 'made white'), isByWhite: true };
  const hasLight = top >= REAL_LIGHT, tip = part(all, 0.999);
  // A lamp is that light even where it is too small for `top`.
  const real = tip >= DARK && tip > top * 2 ? tip : top;
  if (real >= REAL_LIGHT && half < DARK_HALF && half * BESIDE_IT < real && part(all, 0.9) < real * FEW && tip > top * TIP) return STAYS('meant');
  // A lit thing on a ground that is black all over was photographed so.
  if (hasLight && ground.length * 2 > edge && part(ground, 0.9) < BLACK) return STAYS('meant');
  if (ground.length * 2 <= edge) return hasLight ? smaller(null) : exposure(GOOD, null);
  /** The color of some of it: its least over its most. */
  const paperIn = (some: readonly Light[]): readonly number[] => [0, 1, 2].map((c) => some.reduce((sum, one) => sum + one[c]!, 0)), strongOf = (sums: readonly number[]): number => Math.max(...sums) / Math.max(1e-6, Math.min(...sums)), strongIn = (some: readonly Light[]): number => strongOf(paperIn(some));
  const middle = part(ground, 0.5), spread = part(ground, 0.9) / Math.max(BLACK, part(ground, 0.1));
  const color = 1 - 1 / strongIn(paper), isGray = color < GRAY && spread < PAPER;
  // A ground so much darker than what stands on it is black in truth.
  if (spread < EVEN && middle < DARK_GROUND && middle * 6 < top) return smaller(null);
  // With something so much lighter on it and no real light anywhere, an even ground tells no more than a scene.
  if (spread < EVEN && (hasLight || !isGray || top <= middle * PALER)) {
    // A deep color beside something far less colored that has the same lamp on it: a warm lamp made a pale ground look deep.
    const least = colors.map((one) => Math.min(...one)).sort(upTo), lit = paperIn(colors.filter((one) => Math.min(...one) >= part(least, 0.97))), own = paperIn(paper).map((one, c) => one / Math.max(1e-6, lit[c]!)), isLamp = 1 - 1 / strongOf(lit) < color * LESS && 1 - 1 / strongOf(own) <= DEEP;
    if (color > DEEP && !isLamp) return smaller(null);
    if (isGray && top > middle * PALER) { const less = smaller('gray ground'); return less.by ? less : STAYS('enough'); }
    if (isGray && top < middle * ALONE && (part(all, 0.999) > middle * SHINES || middle >= STUDIO[0] && middle < STUDIO[1])) return smaller('gray ground');
    const made = exposure(GOOD, null);
    return isGray && made.times > OTHER_GROUND && exposed(middle, made.times) > IS_PALE && !made.word ? { ...made, word: 'pale ground' } : made;
  }
  // A scene has no ground that tells its light: its middle goes where the smaller step brings it, if that lies between FAIR and GOOD, and no further than USUAL for FAIR.
  const from = part(all, 0.97), less = smaller(null), fair = exposure(FAIR, null), good = exposure(GOOD, null);
  const bright = colors.filter((one) => Math.max(...one) >= from), isBlue = bright.reduce((sum, [r, g, b]) => sum + b - Math.max(r, g), 0) > 0;
  if (strongIn(bright) > TINTED && (isBlue || less.by < BY_ITSELF)) return less;
  const now = Math.max(BLACK, middleOf(Float64Array.from(colors, ([r, g, b]) => lumaOf(r, g, b)))), usual = srgbToLinearChannel(USUAL) / now, mild = lifted(now, MOST ** less.by) / now;
  return { ...good, times: Math.max(1, Math.min(good.times, Math.max(mild, Math.min(fair.times, usual)))) };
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
  // Named as white, it is white: all of the cast goes.
  return [light / r, light / g, light / b, light];
}

/** Under a lamp nothing looks gray but what has the opposite color: a part (TURNED) that was nearly gray and has a color now tells that the named place had its own. */
const NEARLY_GRAY = 0.25, COLORED = 0.25, TURNED = 0.01, TOO_DIM = 0.03;
function turned(before: Uint8ClampedArray, after: Uint8ClampedArray): boolean {
  const colorOf = (data: Uint8ClampedArray, at: number): number => { const r = LINEAR[data[at]!]!, g = LINEAR[data[at + 1]!]!, b = LINEAR[data[at + 2]!]!; return 1 - Math.min(r, g, b) / Math.max(1e-6, r, g, b); };
  const step = Math.max(1, Math.floor(before.length / 4 / SAMPLES ** 2)) * 4;
  let all = 0, other = 0;
  for (let at = 0; at < before.length; at += step) {
    if (before[at + 3]! <= 250) continue;
    all += 1;
    const was = colorOf(before, at);
    if (LINEAR[Math.max(before[at]!, before[at + 1]!, before[at + 2]!)]! > TOO_DIM && was < NEARLY_GRAY) { const now = colorOf(after, at); if (now > COLORED && now > was + 0.1) other += 1; }
  }
  return other > all * TURNED;
}
/** The words with the `by` that helps, and with the grain that it brings out. */
export const inFull = (words: string, { isGrainy, more = 0.6 }: LightMore): string => `${words.replaceAll('#BY', more.toString())}${isGrainy && words.includes('#BY') ? ' There is grain in it, and more light brings that out, too.' : ''}`;

/** The photo in its new light, and what is to be said of it. One that is light enough, or dark as it was meant, comes back as it is. */
export function mendedLight<T extends Picture>(photo: T, { warmer: warm, ...how }: LightOptions = {}): { readonly made: T; readonly word: LightWord | null; /** Said beside 'other white', which does not take its place. */ readonly also?: LightWord | null; /** What was to get lighter is still dark. */ readonly isDark?: boolean } & LightMore {
  const wrong = Object.keys(how).find((name) => name !== 'by' && name !== 'white');
  if (wrong) throw new Error(`fixLight takes {by, white, warmer}, not ${wrong}.`);
  if (warm !== undefined) { const { made, ...said } = how.by === undefined && !how.white ? { made: photo, word: null } : mendedLight(photo, how); return { ...said, made: warmer(made, warm) }; }
  const of = checkedPicture(photo), cast = how.white ? castOf(of, how.white) : [1, 1, 1, 1] as const, said = how.by === undefined ? 0 : inRange(how.by, -1, 1, 'by', '0.3 is a little lighter, 0.6 clearly, -0.3 a little darker.');
  // Said how light, that counts; else the white thing is to be white.
  let open = 1, lacks: Lack = how.by === undefined ? lacking(of, how.white ? cast[3] : null) : { times: 1, by: 0, word: null };
  if (how.by === undefined && how.white && cast[3] > NO_WHITE && !lacks.isByWhite) {
    lacks = { times: 1, by: 0, word: null };
    while (open < MOST_OPENED && opened(cast[3], open) < WHITE) open += 0.02;
  }
  if (!how.white && lacks.times === 1 && !lacks.by && lacks.word) return { made: photo, word: lacks.word };
  const by = lacks.by || said, times = MOST ** Math.abs(by), out = changedColors(of.data, (red, green, blue, into) => {
    let r = LINEAR[red]!, g = LINEAR[green]!, b = LINEAR[blue]!;
    // What is pure white has no color of the lamp in it: without one taken out it stays white.
    const tinted = 1 - Math.min(1, Math.max(0, (Math.min(r, g, b) - NEARLY) / (1 - NEARLY) * 1.5));
    r *= 1 + (cast[0] - 1) * tinted; g *= 1 + (cast[1] - 1) * tinted; b *= 1 + (cast[2] - 1) * tinted;
    const strongest = Math.max(r, g, b), more = strongest > 0 && lacks.times > 1 ? exposed(strongest, lacks.times) / strongest : open > 1 && strongest > 0 ? opened(strongest, open) / strongest : timesFor(r, g, b, by, times);
    r *= more; g *= more; b *= more;
    into[0] = shownOf(r); into[1] = shownOf(g); into[2] = shownOf(b);
  });
  const isOther = !!how.white && turned(of.data, out), isGray = how.by === undefined && !!how.white && lacks.word !== 'still dark' && (lacks.times > 1 ? exposed(cast[3], lacks.times) : opened(cast[3], open)) < LOOKS_WHITE;
  const word = isGray ? 'gray' : how.white && lacks.word !== 'still dark' && lacks.word !== 'made white' ? null : lacks.word;
  return { made: { ...photo, data: out }, isDark: lacks.word === 'still dark' || !how.white && lacks.isDark === true, more: Math.min(1, Math.max(0.6, Math.ceil(lacks.by * 10 + 2) / 10)), isGrainy: lacks.isGrainy === true, ...isOther && word !== 'still dark' ? { word: 'other white', also: word } : { word } };
}
/** From so much more red than blue on, or blue than red, the lightest parts of a photo look warm or cold. More than `THING` of it is the color of a thing. */
const WARM = 1.5, COLD = 1.65, THING = 4;
/** The light that the lightest parts of a photo seem to have: an evening, a lamp or a blue hour, though it may be their own color. */
export function tintOf({ data, height, width }: Picture): 'warm' | 'cold' | null {
  const step = Math.max(1, Math.floor(Math.min(width, height) / SAMPLES)), some: [number, number, number, number][] = [];
  for (let y = step >> 1; y < height; y += step) for (let x = step >> 1; x < width; x += step) { const at = (y * width + x) * 4, r = LINEAR[data[at]!]!, g = LINEAR[data[at + 1]!]!, b = LINEAR[data[at + 2]!]!; if (data[at + 3]! > 250) some.push([r, g, b, lumaOf(r, g, b)]); }
  some.sort((one, other) => one[3] - other[3]);
  const [r, g, b] = some.slice(Math.floor(some.length * 0.95)).reduce((sum, one) => [sum[0]! + one[0], sum[1]! + one[1], sum[2]! + one[2]], [1e-6, 1e-6, 1e-6]) as [number, number, number];
  return r >= g && g >= b && r > b * WARM && r < b * THING ? 'warm' : b >= g && g >= r && b > r * COLD && b < r * THING ? 'cold' : null;
}
export const LIGHT_ENOUGH = 'fixLight(photo): this photo is as light as photos usually are. For more say how much: fixLight(photo, {by: 0.3}).';
export function fixLight<T extends Picture>(photo: T, how: LightOptions = {}): T {
  const { made, word } = mendedLight(photo, how);
  if (word === 'enough') throw new Error(LIGHT_ENOUGH);
  return made;
}
