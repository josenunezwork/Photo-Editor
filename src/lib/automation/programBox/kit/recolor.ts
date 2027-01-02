/** Recolors a solid-colored thing in OKLab while keeping its shading, either alone or blended into its photo without an edge rim. */
import { labelComponents } from '@/lib/pixelOps/connectedComponents';

import { bareGround } from './bareGround';
import { gleamsOn } from './burntGleam';
import { keptParts, partsBack, type RecolorOptions } from './keptParts';
import { ofMainColor, pictureIn } from './mainColor';
import { HALF, nearestSet, softened } from './maskPixels';
import { thingTone } from './thingTone';
import { paleStuff } from './paleStuff';
import { isPart } from './partOf';
import { byteOf, colorTable, middleOf } from './byColor';
import { checkedPicture, readColor } from './pictures';
import type { Named } from './setting';
import { finished, finishFor, notPrint } from './finish';
import { settledEdge } from './settledEdge';
import { eachWithLight, noiseOf, type ReadPixel } from './surface';

type Lab = readonly [number, number, number];

/** Of a byte. */
const LINEAR = Float64Array.from({ length: 256 }, (_, channel) => { const s = channel / 255; return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });

const srgb = (channel: number): number =>
  255 * (channel <= 0.0031308 ? 12.92 * Math.max(0, channel) : 1.055 * channel ** (1 / 2.4) - 0.055);

const byteShown = byteOf(srgb);
/** The same with its fractions, read off a table: along the square root this curve is nearly straight. */
const FINE = 2048, fine = Float64Array.from({ length: FINE + 2 }, (_, n) => srgb((n / FINE) ** 2)), shownFinely = (value: number): number => { if (!(value > 0)) return 0; if (value >= 1) return 255; const place = Math.sqrt(value) * FINE, n = Math.floor(place); return fine[n]! + (fine[n + 1]! - fine[n]!) * (place - n); };

/** Converts sRGB 0..255 into OKLab so hue and chroma shift without losing shading. */
function rgbToOklab(r: number, g: number, b: number): Lab {
  const lr = LINEAR[r]!, lg = LINEAR[g]!, lb = LINEAR[b]!;
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** `shown`: how linear light becomes a value of the picture. The three stand in `into` afterwards. */
function oklabToRgb(L: number, a: number, b: number, shown = srgb, into = new Float64Array(3)): Float64Array {
  // Three factors, for `** 3` takes six times as long and most of the ground comes through here.
  const x = L + 0.3963377774 * a + 0.2158037573 * b, y = L - 0.1055613458 * a - 0.0638541728 * b, z = L - 0.0894841775 * a - 1.291485548 * b, l = x * x * x, m = y * y * y, s = z * z * z;
  into[0] = shown(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s);
  into[1] = shown(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s);
  into[2] = shown(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s);
  return into;
}

const carried = ({ cutOff, name }: Named): { readonly name?: string; readonly cutOff?: readonly string[] } => ({
  ...(name === undefined ? {} : { name }),
  ...(cutOff === undefined ? {} : { cutOff }),
});

/** From this chroma on, in OKLab, a thing has a clear color; a pixel begins to be the thing's from the first share of it on, for a JPEG spreads some of it over the wall beside it, and is wholly so from the second on; and so much lighter than the middle of the thing, its own strength of color counts in full. */
const COLORED = 0.05, BLENDED = [0.12, 0.3] as const, /** A finish changes the white of a gleam, too. */ WITH_GLEAM = [0, 0.3] as const, LIT = 0.1;
/** A thing of a pale or a dark color, still from this chroma on, has a color, too: only what lies on the other side of gray is no part of it, like the leather on a navy bag or the wax in a pale blue jar. */
const /** Below this lightness a small difference is noise in the black, and no light that a new color should show as much. */ DIM = 0.35, LESS = 0.6, TINGED = 0.02, OTHER = -0.7, SAME = -0.2;
/** Next to black one step of the 256 in a file is a large step in this lightness, and a black thing has only the blocks of its JPEG there: below TOE it goes on straight, so they stay as faint in the new color. `much`: 1 for a black thing, 0 for one on which black is another stuff. */
/** The hue of a thing turns a little in its light and shade. Further round than the first, as sideways to along, a pixel begins to be of another stuff, and from the second on it is: the brown wood of a hanger in the collar of a pink cardigan. A paler one than TELLS has no hue to go by. */
const TURNED = [1, 2.1] as const, TELLS = [0.015, 0.03] as const;
const TOE = 0.12, evenly = (light: number, much: number): number => (light < TOE ? light + ((light ** 3 / TOE ** 2 + 2 * TOE) / 3 - light) * much : light);

/** White letters are all as bright as a gleam. Lighter than the thing by less than this, in its lightness, nothing on it gleams. */
const NO_GLEAM = 0.05;
/** In linear light: a place hardly brighter than what lies around it is a fold or a thread, and no gleam. */
const FAINTLY = 0.03, /** So light a thing of no clear color begins to have its gleams added as light, and wholly so from the second number on. */ ADDS = [0.6, 0.7] as const;
/** On a white thing the side in the light is nearly as bright as a gleam, but it is wide: from PALE on, wholly from so much more, a gleam is only what is brighter than that side, or the lit side of a white candle would be milky in dark red. */
const PALE = 0.7, WHOLLY = 0.15, /** White holds its light and shade in few steps: that side gets up to so much lighter in a dark color, or the ribs of a vase are gone; wholly so where it is LIT_BY so much lighter than the middle. */ SHOWS = 0.09, LIT_BY = 0.06;
/** Glaze, wax and metal change by less than 0.015 from pixel to pixel, knitted and woven stuff by more than 0.025. On cloth the way from PALE on is shorter by this part. */
const CLOTH = [0.015, 0.025] as const, SOONER = 0.8;
/** Next to white there is no room for the light on a thing: its lit side then ends at white, and the middle gives way by this part of what is wanting, no more than MOST_GIVEN; a thing lit by less than EVENLY gets just the color that was asked for. */
const GIVES = 0.5, MOST_GIVEN = 0.03, EVENLY = 0.02;
/** On a white, gray or black thing, or a pale one, print has a color of its own: so far from that of the thing it begins to be none of it, and from the second on it stays as it is. Colored light on white cloth is weaker. */
const PRINT = [0.045, 0.09] as const;

/** Texture grows with the light of a thing, and shrinks with it, but not as much: what gleams on black leather is only shade on white, and dark cloth has a sheen that white cloth has not. These are the powers of that light, and KEPT is the least of it that stays where the curve is flat. */
const LIGHTER = 0.4, DARKER = 0.35, KEPT = 0.7;
/** Lights for which the curve is reckoned; and with less noise than this, in steps of 256, a thing is drawn and no photo. */
const LIGHTS = 2048, DRAWN = 0.2;
/** How much lighter a gray gets by one step of 256. */
const stepAt = (light: number): number => { const value = Math.max(0.03, light) ** 3; return 1 / ((value <= 0.0031308 ? 255 * 12.92 : 255 * 1.055 / 2.4 * value ** (1 / 2.4 - 1)) * 3 * Math.max(0.03, light) ** 2); };

function recolorAlone(thing: Named, color: string, finish?: RecolorOptions['finish']): Named {
  const source = checkedPicture(thing);
  const [tr, tg, tb] = readColor(color);
  const [targetL, targetA, targetB] = rgbToOklab(tr, tg, tb);
  const { lit: litSide, mean: [mean, meanA, meanB] } = thingTone(source.data, rgbToOklab), black = Math.min(1, Math.max(0, DIM - mean) * 10), meanL = evenly(mean, black), end = Math.max(meanL, evenly(litSide, black));
  // A thing of a clear color can carry print or metal that has none of it: that is not the thing's color, and stays.
  const strong = Math.hypot(meanA, meanB), isColored = strong > COLORED, isTinged = strong > TINGED, dim = Math.max(0, DIM - meanL), strongSq = strong ** 2;
  const table = colorTable(source.data.length >> 2, rgbToOklab), { at: colorAt, values } = table;
  const readBits = Math.min(18, Math.max(10, Math.ceil(Math.log2(Math.max(1, source.data.length >> 2))))), readShift = 32 - readBits, readKnown = new Uint32Array(1 << readBits), readVals = new Float32Array(4 << readBits), blendRange = finish ? WITH_GLEAM : BLENDED, meanFloor = Math.max(meanL, 0.01);
  const read: ReadPixel = (r, g, b, into, at) => {
    const key = ((r << 16) | (g << 8) | b) + 1, slot = Math.imul(key, 0x9e3779b1) >>> readShift, base = slot * 4;
    if (readKnown[slot] !== key) {
      const from = colorAt(r, g, b), x = evenly(values[from]!, black), y = values[from + 1]!, z = values[from + 2]!, of = x / meanFloor;
      const share = isTinged ? (y * meanA + z * meanB) / strong / (strong * Math.min(1, Math.max(0.05, of))) : 1, aside = isColored ? 0 : Math.sqrt((y - meanA * of) ** 2 + (z - meanB * of) ** 2);
      const other = isColored && share > 0 ? Math.min(1, Math.max(0, (Math.abs(y * meanB - z * meanA) / (y * meanA + z * meanB) - TURNED[0]) / (TURNED[1] - TURNED[0]))) * Math.min(1, Math.max(0, (Math.hypot(y, z) - TELLS[0]) / (TELLS[1] - TELLS[0]))) : 0;
      readKnown[slot] = key;
      readVals[base] = x; readVals[base + 1] = Math.min(1, Math.max(0, isColored ? between(share, blendRange) * (1 - other) : Math.min((share - OTHER) / (SAME - OTHER), (PRINT[1] - aside) / (PRINT[1] - PRINT[0])))); readVals[base + 2] = y; readVals[base + 3] = z;
    }
    into[at] = readVals[base]!; into[at + 1] = readVals[base + 1]!; into[at + 2] = readVals[base + 2]!; into[at + 3] = readVals[base + 3]!;
  };
  // Cloth has no gleam, only a lit side: it is told by its threads.
  const { noise, rough: threads } = noiseOf(source, read, stepAt), pale = Math.min(1, Math.max(0, mean - PALE) / (WHOLLY * (1 - Math.min(1, Math.max(0, (threads - CLOTH[0]) / (CLOTH[1] - CLOTH[0]))) * SOONER))), lit = meanL + (end - meanL) * pale;
  // How much lighter than its middle the lit side would be in the new color, and the room there is up to white.
  const rise = meanL > 0 ? targetL * ((end + dim) / (meanL + dim) - 1) * LESS : 0, middle = targetL - Math.min(MOST_GIVEN, Math.max(0, rise - EVENLY - (1 - targetL)) * GIVES), squeezed = rise > 1 - middle ? (1 - middle) / rise : 1;
  const shows = lit > meanL ? SHOWS * (1 - targetL) * pale * Math.min(1, (lit - meanL) / LIT_BY) ** 2 / (lit - meanL) : 0;
  /** The light that this light gives in the new color, and how much of a gleam it is. */
  const gleamOf = (x: number): number => (x > lit ? Math.min(1, (x - lit) / Math.max(NO_GLEAM, 1 - lit)) : 0), usual = (x: number): number => {
    // A lit side is a little less lighter in the new color than it was in the old one, or the eye takes it for another color; only a gleam goes on to white.
    const gleam = gleamOf(x), more = meanL > 0 ? (x + dim) / (meanL + dim) - 1 : 0, even = Math.min(1, more > 0 ? middle + targetL * more * LESS * squeezed + Math.min(x - meanL, Math.max(0, lit - meanL)) * shows : middle * (1 + more));
    return even + (1 - (1 - targetL) * (1 - gleam) - even) * gleam ** 2;
  };
  const way = finishFor(finish), /** A gleam that is weaker takes less of the color away. */ pales = Math.min(1, way?.lit ?? 1), other = way && finished(way, usual(meanL), usual(end)), lightOf = other ? (x: number): number => other(usual(x)) : usual;
  // What depends on the light around a pixel alone, reckoned once for each light.
  const lights = new Float64Array(LIGHTS + 2), strengths = new Float64Array(LIGHTS + 2), noises = new Float64Array(LIGHTS + 2), grains = new Float64Array(LIGHTS + 2);
  for (let n = 0; n < LIGHTS + 2; n += 1) {
    const x = n / LIGHTS, now = lightOf(x), rate = now / Math.max(0.05, x + dim), most = rate ** (rate > 1 ? LIGHTER : DARKER);
    lights[n] = now; strengths[n] = (way?.texture ?? 1) * Math.min(most, Math.max(most * KEPT, (lightOf(x + 0.005) - lightOf(Math.max(0, x - 0.005))) / Math.min(0.01, x + 0.005)));
    noises[n] = 2 * (noise * stepAt(x)) ** 2; grains[n] = Math.min(1, stepAt(now) / Math.max(1e-6, strengths[n]! * stepAt(x)));
  }
  const data = new Uint8ClampedArray(source.data.length), made = new Float64Array(3), { data: old } = source, weaker = Math.min(1, strong / Math.max(1e-6, Math.hypot(targetA, targetB))), label = isColored ? paleStuff(source, table, [mean, meanA, meanB]) : null;
  // On a pale thing a gleam is added as light, for the way from its lit side to white is too short to tell how strong it is.
  const isPale = isColored ? 0 : between(mean, ADDS), gleams = isPale > 0 ? gleamsOn(source, (r, g, b) => values[colorAt(r, g, b)]!, end) : null, adds = isPale * (gleams?.isTold ?? 0), hasNoise = noise > DRAWN;
  let added = 0;
  const withGleam = (value: number): number => shownFinely(value + added);
  eachWithLight(source, read, Math.max(lit, end), (pixel, numbers, from, seen, spread) => {
    const at = pixel * 4, own = way ? notPrint(numbers[from + 1]!) : numbers[from + 1]!, r = old[at]!, g = old[at + 1]!, b = old[at + 2]!;
    data[at + 3] = old[at + 3]!;
    const stays = label?.[pixel] ?? 0;
    let around = seen;
    added = 0;
    if (gleams && seen > gleams.lit) {
      const under = gleams.under(pixel % source.width, Math.floor(pixel / source.width));
      if (seen > under) { const more = Math.min(1, seen) ** 3 - under ** 3; added = (more * more / (more + FAINTLY) + (gleams.cutOff?.[pixel] ?? 0)) * adds * pales; around = seen - (seen - under) * adds; }
    }
    if (own === 0 && stays === 0) { data[at] = r; data[at + 1] = g; data[at + 2] = b; return; }
    const x = numbers[from]!, y = numbers[from + 2]!, z = numbers[from + 3]!, place = Math.min(1, Math.max(0, around)) * LIGHTS, n = Math.floor(place), base = lights[n]! + (lights[n + 1]! - lights[n]!) * (place - n);
    // Texture goes along at its strength; noise only as far as this photo has it at that light. Next to white, both give way.
    const rough = (x - seen) * strengths[n]! * (spread > 0 ? 1 - (1 - grains[n]!) * Math.min(1, noises[n]! / spread) : 1), room = Math.max(1e-6, 1 - base), light = Math.max(0, base + (rough > 0 ? rough * room / (room + rough) : rough));
    // Its lit side is as strong in the new color as it was in the old one: clay stays clay there, and only a real gleam is white. A gray thing cannot tell, so its light pales the color.
    const gleam = gleamOf(around) * pales, chroma = around > meanL && meanL < 1 ? (isColored ? 1 - Math.max(0, 1 - (y * meanA + z * meanB) / strong / strong) * Math.min(1, Math.max(0, x - meanL) / LIT) * pales : 1 - gleam ** 2 * 0.8) * Math.min(1, light / Math.max(1e-6, base)) : targetL > 0 ? light / targetL : 0;
    const full = Math.min(1.25, Math.max(0.25, chroma));
    // A little of a light of another color stays. The thing's own color is taken out along its hue, for in shade there is less of it, and the rest would be the opposite one.
    const along = isColored ? (y * meanA + z * meanB) / strongSq : 1;
    const oa = targetA * full + (y - meanA * along) * 0.25, ob = targetB * full + (z - meanB * along) * 0.25;
    let m0: number, m1: number, m2: number;
    if (added > 0) {
      oklabToRgb(light, oa, ob, withGleam, made);
      m0 = made[0]!; m1 = made[1]!; m2 = made[2]!;
    } else {
      const lx = light + 0.3963377774 * oa + 0.2158037573 * ob, ly = light - 0.1055613458 * oa - 0.0638541728 * ob, lz = light - 0.0894841775 * oa - 1.291485548 * ob, ll = lx * lx * lx, mm = ly * ly * ly, ss = lz * lz * lz;
      m0 = shownFinely(4.0767416621 * ll - 3.3077115913 * mm + 0.2309699292 * ss);
      m1 = shownFinely(-1.2684380046 * ll + 2.6097574011 * mm - 0.3413193965 * ss);
      m2 = shownFinely(-0.0041960863 * ll - 0.7034186147 * mm + 1.707614701 * ss);
    }
    // Between two steps of 256 a photo has both, mixed: rounded all one way, a soft light would show its steps.
    const mixed = hasNoise ? ((Math.imul(pixel ^ (pixel >>> 13), 0x9e3779b1) ^ (pixel * 0x85ebca6b)) >>> 8) / 16_777_216 - 0.5 : 0;
    data[at] = r + (m0 - r) * own + mixed; data[at + 1] = g + (m1 - g) * own + mixed; data[at + 2] = b + (m2 - b) * own + mixed;
    // A label on it keeps its light and its letters; what it took on of the old color is of the new one now, no stronger than it was.
    if (stays > 0) { const took = Math.max(0, along), gets = Math.min(1, took) * weaker; oklabToRgb(x, y - meanA * took + targetA * gets, z - meanB * took + targetB * gets, shownFinely, made); for (let c = 0; c < 3; c += 1) data[at + c] = data[at + c]! + (made[c]! - data[at + c]!) * stays; }
  });
  return { width: source.width, height: source.height, left: source.left, top: source.top, data, ...carried(thing) };
}

/** The mean of the new colors of those pixels whose old color is the thing's own. */
function meanWhere(data: Uint8ClampedArray, before: Uint8ClampedArray, isIn: (lab: Lab) => boolean): Lab {
  const sum = [0, 0, 0], { at: newAt, values: fresh } = colorTable(data.length >> 4, rgbToOklab), { at: ownAt, values: isOwn } = colorTable(data.length >> 4, (r, g, b) => [Number(isIn(rgbToOklab(r, g, b))), 0, 0]);
  let count = 0;
  for (let at = 0; at < data.length; at += 16) if (before[at + 3]! >= 200 && isOwn[ownAt(before[at]!, before[at + 1]!, before[at + 2]!)]!) { count += 1; const from = newAt(data[at]!, data[at + 1]!, data[at + 2]!); for (let c = 0; c < 3; c += 1) sum[c]! += fresh[from + c]!; }
  return [sum[0]! / Math.max(1, count), sum[1]! / Math.max(1, count), sum[2]! / Math.max(1, count)];
}

/** How far the light of a thing shines on its ground, as a share of its shorter side, and how much of it is taken: a shadow is a little warm by itself. Stronger than FAINT it is no shine but another thing of that color, except right at the edge; and a ground less even than EVEN has colors of its own. */
const /** A mirror image has never all of the color of its thing: what has is the same stuff going on, a bag under its handles. From here on, as a share of that color, less is taken. */ MIRROR_MOST = 0.75, SHINES = 0.7, FAINT = 0.05, EVEN = 0.012, TAKEN = 0.7, /** A shine lies straight between the ground and the color of the thing. So far aside of that, as a share of its strength, it is another color: a yellow sun beside a red badge has red in it and is none. */ ASIDE = 0.5, /** Of 255: a pixel of the edge that is covered less still has some of the old color. */ WHOLE = 235, /** So many times its own height a mirror image reaches down before nothing of it is left. */ MIRRORED = 1.6, /** With so much of the color of the thing a pixel right at it is a rest of the thing that the cut missed. */ LEFT_OVER = 0.35, /** So many times the width of such a rest it is looked at, and from the first on it goes on. */ GOES_ON = [1.3, 2] as const, /** With so much of the color of the thing it is the same stuff, and no light or mirror image of it. */ SAME_STUFF = 0.7, /** Pixels over which grain is evened out before that is told. */ GRAIN = 4;
/** A rest that the cut missed is a hair of the thing, and behind it lies ground. Where the same stuff goes on farther out without a gap, a rim beside the inside of a bowl, it is what stands beside the part, and no light of it. */
function goingOn({ far, high, rim, wide }: { readonly far: Float32Array; readonly wide: number; readonly high: number; readonly rim: number }, isSame: (p: number) => boolean): Uint8Array {
  const size = { width: wide, height: high }, most = rim * GOES_ON[1], solid = softened(Uint8Array.from(far, (one, p) => (one === 0 || (one <= most && isSame(p)) ? 255 : 0)), size, GRAIN), is = Uint8Array.from(far, (one, p) => (one > 0 && one <= most && solid[p]! >= HALF ? 1 : 0)), { components, labels } = labelComponents(is, wide, high, 4), begins = new Uint32Array(components.length + 1), ends = new Uint32Array(components.length + 1);
  for (let p = 0; p < is.length; p += 1) if (is[p]) { if (far[p]! <= rim / 2) begins[labels[p]!]! += 1; if (far[p]! > rim * GOES_ON[0]) ends[labels[p]!]! += 1; }
  const goesOn = is.map((one, p) => (one && begins[labels[p]!]! > rim * rim && ends[labels[p]!]! > rim * rim ? 1 : 0));
  // A gleam on it is paler, and belongs to it.
  if (!goesOn.includes(1)) return goesOn;
  const near = nearestSet(goesOn, size, most);
  return goesOn.map((_, p) => Number(near.far(p) <= most * most));
}
/** From each place the way to the nearest 0, along rows, columns and corners; a step down counts `down`. */
function farFrom(far: Float32Array, wide: number, high: number, down: number): void {
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1, p += 1) {
    let is = far[p]!;
    if (is === 0) continue;
    if (x) { const by = far[p - 1]! + 1; if (by < is) is = Math.fround(by); }
    if (y) {
      const above = p - wide, by = far[above]! + down;
      if (by < is) is = Math.fround(by);
      if (x) { const aside = far[above - 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
      if (x < wide - 1) { const aside = far[above + 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
    }
    far[p] = is;
  }
  for (let y = high - 1, p = far.length - 1; y >= 0; y -= 1) for (let x = wide - 1; x >= 0; x -= 1, p -= 1) {
    let is = far[p]!;
    if (is === 0) continue;
    if (x < wide - 1) { const by = far[p + 1]! + 1; if (by < is) is = Math.fround(by); }
    if (y < high - 1) {
      const below = p + wide, by = far[below]! + 1;
      if (by < is) is = Math.fround(by);
      if (x) { const aside = far[below - 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
      if (x < wide - 1) { const aside = far[below + 1]! + 1.41; if (aside < is) is = Math.fround(aside); }
    }
    far[p] = is;
  }
}
/** Its mirror image lies under a thing, where it stands: 1 there, and less beside its foot and higher up, little by little. Else the place where it begins is seen as a straight line across a soft shadow. */
const FOOT = 0.85, BESIDE_FOOT = 0.08, UNDER = [0.8, 0.95] as const;
function underOf({ data, height, width }: Named): (x: number, y: number) => number {
  const soft = Math.max(2, Math.round(width * BESIDE_FOOT)), pad = soft * 2, long = width + pad * 2;
  let stands = new Float64Array(long);
  for (let x = 0; x < width; x += 1) for (let y = height - 1; y >= height * FOOT; y -= 1) if (data[(y * width + x) * 4 + 3]! > 127) { stands[x + pad] = 1; break; }
  for (let turn = 0; turn < 2; turn += 1) {
    const was = stands, sums = new Float64Array(long + 1);
    for (let x = 0; x < long; x += 1) sums[x + 1] = sums[x]! + was[x]!;
    stands = was.map((_, x) => { const from = Math.max(0, x - soft), to = Math.min(long, x + soft + 1); return (sums[to]! - sums[from]!) / (soft * 2 + 1); });
  }
  return (x, y) => (stands[x + pad] ?? 0) * Math.min(1, Math.max(0, (y / height - UNDER[0]) / (UNDER[1] - UNDER[0])));
}
/** A clay mug throws a reddish light on the table around it. Once the mug is green, that light, and its mirror image on a table, are as much green as they were red; their brightness, and so the shadow, stays. */
function shineAgain({ data, height, width }: Named, own: Named, whole: Named, fresh: Named, left: number, top: number, bareAt: (x: number, y: number) => number): void {
  // A mirror image on a table is as tall as its thing: so far down the way counts less.
  const reach = Math.max(4, Math.round(Math.min(own.width, own.height) * SHINES)), down = Math.min(1, reach / (own.height * MIRRORED)), room = Math.ceil(reach * 1.5), x0 = Math.max(0, left - room), y0 = Math.max(0, top - room), wide = Math.min(width, left + own.width + room) - x0, high = Math.min(height, top + own.height + Math.ceil(room / down)) - y0;
  if (wide <= 0 || high <= 0) return;
  const farOf = (thing: Named): Float32Array => {
    const far = new Float32Array(wide * high).fill(Infinity);
    for (let y = 0; y < own.height; y += 1) for (let x = 0; x < own.width; x += 1) { const u = x + left - x0, v = y + top - y0; if (thing.data[(y * own.width + x) * 4 + 3]! > WHOLE && u >= 0 && v >= 0 && u < wide && v < high) far[v * wide + u] = 0; }
    farFrom(far, wide, high, down);
    return far;
  };
  // What stays as it is throws the light it always threw: what lies nearer to it than to the part with the new color is left alone.
  const far = farOf(whole), farOwn = own === whole ? far : farOf(own), isIts = (p: number): number => (farOwn === far ? 1 : Math.max(0, 1 - (farOwn[p]! - far[p]!) / Math.max(2, far[p]! / 2)));
  const at = (p: number): number => ((Math.floor(p / wide) + y0) * width + p % wide + x0) * 4, { at: slotOf, values: labs } = colorTable(far.length, rgbToOklab), labAt = (p: number): number => { const i = at(p); return slotOf(data[i]!, data[i + 1]!, data[i + 2]!); };
  let rings = 0;
  for (let p = 0; p < far.length; p += 7) if (far[p]! > reach && far[p]! <= room) rings += 1;
  const ringL = new Float64Array(rings), ringA = new Float64Array(rings), ringB = new Float64Array(rings);
  rings = 0;
  for (let p = 0; p < far.length; p += 7) if (far[p]! > reach && far[p]! <= room) { const lab = labAt(p), l = labs[lab]!; if (l > 0.2) { ringL[rings] = l; ringA[rings] = labs[lab + 1]!; ringB[rings] = labs[lab + 2]!; rings += 1; } }
  if (rings < 40) return;
  const middle = (of: (n: number) => number): number => middleOf(Float64Array.from({ length: rings }, (_, n) => of(n)));
  // The color of the ground for each part of its brightness: in a shadow both go down together.
  const groundA = middle((n) => ringA[n]! / ringL[n]!), groundB = middle((n) => ringB[n]! / ringL[n]!), rough = middle((n) => Math.hypot(ringA[n]! - groundA * ringL[n]!, ringB[n]! - groundB * ringL[n]!));
  const { isIn, mean: [meanL, meanA, meanB] } = thingTone(own.data, rgbToOklab), toA = meanA - groundA * meanL, toB = meanB - groundB * meanL, [freshL, freshA, freshB] = meanWhere(fresh.data, own.data, isIn), byA = freshA - groundA * freshL - toA, byB = freshB - groundB * freshL - toB, long = Math.hypot(toA, toB);
  if (rough > EVEN || long < FAINT) return;
  const under = underOf(whole), rimOf = reach * 0.03 + 3, { isGround, isThrown } = bareGround({ wide, high, far, reach, room, rim: rimOf, ground: [groundA, groundB], rough, way: [toA / long, toB / long], tintAt: (p, into) => { const lab = labAt(p), light = Math.max(labs[lab]!, 0.05); into[0] = labs[lab + 1]! / light; into[1] = labs[lab + 2]! / light; } });
  const isOther = goingOn({ far, wide, high, rim: rimOf }, (p) => { const lab = labAt(p), l = labs[lab]!, byRed = labs[lab + 1]! - groundA * l, byYellow = labs[lab + 2]! - groundB * l, much = (byRed * toA + byYellow * toB) / long; return much > long * SAME_STUFF && Math.abs(byRed * toB - byYellow * toA) / long < much * ASIDE; });
  for (let y = 0, p = 0; y < high; y += 1) for (let x = 0, i = ((y + y0) * width + x0) * 4; x < wide; x += 1, p += 1, i += 4) {
    if (far[p]! === 0 || far[p]! >= reach || isIts(p) === 0 || isOther[p]) continue;
    const lab = slotOf(data[i]!, data[i + 1]!, data[i + 2]!), l = labs[lab]!, a = labs[lab + 1]!, b = labs[lab + 2]!, byRed = a - groundA * l, byYellow = b - groundB * l, much = (byRed * toA + byYellow * toB) / long, aside = Math.max(0, Math.abs(byRed * toB - byYellow * toA) / long - rough * 2);
    if (much <= 0 || aside >= much * ASIDE * 2) continue;
    const below = under(x + x0 - left, y + y0 - top) * Math.min(1, Math.max(0, (MIRROR_MOST - much / long) / 0.15)), rim = Math.max(0, 1 - far[p]! / rimOf), most = FAINT * (1 + rim * 4), takes = bareAt(x + x0 - left, y + y0 - top) * isIts(p) * much * Math.min(1, 2 - aside / (much * ASIDE)) * Math.min(1, Math.max(0, 2 - much / most)) * (below + (1 - below) * (TAKEN + (1 - TAKEN) * rim)) * Math.min(1, (1 - far[p]! / reach) / 0.6) * (below + (1 - below) * isThrown(p) * Math.max(isGround(p), rim > 0 ? Math.min(1, (much / long - LEFT_OVER) / 0.15) : 0));
    if (takes > 0.001) { const [red, green, blue] = oklabToRgb(l, a + byA / long * takes, b + byB / long * takes, byteShown); data[i] = red; data[i + 1] = green; data[i + 2] = blue; }
  }
}

/** The ground is read so far around a pixel of the edge, and is gray where none is so near. Its color and that of the thing lie so far apart, of 255: from TINTS on a tint that cannot be is seen, and from TELLS_HOW on, wholly from the second number on, how much of the thing is there, which cream on white does not tell. */
const BESIDE = 4, TINTS = [6, 14] as const, TELLS_HOW = [30, 50] as const;
const between = (value: number, [low, high]: readonly [number, number]): number => Math.min(1, Math.max(0, (value - low) / (high - low)));
/** The cover of a soft cut is often wider than the thing: more of the old color would be taken off than the photo has there, and its opposite would be left, a green rim on what was pink. So a pixel of the edge is asked for its color, too. Gives the cover that counts, and in `back` the color that was not there to be taken off. */
function coverBy(base: Named, own: Named, x: number, y: number, left: number, top: number, wide: number, back: Float64Array): number {
  const from = (y * own.width + x) * 4, to = ((y + top) * base.width + x + left) * 4, sum = [0, 0, 0];
  let count = 0;
  for (let v = Math.max(0, y + top - BESIDE); v <= Math.min(base.height - 1, y + top + BESIDE); v += 1) for (let u = Math.max(0, x + left - BESIDE); u <= Math.min(base.width - 1, x + left + BESIDE); u += 1) {
    const inX = u - left, inY = v - top;
    if (inX >= 0 && inY >= 0 && inX < own.width && inY < own.height && own.data[(inY * own.width + inX) * 4 + 3]! > 8) continue;
    count += 1; for (let c = 0; c < 3; c += 1) sum[c]! += base.data[(v * base.width + u) * 4 + c]!;
  }
  // Of each its color without its light: a shadow at the hem is no ground.
  const light = (data: ArrayLike<number>, at: number): number => (data[at]! + data[at + 1]! + data[at + 2]!) / 3, ground = light(sum, 0), its = light(own.data, from), here = light(base.data, to);
  let along = 0, all = 0;
  for (let c = 0; c < 3; c += 1) { const of = (sum[c]! - ground) / Math.max(1, count), way = own.data[from + c]! - its - of; back[c] = way; along += (base.data[to + c]! - here - of) * way; all += way * way; }
  const apart = Math.sqrt(all), wants = Math.max(0, wide - Math.max(0, along / Math.max(1, all))), less = wants * between(apart, TELLS_HOW), tint = (wants - less) * between(apart, TINTS);
  for (let c = 0; c < 3; c += 1) back[c]! *= tint;
  return wide - less;
}

/** `thing` can be what is left of the `whole` one without its print. */
function recolorOnPhoto(photo: Named, given: Named, color: string, whole?: Named, finish?: RecolorOptions['finish'], isAround = true): Named {
  // What partOf gave is soft by its color already.
  const base = checkedPicture(photo), { isSettled, thing } = whole ? settledEdge(base, checkedPicture(given) as Named) : { isSettled: null, thing: given }, own = checkedPicture(thing);
  const fresh = recolorAlone(thing, color, finish);
  const out = base.data.slice(), back = new Float64Array(3);
  const offsetX = own.left - base.left, offsetY = own.top - base.top;
  // At an edge pixel, photo = cover * thing + (1 - cover) * ground, so adding cover * (new - old) swaps the thing cleanly.
  for (let y = 0; y < own.height; y += 1) {
    const py = offsetY + y;
    if (py < 0 || py >= base.height) continue;
    for (let x = 0; x < own.width; x += 1) {
      const px = offsetX + x;
      if (px < 0 || px >= base.width) continue;
      const from = (y * own.width + x) * 4, to = (py * base.width + px) * 4, seen = base.data[to + 3]!;
      if (own.data[from + 3] === 0 || seen === 0) continue;
      // Of a pixel that is itself half clear, the color is all the thing's: only the share of what is there counts.
      const wide = Math.min(1, own.data[from + 3]! / seen), isInside = own.data[from] === base.data[to] && own.data[from + 1] === base.data[to + 1] && own.data[from + 2] === base.data[to + 2], isKnown = isInside || isSettled?.[y * own.width + x] === 1, cover = isKnown ? wide : coverBy(base, own, x, y, offsetX, offsetY, wide, back);
      for (let c = 0; c < 3; c += 1) out[to + c] = base.data[to + c]! + cover * (fresh.data[from + c]! - own.data[from + c]!) + (isKnown ? 0 : back[c]!);
    }
  }
  const made = { width: base.width, height: base.height, left: base.left, top: base.top, data: out };
  if (whole && isAround) shineAgain(made, checkedPicture(given) as Named, whole, fresh, offsetX, offsetY, (x, y) => {
    // A settled pixel has its share of the new color already: the white sole of a red shoe is no ground that the red shines on.
    const p = y * own.width + x;
    return x >= 0 && y >= 0 && x < own.width && y < own.height && isSettled?.[p] ? 1 - own.data[p * 4 + 3]! / 255 : 1;
  });
  return { ...made, ...carried(photo) };
}

/** Gives a thing alone in a new color, or the whole photo with that thing recolored cleanly along its edge. */
export function recolor(thing: Named, color: string, how?: RecolorOptions): Named;
export function recolor(photo: Named, thing: Named, color: string, how?: RecolorOptions): Named;
export function recolor(photo: Named, place: readonly number[] | readonly (readonly number[])[], color: string, how?: RecolorOptions): Named;
export function recolor(photo: Named, mask: { readonly cut: () => Named }, color: string, how?: RecolorOptions): Named;
export function recolor(first: Named, given: Named | { readonly cut: () => Named } | string | readonly number[] | readonly (readonly number[])[], third?: string | RecolorOptions, fourth?: RecolorOptions): Named {
  // A mask says as well as its cut which part of the photo is meant.
  const second = typeof given === 'object' && 'cut' in given ? given.cut() : given;
  if (typeof second === 'string' && typeof third !== 'string') { const thing = checkedPicture(first), { parts, rest } = keptParts(third ?? {}, thing); return rest === thing ? recolorAlone(first, second, third?.finish) : partsBack(recolorOnPhoto(first, rest, second, undefined, third?.finish), first, parts); }
  const place = typeof third === 'string' ? pictureIn(first, second) : null;
  if (typeof third === 'string' && place) { const { parts, rest } = keptParts(fourth ?? {}, place); return partsBack(recolorOnPhoto(first, ofMainColor(rest, first, fourth?.gaps, rgbToOklab), third, undefined, fourth?.finish), first, parts); }
  if (typeof third === 'string') { const thing = checkedPicture(second as Named), isColor = isPart(second as Named), { parts, rest } = keptParts(fourth ?? {}, thing, isColor); return partsBack(recolorOnPhoto(first, rest === thing ? second as Named : rest, third, isColor ? undefined : thing, fourth?.finish), first, parts); }
  throw new Error("recolor takes (thing, '#rrggbb') or (photo, thing, '#rrggbb'), and then {keep: [what stays]}.");
}

/** The thing in that color and the photo around it as it was: the colored light on the ground is not even looked for, which takes longer than all the rest. */
export const recolorInside = (photo: Named, thing: Named, color: string): Named => recolorOnPhoto(photo, thing, color, checkedPicture(thing) as Named, undefined, false);
