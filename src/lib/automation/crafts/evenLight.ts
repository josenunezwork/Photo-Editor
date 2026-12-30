/**
 * One light for a set of photos. A photo is read small, all readings are held against each other, and each photo gets the light
 * that brings it to the others: told from a paper of another color, never so much that pale things turn plain white, and with a
 * word on what sets it apart.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { away } from '@/lib/automation/imagine/plane';
import { linearToSrgbChannel as toStored, srgbToLinearChannel as toLinear } from '@/lib/color/color';
import { deltaE2000Lab, linearRgbToLab, median, SRGB8_TO_LINEAR, type CieLab } from '@/lib/marketplace/color';

type Channel = 0 | 1 | 2;
export type Rgb = readonly [number, number, number];

export interface LightReading {
  /** Linear, 0 to 1. Null without a plain ground. */
  readonly paper: Rgb | null;
  /** What shines on the thing, linear: that is the light itself. */
  readonly glint: Rgb | null;
  /** Six parts of the thing from dark to light, linear. */
  readonly tones: readonly Rgb[] | null;
  /** The lightest parts that are not cut off yet, for each channel, as stored, 0 to 1. */
  readonly lights: Rgb;
  /** `angle` in degrees: 0 below the thing, 90 to its right. */
  readonly shadow: { readonly angle: number; readonly dark: number } | null;
  readonly fill: number | null;
  readonly foot: number | null;
}
/** First `cast`, then `raise`, both on linear light; above `knee`, as stored, a straight line to white. */
export interface Light { readonly cast: Rgb; readonly raise: number; readonly knee: number | null }
export interface Evened {
  /** Null: leave its light as it is. */
  readonly light: Light | null;
  /** Its ground will still look unlike the others'. */
  readonly isOtherPaper: boolean;
  /** For the person; empty when nothing sets it apart. */
  readonly say: readonly string[];
}

const CHANNELS: readonly Channel[] = [0, 1, 2], SAME: Rgb = [1, 1, 1];
const each = (of: (c: Channel) => number): Rgb => [of(0), of(1), of(2)];
const level = ([r, g, b]: Rgb): number => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const labOf = ([r, g, b]: Rgb): CieLab => linearRgbToLab(r, g, b);
const apart = (one: CieLab, other: CieLab): number => Math.hypot(one.l - other.l, one.a - other.a, one.b - other.b);

/** A ground is plain up to this unevenness, in steps of 255, and from this lightness on. */
const MOST_UNEVEN = 6, LEAST_LIGHT = 55;
/** This near its paper a pixel is paper, and is meant to get as light as the others' paper. */
const LIKE_PAPER = 12;
/** A shadow takes the same share of all three colors, and between these shares of the light. */
const SHADOW = { step: 10, least: 0.25, most: 0.98, spread: 0.08 };
const TONES = 6;

/** `photo` about 640 pixels long: smaller, the rim of white china is averaged with its paper. `thing`: 128 and more where a thing is. */
export function readLight({ data, height, width }: Pixels, thing: Uint8Array): LightReading {
  const count = width * height, band = Math.max(1, Math.min(8, Math.floor(Math.min(width, height) * 0.015))), rim: readonly [number[], number[], number[]] = [[], [], []];
  const isThing = (p: number): boolean => thing[p]! >= 128 && data[p * 4 + 3]! >= 128;
  let left = width, top = height, right = 0, bottom = 0;
  for (let p = 0; p < count; p += 1) {
    const x = p % width, y = (p - x) / width;
    if (isThing(p)) { left = Math.min(left, x); right = Math.max(right, x + 1); top = Math.min(top, y); bottom = Math.max(bottom, y + 1); }
    else if (data[p * 4 + 3]! >= 245 && (x < band || y < band || x >= width - band || y >= height - band)) for (const c of CHANNELS) rim[c].push(data[p * 4 + c]!);
  }
  const ground = each((c) => Math.round(median(rim[c]))), off = Math.sqrt(CHANNELS.reduce<number>((sum, c) => sum + rim[c].reduce((all, value) => all + (value - ground[c]) ** 2, 0), 0) / Math.max(1, rim[0].length * 3));
  const plain = each((c) => SRGB8_TO_LINEAR[ground[c]]!), paper = rim[0].length >= 24 && off <= MOST_UNEVEN && labOf(plain).l >= LEAST_LIGHT ? plain : null;

  // Along the rim a mask takes a strip of paper along, which would pass for a white glint in the light of just that paper.
  const far = away((p) => !isThing(p), width, height, width + height), inside: number[] = [];
  let deepest = 0;
  for (let p = 0; p < count; p += 1) deepest = Math.max(deepest, far[p]!);
  const least = Math.max(2, Math.max(width, height) * 3 / 320, deepest / 4), bright = (p: number): number => 0.2126 * data[p * 4]! + 0.7152 * data[p * 4 + 1]! + 0.0722 * data[p * 4 + 2]!;
  for (let p = 0; p < count; p += 1) if (far[p]! >= least) inside.push(p);
  inside.sort((a, b) => bright(a) - bright(b));
  const mean = (places: readonly number[]): Rgb => each((c) => places.reduce((sum, p) => sum + SRGB8_TO_LINEAR[data[p * 4 + c]!]!, 0) / places.length);
  // What is cut off is white in any light.
  const whole = inside.filter((p) => CHANNELS.every((c) => data[p * 4 + c]! < 254));

  const levels = CHANNELS.map(() => new Uint32Array(256)), drops: number[] = [];
  let seen = 0, sumX = 0, sumY = 0;
  for (let p = 0; p < count; p += 1) {
    if (data[p * 4 + 3]! < 128) continue;
    seen += 1;
    const by = paper ? Math.max(...CHANNELS.map((c) => Math.abs(data[p * 4 + c]! - ground[c]))) : 255;
    if (by > LIKE_PAPER) for (const c of CHANNELS) levels[c]![data[p * 4 + c]!]! += 1;
    if (!paper || by <= SHADOW.step || thing[p]! >= 8) continue;
    const shares = each((c) => SRGB8_TO_LINEAR[data[p * 4 + c]!]! / Math.max(0.001, paper[c])), low = Math.min(...shares), high = Math.max(...shares);
    if (low < SHADOW.least || high > SHADOW.most || high - low > SHADOW.spread) continue;
    sumX += p % width; sumY += Math.floor(p / width); drops.push(1 - level(shares));
  }
  const lights = each((c) => {
    const counts = levels[c]!;
    let at = 253;
    for (let past = counts[at]!; at > 0 && past <= seen * 0.003; past += counts[at]!) at -= 1;
    return at / 255;
  });
  const isThere = right > left, hasShadow = isThere && drops.length >= Math.max(16, (right - left) * (bottom - top) * 0.01);
  return {
    paper, lights,
    glint: whole.length ? mean(whole.slice(-Math.max(5, Math.round(whole.length / 100)))) : null,
    tones: inside.length >= TONES * 3 ? Array.from({ length: TONES }, (_, k) => mean(inside.slice(Math.floor(k * inside.length / TONES), Math.floor((k + 1) * inside.length / TONES)))) : null,
    shadow: hasShadow ? { angle: Math.atan2(sumX / drops.length - (left + right) / 2, sumY / drops.length - (top + bottom) / 2) * 180 / Math.PI, dark: median(drops) } : null,
    fill: isThere ? Math.max((right - left) / width, (bottom - top) / height) : null,
    foot: isThere ? bottom / height : null,
  };
}

/** A stored value, 0 to 1, under a light. */
function through({ cast, knee, raise }: Light, c: Channel, value: number): number {
  const lit = Math.min(1, toLinear(value) * cast[c]), at = toStored(lit);
  if (knee === null || at <= knee) return Math.min(1, toStored(lit * raise));
  const from = Math.min(1, toStored(toLinear(knee) * raise));
  return from + (at - knee) / (1 - knee) * (1 - from);
}
const relit = (color: Rgb, light: Light): Rgb => each((c) => toLinear(through(light, c, toStored(Math.min(1, color[c])))));

/** A new picture; the given one stays. */
export function relight<T extends Pixels>(photo: T, light: Light): T {
  const [r, g, b] = CHANNELS.map((c) => Uint8ClampedArray.from({ length: 256 }, (_, value) => through(light, c, value / 255) * 255)) as [Uint8ClampedArray, Uint8ClampedArray, Uint8ClampedArray], data = photo.data.slice();
  for (let at = 0; at < data.length; at += 4) { data[at] = r[data[at]!]!; data[at + 1] = g[data[at + 1]!]!; data[at + 2] = b[data[at + 2]!]!; }
  return { ...photo, data };
}

/** All of these are in Lab and were read off real shop photos. A glint with less color than WHITE is white to the eye, below CREAM on a cream thing too; and so much of its color must go for one reading to beat the other. */
const WHITE = 4, CREAM = 5, CLEARER = 0.55;
/** A pale cream glaze has no green or pink of its own: such a cast on it is the light's. */
const GREEN_NEUTRAL = 1.5, GREEN_CAST = 2.5, CREAM_WARM = 9, PALE = 70;
/** Whether a tinted paper is white paper in tinted light (true) or a colored paper (false); null where nothing on the thing is white either way, as on a red mug. */
export function tintIsLight(glint: Rgb, paper: Rgb, untinted: Rgb): boolean | null {
  const by = level(paper) / level(untinted), here = labOf(glint), clean = labOf(each((c) => Math.min(1, glint[c] * untinted[c] / Math.max(1e-4, paper[c]) * by)));
  const asItIs = Math.hypot(here.a, here.b), without = Math.hypot(clean.a, clean.b);
  if (without < CREAM && without < asItIs * CLEARER) return true;
  if (asItIs < WHITE && asItIs < without * CLEARER) return false;
  const green = labOf(paper).a - labOf(untinted).a, isCream = ({ a, b, l }: CieLab): boolean => l >= PALE && Math.abs(a) <= GREEN_NEUTRAL && b >= -2 && b <= CREAM_WARM;
  if (Math.abs(green) < GREEN_CAST || green * (here.a - clean.a) <= 0) return null;
  if (isCream(clean) && Math.abs(here.a) >= GREEN_CAST && Math.abs(clean.a) < Math.abs(here.a) * CLEARER) return true;
  return isCream(here) && Math.abs(clean.a) >= GREEN_CAST && Math.abs(here.a) < Math.abs(clean.a) * CLEARER ? false : null;
}

/** Past CUT_OFF a channel shows as cut off. Above the knee so much of the steps between pale parts must stay, or china looks like cut paper. */
const CUT_OFF = 253 / 255, KNEE = 0.78, KEPT_STEPS = 0.45;
/** With room for this share of the light it lacks, in stops, a photo is a dark one; with less, it was light enough and stands on a darker paper. */
const DARK_PHOTO = 0.6;
/** Made darker than this for its tint, 0.93 as stored, a photo would stand out as the dark one; and a smaller gain than WORTH is no gain. */
const MOST_DARKER = 0.93 ** 2.2, WORTH = 0.02;

const burnsOut = (lights: Rgb, light: Light): boolean => Math.max(...CHANNELS.map((c) => through(light, c, lights[c]))) > Math.max(CUT_OFF, ...lights) + 1e-6;

/** The light as far as pale parts allow: first bent under a shoulder, then less of it. */
export function holdLight(lights: Rgb, paper: Rgb, light: Light): Light | null {
  if (!burnsOut(lights, light)) return light;
  const tint: Light = { ...light, raise: 1, knee: null };
  if (burnsOut(lights, tint)) {
    const room = toLinear(CUT_OFF) / Math.max(...CHANNELS.map((c) => toLinear(lights[c]) * light.cast[c]));
    return room < MOST_DARKER ? null : { ...tint, cast: each((c) => light.cast[c] * room) };
  }
  const own = toStored(level(relit(paper, tint))), knee = Math.max(KNEE, own);
  for (let share = 1; share > 0.05; share -= 0.05) {
    const plain: Light = { ...tint, raise: light.raise ** share }, isBent = burnsOut(lights, plain);
    if (isBent && (knee >= 1 || (1 - toStored(toLinear(knee) * plain.raise)) / (1 - knee) < KEPT_STEPS)) continue;
    const made: Light = isBent ? { ...plain, knee } : plain;
    return toStored(level(relit(paper, made))) - own < WORTH ? tint : made;
  }
  return tint;
}

/** Below ALIKE nobody sees a difference; two papers further apart than SEEN_PAPER look like two papers. In Lab. */
const ALIKE = 1, SEEN_PAPER = 3;
/** Past these, in stops, a change is a guess: of light, and between red and blue. */
const MOST_STOPS = 2, MOST_CAST = 1.15;
const isBeyond = ({ cast, raise }: Light): boolean => Math.abs(Math.log2(raise)) > MOST_STOPS || Math.log2(Math.max(...cast) / Math.min(...cast)) > MOST_CAST;

function between(paper: Rgb, goal: Rgb, withTint: boolean): Light {
  const raise = level(goal) / level(paper);
  return { raise, knee: null, cast: withTint ? each((c) => goal[c] / Math.max(1e-4, paper[c]) / raise) : SAME };
}

/** The darkest and the lightest tone count less: cut-off parts and glints sit there. */
const WEIGHTS = [0.8, 1, 1, 1, 1, 0.8];
const tonesApart = (one: readonly CieLab[], other: readonly CieLab[]): number => Math.sqrt(one.reduce((sum, lab, k) => sum + (apart(lab, other[k]!) * WEIGHTS[k]!) ** 2, 0) / one.length);
/** What another light and another paper at once must win over a plainer reading: it is the rarest. Less when light alone explains the thing wholly, or when the camera cut its paper off, which then shows less of the light than the thing does. */
const BOTH_COST = 3.5, PURE_COST = 1.85, CUT_OFF_COST = 1.2, CUT_OFF_PAPER = 252 / 255;
/** A change within reach that comes this near is sure, however well one out of reach would fit; past NO_FIT it is not the same thing. */
const GOOD_FIT = 3.5, NO_FIT = 9;

/** One product in all photos: its own tones say what its light was, and the paper only where it agrees. Undefined where it does not fit. */
function byTones(paper: Rgb, tones: readonly Rgb[], goal: Rgb, wanted: readonly CieLab[]): Light | null | undefined {
  const target = labOf(goal), off = (light: Light | null): number => tonesApart(tones.map((tone) => labOf(light ? relit(tone, light) : tone)), wanted), asIs = off(null);
  const all: { readonly light: Light | null; readonly off: number; readonly cost: number }[] = [{ light: null, off: asIs, cost: asIs }];
  if (apart(labOf(paper), target) > ALIKE) { const light = between(paper, goal, true), by = off(light); all.push({ light, off: by, cost: by }); }
  if (all.every((one) => one.off > ALIKE)) {
    const colors = wanted.map(({ a, b, l }) => labToRgb(l, a, b)), gains = each((c) => {
      let sum = 0, weight = 0;
      tones.forEach((tone, k) => { const own = tone[c], to = colors[k]![c]; if (own > 0.001 && to > 0.001 && own < 0.98 && to < 0.98) { const by = toStored(own); sum += Math.log(to / own) * by; weight += by; } });
      return weight ? Math.exp(sum / weight) : 1;
    });
    const raise = level(each((c) => paper[c] * gains[c])) / level(paper), light: Light = { raise, knee: null, cast: each((c) => gains[c] / raise) }, by = off(light), after = relit(paper, light);
    const isCutOff = toStored(Math.max(...paper)) >= CUT_OFF_PAPER && CHANNELS.every((c) => toStored(paper[c]) < CUT_OFF_PAPER || toStored(after[c]) < toStored(goal[c]) + 6 / 255);
    all.push({ light, off: by, cost: by + (isCutOff ? CUT_OFF_COST : by <= ALIKE ? PURE_COST : BOTH_COST) });
  }
  const sure = all.filter((one) => one.off <= GOOD_FIT && !(one.light && isBeyond(one.light))), best = (sure.length ? sure : all).reduce((a, b) => (b.cost < a.cost ? b : a));
  return best.off > NO_FIT ? undefined : best.light;
}
/** Back from Lab, D65: only for the tones all are brought to. */
function labToRgb(l: number, a: number, b: number): Rgb {
  const y = (l + 16) / 116, back = (t: number): number => (t ** 3 > 216 / 24389 ? t ** 3 : (116 * t - 16) * 27 / 24389), X = 0.95047 * back(y + a / 500), Y = back(y), Z = 1.08883 * back(y - b / 200);
  return each((c) => Math.min(1, Math.max(0, [3.2404542 * X - 1.5371385 * Y - 0.4985314 * Z, -0.969266 * X + 1.8760108 * Y + 0.041556 * Z, 0.0556434 * X - 0.2040259 * Y + 1.0572252 * Z][c]!)));
}

/** So far one photo can pull the others, in Lab; and what a look must win when its photo stands on another paper: one on the set's own was most likely never off. */
const MOST_PULL = 8, RELIT_COST = 4;
/** Each photo offers its product as it is, and as it is once its paper is brought to the set's; the nearer one counts. */
function agreedTones(photos: readonly LightReading[], goal: Rgb): readonly CieLab[] | null {
  const offers = photos.flatMap(({ paper, tones }) => (paper && tones ? [[tones.map(labOf), ...(apart(labOf(paper), labOf(goal)) > ALIKE ? [tones.map((tone) => labOf(relit(tone, between(paper, goal, true))))] : [])]] : []));
  let best: readonly CieLab[] | null = null, least = Infinity;
  if (offers.length >= LEAST_PHOTOS) for (const offer of offers) for (const own of offer) {
    const sum = offers.reduce((all, other) => all + Math.min(MOST_PULL, ...other.map((tones) => tonesApart(own, tones))), 0) + (offer.length > 1 ? RELIT_COST : 0);
    if (sum < least - 1e-6) { least = sum; best = own; }
  }
  return best;
}

const turned = (degrees: number): number => { const by = ((degrees % 360) + 360) % 360; return by > 180 ? by - 360 : by; };
/** Fewer than this are no set. */
const LEAST_PHOTOS = 3;
/** Three and a half robust standard deviations: 1.4826 makes a median distance one of a bell. */
const ODD = 3.5 * 1.4826;
/** Which of them lie apart from the rest by more than `least`, and by more than the rest differ among themselves. Angles go round: 179 and -179 are neighbors. */
export function oddAmong(values: readonly (number | null)[], least: number, isAngle = false): boolean[] {
  const known = values.filter((value) => value !== null);
  if (known.length < LEAST_PHOTOS) return values.map(() => false);
  const sum = (of: (radians: number) => number): number => known.reduce((all, value) => all + of(value * Math.PI / 180), 0), mean = isAngle ? Math.atan2(sum(Math.sin), sum(Math.cos)) * 180 / Math.PI : 0;
  const middle = isAngle ? mean + median(known.map((value) => turned(value - mean))) : median(known), off = (value: number): number => Math.abs(isAngle ? turned(value - middle) : value - middle), limit = Math.max(least, ODD * median(known.map(off)));
  return values.map((value) => value !== null && off(value) > limit);
}

/** So many things must show tinted light, and none a colored paper, before it is believed of one that shows nothing. */
const CHANGING_LIGHT = 2;
type Tint = 'none' | 'less' | 'light' | 'paper' | 'unsure';
function tintOf({ glint, paper }: LightReading, goal: Rgb): Tint {
  if (!paper) return 'none';
  const own = labOf(each((c) => paper[c] * level(goal) / level(paper))), to = labOf(goal);
  if (Math.hypot(own.a - to.a, own.b - to.b) <= SEEN_PAPER) return 'none';
  // Light is only ever made neutral: a thing on white paper is not tinted for a set on cream.
  if (Math.hypot(own.a, own.b) <= Math.hypot(to.a, to.b)) return 'less';
  const says = glint && tintIsLight(glint, paper, goal);
  return says === null ? 'unsure' : says ? 'light' : 'paper';
}

function groundSays(paper: Rgb, goal: Rgb): string {
  const own = labOf(paper), to = labOf(goal), l = own.l - to.l, a = own.a - to.a, b = own.b - to.b;
  return `its ground is ${Math.abs(l) >= Math.hypot(a, b) ? (l < 0 ? 'darker' : 'lighter') : Math.abs(b) >= Math.abs(a) ? (b > 0 ? 'warmer' : 'cooler') : a > 0 ? 'pinker' : 'greener'} than the others'`;
}

/** `isOneProduct`: all show the same thing from about the same side. */
export function evenLight(photos: readonly LightReading[], { isOneProduct = false }: { readonly isOneProduct?: boolean } = {}): readonly Evened[] {
  const NO_GROUND = 'it has no plain ground to read its light from', papers = photos.flatMap(({ paper }) => (paper ? [paper] : [])).sort((one, other) => level(other) - level(one)), labs = papers.map(labOf);
  // Always a paper that a photo really has: a middle of each channel can be a color none of them shows.
  const sums = labs.map((one) => labs.reduce((sum, other) => sum + Math.min(MOST_PULL, apart(one, other)), 0)), goal = papers.length >= LEAST_PHOTOS ? papers[sums.indexOf(Math.min(...sums))] : undefined;
  if (!goal) return photos.map(({ paper }) => ({ light: null, isOtherPaper: false, say: paper ? [] : [NO_GROUND] }));
  const target = labOf(goal), tints = photos.map((photo) => tintOf(photo, goal)), isChanging = !tints.includes('paper') && tints.filter((tint) => tint === 'light').length >= CHANGING_LIGHT, wanted = isOneProduct ? agreedTones(photos, goal) : null;
  // Where the same thing is cut off in other photos, it may be here.
  const mayCutOff = wanted !== null && photos.some(({ lights }) => Math.max(...lights) >= 250 / 255);
  const grounds = photos.map(({ paper }) => paper && deltaE2000Lab(target, labOf(paper)));
  const odd = {
    ground: oddAmong(grounds, 2), angle: oddAmong(photos.map(({ shadow }) => shadow && shadow.angle), 25, true), dark: oddAmong(photos.map(({ shadow }) => shadow && shadow.dark), 0.1),
    fill: oddAmong(photos.map(({ fill }) => fill), 0.08), foot: oddAmong(photos.map(({ foot }) => foot), 0.03),
  };
  return photos.map((photo, n): Evened => {
    const { lights, paper, tones } = photo, tint = tints[n]!, say: string[] = [];
    let light: Light | null = null;
    if (paper) {
      if (odd.ground[n] && grounds[n]! > 2) say.push(groundSays(paper, goal));
      const told = wanted && tones ? byTones(paper, tones, goal, wanted) : undefined;
      if (told !== undefined) light = told;
      else if (tint === 'none' || tint === 'light' || (tint === 'unsure' && isChanging)) {
        light = between(paper, goal, tint !== 'none');
        if (burnsOut(lights, light) && burnsOut(lights, { ...light, raise: light.raise ** DARK_PHOTO })) light = { ...light, raise: 1 };
      } else if (tint === 'unsure') say.push('its tint may be its light or its paper, so its colors were left');
      if (light && isBeyond(light)) { light = null; say.push('its light is too far off to be mended'); }
      if (light && !mayCutOff) {
        const full = level(relit(paper, light)), kept = holdLight(lights, paper, light);
        if (toStored(full) - toStored(level(kept ? relit(paper, kept) : paper)) > 0.03) say.push('it stays darker, or its pale parts would turn plain white');
        light = kept;
      }
      if (light && apart(labOf(relit(paper, light)), labOf(paper)) <= ALIKE) light = null;
    } else say.push(NO_GROUND);
    if (odd.angle[n]) say.push('its shadow falls another way'); else if (odd.dark[n]) say.push('its shadow is of another strength');
    if (odd.fill[n]) say.push('the thing is of another size in it'); else if (odd.foot[n]) say.push('the thing stands at another height');
    return { light, isOtherPaper: paper !== null && apart(labOf(light ? relit(paper, light) : paper), target) > SEEN_PAPER, say };
  });
}
