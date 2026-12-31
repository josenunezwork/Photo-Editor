/** A part of a photo by its color: the stripes, the letters, the orange of a scarf; with a soft edge, as a thing that was cut out. */
import { besideOf } from './beside';
import { samplesOf, tonesIn } from './colorsIn';
import { foldsOf } from './foldsOf';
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
const /** A gray that lies in the folds of a part with more than this share of it is their shade, and no color of its own. */ IN_FOLDS = 0.5, /** So many pixels at the rim of a fold go in its light. */ RIMS = 3;
const SAID = 60, NEAR = 40, LEAST = 20, LARGER = 4, AS_NEAR = 1.75, NEAR_HUE = 0.4;
/** A box is read off a small picture and seldom fits. The part is followed out of it, so far as this part of its longer side; and what is larger outside than in the box is no part but a ground. */
const FOLLOWS = 1, SOFT = 2, /** From pixel to pixel its light changes no more than this; to a paler color of its own it does. */ STEP = 8;
/** A color with a hue: its pixels keep that hue in shade and gleam. So much of its strength they have at least; so far off the hue they lie at most, and so much more the stronger or the brighter they are. */
const HUED = 26, STRENGTH = [0.12, 0.35] as const, OFF = 10, OFF_MORE = 0.3, BURNT = 250;
/** Another shade of the asked color, and not a paler neighbor: at least so strong. */
const /** A color so far round from it, as blue is from purple, is another one, however near; but less of it than this share of the place is an edge or a thread, and no color of its own. */ OTHER_HUE = 0.25, SHADE_HUE = 0.32, FADES = 1.25, A_COLOR = 0.02, SHADE_OF = 0.5, /** With so much white in it a shade is a gleam, or a color of its own as pink is beside red. */ PALED = 40, GLEAMS = 0.3;
const CALL = "partOf(photo, place, '#e2702a')";

const between = (value: number, low: number, high: number): number => Math.min(1, Math.max(0, (value - low) / (high - low)));
const lightOf = (r: number, g: number, b: number): number => r * 0.3 + g * 0.59 + b * 0.11;

/** A photo has far fewer colors than pixels: what was reckoned of one is remembered, up to so many. */
const KNOWN = 2 ** 20, KNOWN_BY = 12;
function perColor(reckon: (r: number, g: number, b: number) => number): (r: number, g: number, b: number) => number {
  const colors = new Int32Array(KNOWN), values = new Float32Array(KNOWN);
  return (r, g, b) => {
    const color = ((r << 16) | (g << 8) | b) + 1, slot = Math.imul(color, 0x9e3779b1) >>> KNOWN_BY;
    if (colors[slot] !== color) { colors[slot] = color; values[slot] = reckon(r, g, b); }
    return values[slot]!;
  };
}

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

/** How many pixels lie at a color, halfway to another one, and at that. */
function stepsTo(some: readonly Tone[], own: Tone, tone: Tone): readonly [number, number, number] {
  const way = tone.map((value, c) => value - own[c]!), long = way.reduce((sum, value) => sum + value * value, 0) || 1, steps: [number, number, number] = [0, 0, 0];
  for (const one of some) { const at = one.reduce((sum, value, c) => sum + (value - own[c]!) * way[c]!, 0) / long, step = Math.round(at * 2); if (step in steps && Math.abs(at * 2 - step) < 0.35) steps[step]! += 1; }
  return steps;
}
/** Gleam pales a color little by little, so all steps between are there; a pattern in two colors has next to none of them. */
const runsInto = ([here, between, there]: readonly number[]): boolean => between! > Math.min(here!, there!) * GLEAMS;
/** The shade of a fur or a fold only fades out that way; a color of its own is there more often than what lies between. */
const fadesOut = ([, between, there]: readonly number[]): boolean => between! > there! * FADES;

/** A few dark threads of an orange fur can lie nearer to the color that was read off it than the fur itself does: a far larger share of the same hue is what is meant. */
function meantOf(found: readonly { readonly tone: Tone; readonly share: number }[], nearest: Tone, said: Tone): Tone {
  const fit = fitOf(nearest), strong = Math.hypot(nearest[0] - nearest[1], nearest[2] - nearest[1]), least = LARGER * (found.find(({ tone }) => tone === nearest)?.share ?? 1);
  return found.find(({ share, tone }) => { const { side, strength, sure, white } = fit(...tone); return share > least && apart(tone, said) < Math.min(NEAR, apart(nearest, said) * AS_NEAR) && sure >= 0.5 && white <= PALED && side <= strength * strong * NEAR_HUE; })?.tone ?? nearest;
}

/** What of the part lies in the box, and what goes on from there, from pixel to pixel. Null when it goes on and on. */
function followed(shares: Float32Array, isOwn: (one: Tone) => boolean, { data, height, left, top, width }: Picture, box: Box, photo: Picture, folds: Uint8Array | null): Uint8Array | null {
  const is = new Uint8Array(shares.length), isReached = new Uint8Array(shares.length), isOwnColor = perColor((r, g, b) => Number(isOwn([r, g, b]))), isOwnAt = (p: number): boolean => isOwnColor(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!) === 1, reached = new Int32Array(shares.length), all: number[] = [];
  // The same as `apart`, without a new array for each pixel.
  const isNear = (p: number, q: number): boolean => { const r = data[q * 4]! - data[p * 4]!, g = data[q * 4 + 1]! - data[p * 4 + 1]!, b = data[q * 4 + 2]! - data[p * 4 + 2]!; return Math.hypot((r * 0.3 + g * 0.59 + b * 0.11) * 0.7, (r - g) * 0.8, (b - g) * 0.8) < STEP; };
  let end = 0, inside = 0, isCut = false;
  for (let y = Math.max(0, box.top - top); y < Math.min(height, box.bottom - top); y += 1) for (let x = Math.max(0, box.left - left); x < Math.min(width, box.right - left); x += 1) {
    const p = y * width + x;
    is[p] = 1;
    if (shares[p]! > 0.5) { inside += 1; if (folds?.[p] || isOwnAt(p)) { isReached[p] = 1; reached[end] = p; end += 1; } }
  }
  const goTo = (u: number, v: number, p: number): void => {
    if (u < 0 || v < 0 || u >= width || v >= height) { isCut ||= u + left >= photo.left && v + top >= photo.top && u + left < photo.left + photo.width && v + top < photo.top + photo.height; return; }
    const q = v * width + u;
    if (isReached[q] || shares[q]! <= 0.5 || (!isNear(p, q) && !folds?.[q] && !isOwnAt(q))) return;
    isReached[q] = 1; reached[end] = q; end += 1;
    if (!is[q]) { is[q] = 1; all.push(q); }
  };
  for (let n = 0; n < end; n += 1) {
    const p = reached[n]!, x = p % width, y = (p - x) / width;
    goTo(x - 1, y, p); goTo(x + 1, y, p); goTo(x, y - 1, p); goTo(x, y + 1, p);
    if (isCut || all.length > inside) return null;
  }
  // The soft edge of what was followed.
  let rim = all;
  for (let step = 0; step < SOFT; step += 1) { const next: number[] = []; for (const p of rim) { const x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < is.length && !is[q]) { is[q] = 1; next.push(q); } } rim = next; }
  return is;
}

/** Right beside a fold a pixel is a mixture in the light of that fold: its light, as a share of that of the part. */
function lightBeside(data: Uint8ClampedArray, folds: Uint8Array, width: number, height: number, own: Tone): Float32Array {
  const lit = new Float32Array(folds.length), light = Math.max(1, lightOf(...own));
  let edge: number[] = [];
  folds.forEach((is, p) => { if (!is) return; const x = p % width; if ((x > 0 && !folds[p - 1]) || (x < width - 1 && !folds[p + 1]) || (p >= width && !folds[p - width]) || (p + width < folds.length && !folds[p + width])) edge.push(p); });
  // The rim of the fold itself may hold some of the other color: a step farther in it does not.
  const inner = (p: number): number => { const x = p % width, y = (p - x) / width; let best = 0; for (let v = Math.max(0, y - 2); v <= Math.min(height - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(width - 1, x + 2); u += 1) { const q = v * width + u; if (folds[q]) best = Math.max(best, lightOf(data[q * 4]!, data[q * 4 + 1]!, data[q * 4 + 2]!)); } return best; };
  const from = new Map(edge.map((p) => [p, Math.min(1.2, Math.max(0.2, inner(p) / light))] as const));
  for (let step = 0; step < RIMS; step += 1) { const next: number[] = []; for (const p of edge) { const x = p % width, by = from.get(p)!; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < folds.length && !folds[q] && !lit[q]) { lit[q] = by; from.set(q, by); next.push(q); } } edge = next; }
  return lit;
}

export function partOf(photo: Picture, place: Box | Picture | null, color: string): Part {
  const of = checkedPicture(photo), isThing = place !== null && 'data' in place, box = place && !isThing ? cut(of, place) : null, reach = box ? Math.ceil(Math.max(box.width, box.height) * FOLLOWS) : 0,
    from = isThing ? checkedPicture(place) : box ? cut(of, { left: box.left - reach, top: box.top - reach, right: box.left + box.width + reach, bottom: box.top + box.height + reach }) : of, said = readColor(color) as Tone, { data, height, width } = from;
  const some = samplesOf(box ?? from), found = tonesIn(some), tones = found.map(({ tone }) => tone);
  if (!tones.length) throw new Error(`${CALL}: nothing is painted there.`);
  const notThere = (): Error => new Error(`${CALL}: nothing there has the color '${color}'. The colors there are ${tones.map((tone) => `'${colorText(tone)}'`).join(', ')}: take one of these, or another place.`);
  // The color was read off a small picture: the pixels near it say what it really is.
  const nearestTo = (one: Tone): Tone => tones.reduce((best, tone) => (apart(tone, one) < apart(best, one) ? tone : best)), nearest = meantOf(found, nearestTo(said), said);
  // Black writing on brass is as dark as the brass in its shade, but it is gray.
  const isGray = (one: Tone): boolean => Math.max(...one) - Math.min(...one) < HUED, isOwnGray = isGray(said) && !isGray(nearest), near = some.filter((one) => apart(one, said) < NEAR && nearestTo(one) === nearest && (!isOwnGray || isGray(one)));
  if (near.length < LEAST && (isOwnGray ? apart(nearest, said) > NEAR / 2 : apart(nearest, said) > SAID && toSame(nearest, said) > SAID / 2)) throw notThere();
  const own = near.length < LEAST ? nearest : ([0, 1, 2].map((c) => near.map((one) => one[c]!).sort((a, b) => a - b)[near.length >> 1]!) as unknown as Tone), fit = fitOf(own);
  const fits = (one: Tone): boolean => fit(...one).sure >= 0.5;
  const strong = Math.max(...own) - Math.min(...own) < HUED ? Infinity : Math.hypot(own[0] - own[1], own[2] - own[1]);
  let gleams = false;
  const known = found.filter(({ share, tone }) => {
    const { off, side, strength, white } = fit(...tone);
    if (!fits(tone)) return true;
    const steps = stepsTo(some.filter(fits), own, tone);
    if (share >= A_COLOR && side > strength * strong * (fadesOut(steps) ? SHADE_HUE : OTHER_HUE)) return true;
    if (strength >= SHADE_OF && white <= PALED && off <= FAR[1] * 1.5) return false;
    const isGleam = runsInto(steps);
    gleams ||= isGleam;
    return !isGleam;
  }).map(({ tone }) => tone);
  // First what is plainly of that color; then the pixels beside it, which at an edge hold some of both.
  const plainly = (others: readonly Tone[]): { readonly shares: Float32Array; readonly isSure: Uint8Array } => {
    const shares = new Float32Array(width * height), isSure = new Uint8Array(width * height), shareOf = perColor((r, g, b) => {
      const { side, sure, ...told } = fit(r, g, b), off = gleams ? side : told.off;
      if (sure === 0) return 0;
      let toOther = Infinity;
      for (const other of others) toOther = Math.min(toOther, toSame([r, g, b], other));
      return others.length ? sure * between(toOther / Math.max(1e-6, off + toOther), FROM, FROM + OVER) : sure;
    });
    for (let p = 0; p < shares.length; p += 1) {
      if (data[p * 4 + 3]! === 0) continue;
      shares[p] = shareOf(data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!);
      if (shares[p]! > 0.9) isSure[p] = 1;
    }
    return { shares, isSure };
  };
  const isInOf = (of1: Float32Array, folds: Uint8Array | null): Uint8Array | null => box && followed(of1, (one) => nearestTo(one) === nearest && (!isOwnGray || isGray(one)), from, { left: box.left, top: box.top, right: box.left + box.width, bottom: box.top + box.height }, of, folds);
  let others = known, { shares, isSure } = plainly(others), isIn = isInOf(shares, null);
  const folds = isGray(own) && (!box || isIn) ? foldsOf(from, isSure, own) : null;
  if (folds) {
    // The shade in a fold was found as a gray of its own: where the way to it is one of small steps, it is none.
    const isShade = (tone: Tone): boolean => { let all = 0, inside = 0; for (let p = 0; p < folds.length; p += 7) if (data[p * 4 + 3]! > 250 && toSame([data[p * 4]!, data[p * 4 + 1]!, data[p * 4 + 2]!], tone) < LEAST) { all += 1; inside += folds[p]!; } return inside > all * IN_FOLDS; };
    const left = known.filter((tone) => !isGray(tone) || !isShade(tone)), now = plainly(left);
    folds.forEach((is, p) => { if (is) { now.shares[p] = 1; now.isSure[p] = 1; } });
    const isNowIn = isInOf(now.shares, folds);
    if (!box || isNowIn) { others = left; ({ shares, isSure } = now); isIn = isNowIn; }
  }
  const pixels = new Uint8ClampedArray(data.length), litAs = folds ? lightBeside(data, folds, width, height, own) : null;
  if (box && !isIn) throw new Error(`${CALL}: this color goes on far beyond the box, so the part would end in a straight line. Take a box with all of the part in it, or null for all of the photo, or, where there is cutOut, the thing it gives as the place.`);
  const beside = others.length ? besideOf(isSure, width, height, EDGE) : null;
  let painted = 0;
  for (let p = 0; p < shares.length; p += 1) {
    const at = p * 4, alpha = data[at + 3]!;
    if (alpha === 0 || isIn?.[p] === 0) continue;
    let share = shares[p]!;
    if (share < 0.02 && !(beside && beside[p]! > 0)) continue;
    const lit = litAs?.[p] || 1, one = [data[at]! / lit, data[at + 1]! / lit, data[at + 2]! / lit];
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
    if (share < 0.02) continue;
    painted += share;
    pixels[at] = one[0]! * lit; pixels[at + 1] = one[1]! * lit; pixels[at + 2] = one[2]! * lit; pixels[at + 3] = alpha * share;
  }
  if (painted < 4) throw notThere();
  const part = cut({ width, height, left: from.left, top: from.top, data: pixels });
  return { ...part, name: `the part in ${color}`, foot: part.top + part.height, isPart: true };
}
