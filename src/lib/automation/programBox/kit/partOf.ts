/** A part of a photo by its color: the stripes, the letters, the orange of a scarf; with a soft edge, as a thing that was cut out. */
import { besideOf } from './beside';
import { samplesOf, tonesIn } from './colorsIn';
import { checkedPicture, colorText, cut, readColor, type Box, type Picture } from './pictures';
import type { Named } from './setting';
import { apart, MIXED, toSame, type Tone } from './tones';

/** What partOf gave: only a color on a thing, so it throws no light on what is around it. */
export interface Part extends Named { readonly isPart: true; readonly foot: number }
export const isPart = (picture: Picture): boolean => (picture as Partial<Part>).isPart === true;

/** A pixel belongs to the nearer color; between FROM and FROM + OVER it is shared. Further off than FAR it is neither. */
const FROM = 0.42, OVER = 0.2, FAR = [26, 44] as const;
/** An edge is as wide as this part of the longer side, 2 pixels at least. */
const EDGE = 700;
/** The color a writer reads off a small picture may lie so far from the real one. */
const SAID = 60, NEAR = 40, LEAST = 20;
/** From this share of its rim on, a color goes on beyond the box. */
const RUNS_ON = 0.2;
/** A color with a hue: its pixels keep that hue in shade and gleam. So much of its strength they have at least; so far off the hue they lie at most, and so much more the stronger or the brighter they are. */
const HUED = 26, STRENGTH = [0.12, 0.35] as const, OFF = 10, OFF_MORE = 0.3, BURNT = 250;
/** Another shade of the asked color, and not a paler neighbor: at least so strong, and with so little white in it. */
const /** A color so far round from it, as blue is from purple, is another one, however near; but less of it than this share of the place is an edge or a thread, and no color of its own. */ OTHER_HUE = 0.25, A_COLOR = 0.02, SHADE_OF = 0.5, WHITE_IN = 76, /** With so much white in one of its shades it gleams. */ PALED = 40, GLEAMS = 0.3;
const CALL = "partOf(photo, place, '#e2702a')";

const between = (value: number, low: number, high: number): number => Math.min(1, Math.max(0, (value - low) / (high - low)));
const lightOf = (r: number, g: number, b: number): number => r * 0.3 + g * 0.59 + b * 0.11;

/** How well a pixel fits a color in shade and gleam: how sure it is that color, and how far it lies from it. */
type Fit = (r: number, g: number, b: number) => { readonly sure: number; readonly off: number; /** The same without the white in it, which is no sign against it on a thing that gleams. */ readonly side: number; /** Its strength against the color itself, and the white in it. */ readonly strength: number; readonly white: number };
function fitOf(own: Tone): Fit {
  const u = own[0] - own[1], v = own[2] - own[1], long = u * u + v * v, strong = Math.sqrt(long), light = lightOf(...own);
  if (Math.max(...own) - Math.min(...own) < HUED) return (r, g, b) => { const off = toSame([r, g, b], own); return { off, side: off, sure: 1 - between(off, ...FAR), strength: 1, white: 0 }; };
  return (r, g, b) => {
    const x = r - g, y = b - g, strength = (x * u + y * v) / long, side = Math.hypot(x - strength * u, y - strength * v), white = Math.max(0, lightOf(r, g, b) - strength * light);
    const most = (OFF + OFF_MORE * Math.max(0, strength) * strong) * (Math.max(r, g, b) >= BURNT ? 2 : 1);
    return { strength, white, side, off: Math.hypot(side, white * 0.3), sure: (1 - between(side / most, 1, 2)) * between(strength, ...STRENGTH) };
  };
}

/** Gleam pales a color little by little, so all steps between are there; a pattern in two colors has next to none of them. */
function runsInto(some: readonly Tone[], own: Tone, tone: Tone): boolean {
  const way = tone.map((value, c) => value - own[c]!), long = way.reduce((sum, value) => sum + value * value, 0) || 1, steps = [0, 0, 0];
  for (const one of some) { const at = one.reduce((sum, value, c) => sum + (value - own[c]!) * way[c]!, 0) / long, step = Math.round(at * 2); if (step in steps && Math.abs(at * 2 - step) < 0.35) steps[step]! += 1; }
  return steps[1]! > Math.min(steps[0]!, steps[2]!) * GLEAMS;
}

export function partOf(photo: Picture, place: Box | Picture | null, color: string): Part {
  const of = checkedPicture(photo), isThing = place !== null && 'data' in place, from = isThing ? checkedPicture(place) : place ? cut(of, place) : of, said = readColor(color) as Tone, { data, height, width } = from;
  const some = samplesOf(from), found = tonesIn(some), tones = found.map(({ tone }) => tone);
  if (!tones.length) throw new Error(`${CALL}: nothing is painted there.`);
  const notThere = (): Error => new Error(`${CALL}: nothing there has the color '${color}'. The colors there are ${tones.map((tone) => `'${colorText(tone)}'`).join(', ')}: take one of these, or another place.`);
  // The color was read off a small picture: the pixels near it say what it really is.
  const near = some.filter((one) => apart(one, said) < NEAR), nearest = tones.reduce((best, tone) => (apart(tone, said) < apart(best, said) ? tone : best));
  if (near.length < LEAST && apart(nearest, said) > SAID && toSame(nearest, said) > SAID / 2) throw notThere();
  const own = near.length < LEAST ? nearest : ([0, 1, 2].map((c) => near.map((one) => one[c]!).sort((a, b) => a - b)[near.length >> 1]!) as unknown as Tone), fit = fitOf(own);
  const fits = (one: Tone): boolean => fit(...one).sure >= 0.5;
  const strong = Math.max(...own) - Math.min(...own) < HUED ? Infinity : Math.hypot(own[0] - own[1], own[2] - own[1]);
  let gleams = false;
  const others = found.filter(({ share, tone }) => {
    const { off, side, strength, white } = fit(...tone);
    if (!fits(tone) || (share >= A_COLOR && side > strength * strong * OTHER_HUE)) return true;
    if (strength >= SHADE_OF && white <= WHITE_IN && off <= FAR[1] * 1.5) { gleams ||= white > PALED; return false; }
    const isGleam = runsInto(some.filter(fits), own, tone);
    gleams ||= isGleam;
    return !isGleam;
  }).map(({ tone }) => tone);
  // First what is plainly of that color; then the pixels beside it, which at an edge hold some of both.
  const shares = new Float32Array(width * height), isSure = new Uint8Array(width * height), pixels = new Uint8ClampedArray(data.length);
  for (let p = 0; p < shares.length; p += 1) {
    if (data[p * 4 + 3]! === 0) continue;
    const r = data[p * 4]!, g = data[p * 4 + 1]!, b = data[p * 4 + 2]!, { side, sure, ...told } = fit(r, g, b), off = gleams ? side : told.off;
    if (sure === 0) continue;
    let toOther = Infinity;
    for (const other of others) toOther = Math.min(toOther, toSame([r, g, b], other));
    shares[p] = others.length ? sure * between(toOther / Math.max(1e-6, off + toOther), FROM, FROM + OVER) : sure;
    if (shares[p]! > 0.9) isSure[p] = 1;
  }
  const beside = others.length ? besideOf(isSure, width, height, EDGE) : null;
  let rim = 0, onRim = 0, painted = 0;
  for (let y = 0, p = 0; y < height; y += 1) for (let x = 0; x < width; x += 1, p += 1) {
    const at = p * 4, alpha = data[at + 3]!, isRim = x === 0 || y === 0 || x === width - 1 || y === height - 1;
    if (isRim) rim += 1;
    if (alpha === 0) continue;
    const one = [data[at]!, data[at + 1]!, data[at + 2]!];
    let share = shares[p]!;
    if (share < 0.98 && beside && beside[p]! > 0) {
      let best = Infinity, held = 0;
      for (const other of others) {
        let along = 0, long = 0, off = 0;
        for (let c = 0; c < 3; c += 1) { const way = other[c]! - own[c]!; along += (one[c]! - own[c]!) * way; long += way * way; }
        const at01 = Math.min(1, Math.max(0, along / long));
        for (let c = 0; c < 3; c += 1) off += (one[c]! - own[c]! - (other[c]! - own[c]!) * at01) ** 2;
        if (off < best) { best = off; held = 1 - at01; }
      }
      // Its part of this color goes along as that color, not as the mixture.
      const much = (1 - between(Math.sqrt(best), ...MIXED)) * beside[p]!;
      if (held > share && much > 0) { const now = share + (held - share) * much; for (let c = 0; c < 3; c += 1) one[c]! += (own[c]! - one[c]!) * much * (1 - share); share = now; }
    }
    if (isRim && share > 0.5) onRim += 1;
    if (share < 0.02) continue;
    painted += share;
    pixels[at] = one[0]!; pixels[at + 1] = one[1]!; pixels[at + 2] = one[2]!; pixels[at + 3] = alpha * share;
  }
  if (painted < 4) throw notThere();
  if (place !== null && !isThing && onRim > rim * RUNS_ON) throw new Error(`${CALL}: this color goes on beyond the box, so the part would end in a straight line. Take a larger box, or null for all of the photo, or, where there is cutOut, the thing it gives as the place.`);
  const part = cut({ width, height, left: from.left, top: from.top, data: pixels });
  return { ...part, name: `the part in ${color}`, foot: part.top + part.height, isPart: true };
}
