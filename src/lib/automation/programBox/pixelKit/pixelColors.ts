/**
 * Colors as values for the deep floor of programs. A color goes in as '#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] in bytes and comes out as
 * '#rrggbb'. Nothing is kept between calls, and what is no color or lies outside its range is refused with what is allowed.
 */
import { between, fromHsl as bytesOfHsl, lightOf, toHsl as hslOfBytes } from '@/lib/automation/programBox/kit/lettering/tones';
import { mix } from '@/lib/automation/programBox/kit/lineRules';
import { colorName, colorText, inRange, readColor } from '@/lib/automation/programBox/kit/pictures';
import { hsvToRgb, rgbaToHex, rgbToHsv } from '@/lib/color/color';
import { COLOR_CHANNEL_MAX, COLOR_CHANNEL_MIN } from '@/lib/color/hsl';
import { deltaE2000Lab, encodeLinear, labToLinearRgb, linearRgbToOklab, oklabToLinearRgb, oklabToOklch, oklchToOklab, srgb8ToLab, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';

export type ColorIn = string | ArrayLike<number>;
export type HarmonyKind = 'complement' | 'analogous' | 'triad' | 'split' | 'tetrad';
type Bytes = readonly [red: number, green: number, blue: number, alpha: number];
type Three = readonly [number, number, number];
type ThreeIn<Keys extends string> = ArrayLike<number> | Readonly<Record<Keys, number>> | number;

const FORMS = "'#rrggbb', '#rgb', [r, g, b] or [r, g, b, a] with numbers from 0 to 255";
const SHARE = 'It is a share: 0.5 is half, not 50.';
/** Past the strongest color any screen shows. */
const MOST_CHROMA = 0.5;
/**
 * So near to a color of the screen, in OKLab, that no eye tells the two apart. Near blue the screen's colors bend inward by 0.0009 on the
 * way from gray to the strongest blue: with less room than that a blue would lose chroma it has.
 */
const SAME = 0.002;
const BLACK: Bytes = [0, 0, 0, 255], WHITE: Bytes = [255, 255, 255, 255];
/** Degrees round the color wheel, as the app's own swatches turn it. */
const TURNS: Readonly<Record<HarmonyKind, readonly number[]>> = { complement: [180], analogous: [-30, 30], triad: [120, 240], split: [150, 210], tetrad: [90, 180, 270] };
const KIND_ALSO: Readonly<Record<string, HarmonyKind>> = { complementary: 'complement', analog: 'analogous', analogue: 'analogous', triadic: 'triad', 'split-complementary': 'split', 'split complementary': 'split', 'split-complement': 'split', tetradic: 'tetrad', square: 'tetrad' };

const isList = (value: unknown): value is ArrayLike<unknown> => Array.isArray(value) || (ArrayBuffer.isView(value) && !(value instanceof DataView));
const isOneColor = (value: unknown): boolean => typeof value === 'string' || (isList(value) && (value.length === 3 || value.length === 4) && Array.from(value).every((one) => typeof one === 'number'));
const roundedTo = (value: number, places: number): number => { const by = 10 ** places; return Math.round(value * by) / by; };
const turned = (hue: number): number => ((hue % 360) + 360) % 360;
const orList = (all: readonly string[]): string => `${all.slice(0, -1).map((one) => `'${one}'`).join(', ')} or '${all.at(-1) ?? ''}'`;

function shown(value: unknown, isInside = false): string {
  if (typeof value === 'string') return `“${value.slice(0, 40)}”`;
  if (isList(value)) return isInside ? '[…]' : `[${Array.from(value).slice(0, 6).map((one) => shown(one, true)).join(', ')}${value.length > 6 ? ', …' : ''}]`;
  if (typeof value === 'function') return 'a function';
  if (typeof value !== 'object' || value === null) return String(value);
  return 'data' in value && 'width' in value ? 'a picture' : `{${Object.keys(value).slice(0, 6).join(', ')}}`;
}

/** A color in any form the deep floor takes, as whole bytes; `called` names who asked, for the sentence of a refusal. */
export function readColorBytes(value: unknown, called: string): Bytes {
  if (typeof value === 'string') {
    const text = value.trim(), short = /^#([0-9a-f])([0-9a-f])([0-9a-f])$/iu.exec(text);
    if (short || /^#[0-9a-f]{6}$/iu.test(text)) { const [r, g, b] = readColor(short ? `#${short.slice(1).map((one) => one + one).join('')}` : text); return [r, g, b, 255]; }
  } else if (isList(value) && (value.length === 3 || value.length === 4)) {
    const [r = NaN, g = NaN, b = NaN, a = 255] = Array.from(value, (one) => (typeof one === 'number' ? Math.round(one) : NaN));
    if ([r, g, b, a].every((one) => one >= 0 && one <= 255)) return [r, g, b, a];
  }
  throw new Error(`${shown(value)} is not a color here: ${called} takes ${FORMS}.${typeof value === 'object' && value !== null && 'data' in value ? ' averageColor(picture) gives the color of a picture.' : ''}`);
}

function readColors(value: unknown, called: string): Bytes[] {
  if (isOneColor(value)) return [readColorBytes(value, called)];
  if (!isList(value) || !value.length) throw new Error(`${called} takes a list of colors, like ['#1b4332', '#ffd400'], not ${shown(value)}.`);
  return Array.from(value, (one) => readColorBytes(one, called));
}

function readOptions<Key extends string>(given: unknown, known: readonly Key[], called: string): { readonly [Name in Key]?: unknown } {
  if (given === undefined || given === null) return {};
  if (typeof given !== 'object' || isList(given)) throw new Error(`${called} takes its options as {${known.join(', ')}}, not ${shown(given)}.`);
  const wrong = Object.keys(given).find((name) => !(known as readonly string[]).includes(name));
  if (wrong !== undefined) throw new Error(`${called} takes {${known.join(', ')}}, not ${wrong}.`);
  return given as { readonly [Name in Key]?: unknown };
}
/** A value by itself, or in the object form: lighten(color, 0.2) and lighten(color, {by: 0.2}). */
const readPlain = <Key extends string>(value: unknown, key: Key, called: string): unknown => (typeof value === 'object' && value !== null && !isList(value) ? readOptions(value, [key], called)[key] : value);

/** A number in its range, in the words of the kit; what is no number at all is shown as it was written, so that '0.5' is not taken for 0.5. */
function readNumber(value: unknown, least: number, most: number, name: string, hint: string): number {
  if (typeof value !== 'number') throw new Error(`${name} is a number from ${least.toString()} to ${most.toString()}, not ${shown(value)}. ${hint}`);
  return inRange(value, least, most, name, hint);
}
function readWhole(value: unknown, least: number, most: number, name: string, hint: string): number {
  const own = readNumber(value, least, most, name, hint);
  if (!Number.isInteger(own)) throw new Error(`${name} is a whole number from ${least.toString()} to ${most.toString()}, not ${own.toString()}. ${hint}`);
  return own;
}

/** Three numbers as a list, one by one, or by their letters; `back` is the function that gives them for a color. */
function readThree(first: unknown, second: unknown, third: unknown, called: string, names: Readonly<Record<string, string>>, back: string): Three {
  const keys = Object.keys(names), words = Object.values(names);
  const given = typeof first === 'number' ? [first, second, third]
    : isList(first) ? (first.length === 3 ? Array.from(first) : null)
      : typeof first === 'object' && first !== null ? keys.map((key) => (first as Record<string, unknown>)[key] ?? (first as Record<string, unknown>)[key.toUpperCase()]) : null;
  if (!given) throw new Error(`${called} takes [${words.join(', ')}], not ${shown(first)}.${typeof first === 'string' ? ` ${back}(color) gives them for a color.` : ''}`);
  given.forEach((one, at) => { if (typeof one !== 'number' || !Number.isFinite(one)) throw new Error(`${called}: ${words[at]!} must be a number, not ${shown(one)}.`); });
  return given as unknown as Three;
}

const oklabOf = ([r, g, b]: Bytes): Three => { const { a, b: toYellow, l } = linearRgbToOklab(SRGB8_TO_LINEAR[r]!, SRGB8_TO_LINEAR[g]!, SRGB8_TO_LINEAR[b]!); return [l, a, toYellow]; };
const held = (one: number): number => Math.min(1, Math.max(0, one));
function isShown([r, g, b]: Three): boolean {
  if (r >= 0 && r <= 1 && g >= 0 && g <= 1 && b >= 0 && b <= 1) return true;
  const was = linearRgbToOklab(r, g, b), now = linearRgbToOklab(held(r), held(g), held(b));
  return Math.hypot(now.l - was.l, now.a - was.a, now.b - was.b) <= SAME;
}
/** The strongest chroma a screen shows at this lightness and hue. */
function mostChroma(l: number, h: number): number {
  let low = 0, high = MOST_CHROMA;
  for (let n = 0; n < 24; n += 1) { const middle = (low + high) / 2; if (isShown(oklabToLinearRgb(oklchToOklab({ l, c: middle, h })))) low = middle; else high = middle; }
  return low;
}
/** Linear light as a color of the screen: one outside of it keeps its lightness and hue, and loses chroma until it is inside. */
function hexOfLinear(linear: Three): string {
  if (isShown(linear)) return colorText(linear.map(encodeLinear));
  const { a, b, l } = linearRgbToOklab(...linear), light = held(l), { c, h } = oklabToOklch({ l: light, a, b });
  return colorText(oklabToLinearRgb(oklchToOklab({ l: light, c: Math.min(c, mostChroma(light, h)), h })).map(encodeLinear));
}
const hexOfOklab = (l: number, a: number, b: number): string => hexOfLinear(oklabToLinearRgb({ l, a, b }));
const hexOf = ([r, g, b]: Bytes): string => colorText([r, g, b]);
/** Floored, never rounded: a contrast must not read as a threshold it has not reached. */
const ratioOf = (one: Bytes, other: Bytes): number => Math.floor(between(lightOf(one), lightOf(other)) * 100 + 1e-9) / 100;
const readShare = (by: unknown, called: string, way: string): number => readNumber(readPlain(by, 'by', called), 0, 1, `${called}: by`, `It is the share of the way to ${way}: 0.2 is a fifth, not 20.`);

/** A color as [hue, saturation, lightness]: the hue from 0 to 360, the two others from 0 to 1. */
function toHsl(color: ColorIn | number, green?: number, blue?: number): [number, number, number] {
  const [h, s, l] = hslOfBytes(readColorBytes(typeof color === 'number' ? [color, green, blue] : color, 'toHsl'));
  return [roundedTo(h, 2) % 360, roundedTo(s, 4), roundedTo(l, 4)];
}

/** The color of [hue, saturation, lightness], the hue in degrees (past 360 it goes round) and the two others from 0 to 1. */
function fromHsl(hue: ThreeIn<'h' | 's' | 'l'>, saturation?: number, lightness?: number): string {
  const [h, s, l] = readThree(hue, saturation, lightness, 'fromHsl', { h: 'hue', s: 'saturation', l: 'lightness' }, 'toHsl');
  return colorText(bytesOfHsl(turned(h), inRange(s, 0, 1, 'fromHsl: saturation', SHARE), inRange(l, 0, 1, 'fromHsl: lightness', SHARE)));
}

/** The color of [L, a, b], Lab against the white of a screen (D65) with L from 0 to 100; one that no screen shows comes back as the nearest of its lightness and hue. */
function fromLab(light: ThreeIn<'l' | 'a' | 'b'>, a?: number, b?: number): string {
  const [l, toRed, toYellow] = readThree(light, a, b, 'fromLab', { l: 'L', a: 'a', b: 'b' }, 'toLab'), low = COLOR_CHANNEL_MIN.lab, high = COLOR_CHANNEL_MAX.lab;
  // What `toLab` gives for white lies a hair past 100: a number that close to an end is that end.
  const atEnd = (value: unknown, least: number, most: number): unknown => (typeof value !== 'number' ? value : value < least && least - value < 1e-3 ? least : value > most && value - most < 1e-3 ? most : value);
  return hexOfLinear(labToLinearRgb({
    l: inRange(atEnd(l, low[0], high[0]), low[0], high[0], 'fromLab: L', 'It is the lightness, from black at 0 to white at 100.'),
    a: inRange(atEnd(toRed, low[1], high[1]), low[1], high[1], 'fromLab: a', 'It runs from green, below 0, to red.'),
    b: inRange(atEnd(toYellow, low[2], high[2]), low[2], high[2], 'fromLab: b', 'It runs from blue, below 0, to yellow.'),
  }));
}

/** A color as [lightness, chroma, hue] in OKLCH, where even steps look even: lightness from 0 to 1, chroma from 0 (gray) to about 0.3, hue from 0 to 360. */
function toOklch(color: ColorIn | number, green?: number, blue?: number): [number, number, number] {
  const [l, a, b] = oklabOf(readColorBytes(typeof color === 'number' ? [color, green, blue] : color, 'toOklch')), { c, h } = oklabToOklch({ l, a, b }), chroma = roundedTo(c, 5);
  return [roundedTo(l, 5), chroma, chroma ? roundedTo(h, 3) % 360 : 0];
}

/** The color of [lightness, chroma, hue] in OKLCH; one that no screen shows comes back with as much chroma as a screen has for it. */
function fromOklch(lightness: ThreeIn<'l' | 'c' | 'h'>, chroma?: number, hue?: number): string {
  const [l, c, h] = readThree(lightness, chroma, hue, 'fromOklch', { l: 'lightness', c: 'chroma', h: 'hue' }, 'toOklch');
  return hexOfLinear(oklabToLinearRgb(oklchToOklab({
    l: inRange(l, 0, 1, 'fromOklch: lightness', 'Black is 0 and white is 1.'),
    c: inRange(c, 0, MOST_CHROMA, 'fromOklch: chroma', 'Gray is 0, and the strongest colors of a screen lie near 0.3.'), h: turned(h),
  })));
}

/** The color a share of the way to white, from 0 (itself) to 1 (white), in steps that look even. */
function lighten(color: ColorIn, by: number | { readonly by: number }): string {
  const [l, a, b] = oklabOf(readColorBytes(color, 'lighten')), share = readShare(by, 'lighten', 'white');
  return hexOfOklab(l + (1 - l) * share, a * (1 - share), b * (1 - share));
}

/** The color a share of the way to black, from 0 (itself) to 1 (black), in steps that look even. */
function darken(color: ColorIn, by: number | { readonly by: number }): string {
  const [l, a, b] = oklabOf(readColorBytes(color, 'darken')), share = readShare(by, 'darken', 'black');
  return hexOfOklab(l * (1 - share), a * (1 - share), b * (1 - share));
}

/** The color a share of the way to the strongest one of its lightness and hue that a screen shows; a gray has no hue and stays gray. */
function saturate(color: ColorIn, by: number | { readonly by: number }): string {
  const bytes = readColorBytes(color, 'saturate'), [l, a, b] = oklabOf(bytes), { c, h } = oklabToOklch({ l, a, b }), share = readShare(by, 'saturate', 'the strongest color');
  if (!roundedTo(c, 5)) return hexOf(bytes);
  const { a: toRed, b: toYellow } = oklchToOklab({ l, c: c + (Math.max(c, mostChroma(l, h)) - c) * share, h });
  return hexOfOklab(l, toRed, toYellow);
}

/** The color a share of the way to the gray of its lightness, from 0 (itself) to 1 (gray). */
function desaturate(color: ColorIn, by: number | { readonly by: number }): string {
  const [l, a, b] = oklabOf(readColorBytes(color, 'desaturate')), share = readShare(by, 'desaturate', 'gray');
  return hexOfOklab(l, a * (1 - share), b * (1 - share));
}

/** The mix of a list of colors, each with its part where parts are given: mixColors(['#ff0000', '#ffffff'], [1, 3]) is three parts white; two colors and the share of the second, from 0 to 1, mix as `mix` does. */
function mixColors(colors: ColorIn | readonly ColorIn[], shares?: readonly number[] | number | ColorIn | { readonly shares?: readonly number[] }, share?: number): string {
  const isPair = isOneColor(colors), all = isPair ? [readColorBytes(colors, 'mixColors'), readColorBytes(shares, 'mixColors')] : readColors(colors, 'mixColors'), given = isPair ? share ?? 0.5 : readPlain(shares, 'shares', 'mixColors') ?? all.map(() => 1);
  if (isPair || (typeof given === 'number' && all.length === 2)) return colorText(mix(all[0]!.slice(0, 3), all[1]!.slice(0, 3), readNumber(given, 0, 1, 'mixColors: the share of the second color', SHARE)));
  if (!isList(given) || given.length !== all.length) throw new Error(`mixColors: ${all.length.toString()} colors need as many shares, not ${isList(given) ? given.length.toString() : shown(given)}.`);
  const parts = Array.from(given, (one) => readNumber(one, 0, 1e9, 'mixColors: a share', 'Shares are parts, like [1, 3], or shares from 0 to 1.'));
  let now: readonly number[] = all[0]!.slice(0, 3), sum = parts[0]!;
  for (let at = 1; at < all.length; at += 1) { sum += parts[at]!; if (sum) now = mix(now, all[at]!.slice(0, 3), parts[at]! / sum); }
  if (!sum) throw new Error('mixColors: the shares are all 0, so nothing is mixed. Give one of them more than 0.');
  return colorText(now);
}

/** So many colors from one to the other, both ends among them, in steps that look even: ramp('#000000', '#ffffff', 5); a list of colors in place of the two, ramp(colors, 5), leads through all of them. */
function ramp(from: ColorIn | readonly ColorIn[], to: ColorIn | number | { readonly steps: number }, steps?: number | { readonly steps: number }): string[] {
  const isMany = isList(from) && !isOneColor(from), stops = isMany ? readColors(from, 'ramp') : [readColorBytes(from, 'ramp'), readColorBytes(to, 'ramp')];
  if (stops.length < 2) throw new Error("ramp steps between two colors or more, not from one alone: ramp('#000000', '#ffffff', 5).");
  const count = readWhole(readPlain(isMany ? to : steps, 'steps', 'ramp'), 2, 256, 'ramp: steps', 'It counts both ends: ramp(from, to, 5) gives five colors.'), all = stops.map(oklabOf), reach = [0];
  for (let at = 1; at < all.length; at += 1) reach.push(reach[at - 1]! + Math.hypot(all[at]![0] - all[at - 1]![0], all[at]![1] - all[at - 1]![1], all[at]![2] - all[at - 1]![2]));
  return Array.from({ length: count }, (_, n) => {
    if (n === 0 || n === count - 1) return hexOf(stops[n ? stops.length - 1 : 0]!);
    const far = reach[reach.length - 1]! * n / (count - 1), at = Math.max(1, reach.findIndex((one) => one >= far)), one = all[at - 1]!, other = all[at]!, t = (far - reach[at - 1]!) / (reach[at]! - reach[at - 1]! || 1);
    return hexOfOklab(one[0] + (other[0] - one[0]) * t, one[1] + (other[1] - one[1]) * t, one[2] + (other[2] - one[2]) * t);
  });
}

/** The colors that go with one on the color wheel, itself not among them: 'complement' (the one across), 'analogous' (the two beside it), 'triad' (two), 'split' (the two beside the one across) or 'tetrad' (three). */
function harmonies(color: ColorIn, kind: HarmonyKind | { readonly kind: HarmonyKind }): string[] {
  const [r, g, b] = readColorBytes(color, 'harmonies'), asked = readPlain(kind, 'kind', 'harmonies'), word = typeof asked === 'string' ? asked.trim().toLowerCase() : '', own = Object.hasOwn(KIND_ALSO, word) ? KIND_ALSO[word]! : word;
  if (!Object.hasOwn(TURNS, own)) throw new Error(`harmonies: kind is ${orList(Object.keys(TURNS))}, not ${shown(asked)}.`);
  const { h, s, v } = rgbToHsv(r / 255, g / 255, b / 255);
  return TURNS[own as HarmonyKind].map((degrees) => rgbaToHex(hsvToRgb(h + degrees, s, v)));
}

/** How well one color reads on another, from 1 (the same) to 21 (black on white), as the rules for readable text reckon it: 4.5 is enough for small words, 3 for large ones. */
function contrastRatio(one: ColorIn, other: ColorIn): number {
  return ratioOf(readColorBytes(one, 'contrastRatio'), readColorBytes(other, 'contrastRatio'));
}

/** Black or white, or the one color of `from`, that reads best on a ground, with its contrast: {color, ratio}; when none reaches `least` (4.5), it says so instead. */
function readableOn(ground: ColorIn, how?: { readonly least?: number; readonly from?: readonly ColorIn[] | ColorIn } | readonly ColorIn[]): { readonly color: string; readonly ratio: number } {
  const under = readColorBytes(ground, 'readableOn'), { from, least = 4.5 } = isList(how) ? { from: how, least: undefined } : readOptions(how, ['least', 'from'], 'readableOn');
  const need = readNumber(least, 1, 21, 'readableOn: least', 'It is a contrast as contrastRatio gives it: 4.5 for small words, 3 for large ones, 7 for the strictest rule.');
  const all = from === undefined ? [BLACK, WHITE] : readColors(from, 'readableOn'), ratios = all.map((one) => ratioOf(one, under)), ratio = Math.max(...ratios), best = all[ratios.indexOf(ratio)]!;
  if (ratio < need) throw new Error(`readableOn: ${from === undefined ? 'neither black nor white' : 'none of these colors'} reaches a contrast of ${need.toString()} on ${hexOf(under)}; ${hexOf(best)} comes nearest with ${ratio.toString()}. ${from === undefined ? 'Take a lower least, or a lighter or darker ground.' : 'Give more colors in from, leave from out for black or white, or take a lower least.'}`);
  return { color: hexOf(best), ratio };
}

/** Which color of a list comes nearest to one as the eye sees it, for a brand's palette: {color, at (its place in the list, from 0), distance (0 the same, up to 3 hardly to be told apart, 100 black from white)}. */
function nearest(color: ColorIn, colors: readonly ColorIn[]): { readonly color: string; readonly at: number; readonly distance: number } {
  const [r, g, b] = readColorBytes(color, 'nearest'), own = srgb8ToLab(r, g, b), all = readColors(colors, 'nearest');
  let at = 0, least = Infinity;
  all.forEach(([red, green, blue], n) => { const far = deltaE2000Lab(own, srgb8ToLab(red, green, blue)); if (far < least) { least = far; at = n; } });
  return { color: hexOf(all[at]!), at, distance: roundedTo(least, 2) };
}

/** The kit's names have no brown but one, no tan and no salmon, and know light blue as light teal: under these names of theirs a color is looked at again. */
const VAGUE = /brown|orange|olive|red|teal|coral/u;
/** The everyday name of red, green and blue in bytes: an orange with little light is a brown, a pale one a tan, a beige or a peach, and a pale red a salmon. Light from 0 to 1, strength and hue in degrees, as OKLCH counts them. */
export function everydayName(rgb: readonly number[]): string {
  const known = colorName(rgb), { c, h, l } = oklabToOklch(linearRgbToOklab(SRGB8_TO_LINEAR[Math.round(rgb[0]!)]!, SRGB8_TO_LINEAR[Math.round(rgb[1]!)]!, SRGB8_TO_LINEAR[Math.round(rgb[2]!)]!));
  if (!VAGUE.test(known) || c < 0.012) return known;
  if (h >= 200 && h < 265 && l >= 0.7) return 'light blue';
  if (l >= 0.75 && h >= 20 && h < 65 && c >= 0.06 && c < 0.14) return h < 45 ? 'salmon' : 'peach';
  if (h < 30 || h > 95) return known;
  if (l < 0.64 && c < 0.14 && (h < 75 || c < 0.09)) return c < 0.03 ? 'gray brown' : l < 0.42 ? 'dark brown' : 'brown';
  return c < 0.09 ? (l >= 0.75 ? 'beige' : 'tan') : known;
}

/** The everyday name of a color, like 'dark green'. */
function nameOf(color: ColorIn): string {
  if (typeof color === 'string' && color.trim().toLowerCase() === 'transparent') return 'transparent';
  const [r, g, b, a] = readColorBytes(color, 'nameOf');
  return a === 0 ? 'transparent' : everydayName([r, g, b]);
}

/** Whether a color is a gray, white or black: its red, green and blue lie no further apart than `apart` bytes, 8 without it. */
function isGray(color: ColorIn, apart: number | { readonly apart: number } = 8): boolean {
  const [r, g, b] = readColorBytes(color, 'isGray');
  return Math.max(r, g, b) - Math.min(r, g, b) <= readNumber(readPlain(apart, 'apart', 'isGray'), 0, 255, 'isGray: apart', 'It is how far red, green and blue may lie apart, in bytes.');
}

/** Whether a color is a light one: black reads on it at least as well as white. */
function isLight(color: ColorIn): boolean {
  const bytes = readColorBytes(color, 'isLight');
  return ratioOf(BLACK, bytes) >= ratioOf(WHITE, bytes);
}

export const COLORS = { toHsl, fromHsl, fromLab, toOklch, fromOklch, lighten, darken, saturate, desaturate, mixColors, ramp, harmonies, contrastRatio, readableOn, nearest, nameOf, isGray, isLight } as const;
export const COLORS_ALSO = {
  rgbToHsl: 'toHsl', hslToRgb: 'fromHsl', hsl: 'fromHsl', labToRgb: 'fromLab', oklch: 'fromOklch', tint: 'lighten', shade: 'darken', blendColors: 'mixColors', scale: 'ramp', colorScale: 'ramp', steps: 'ramp',
  harmony: 'harmonies', scheme: 'harmonies', wcagContrast: 'contrastRatio', textColorFor: 'readableOn', bestTextColor: 'readableOn', closest: 'nearest', snapTo: 'nearest', colorName: 'nameOf',
} as const satisfies Readonly<Record<string, keyof typeof COLORS>>;
