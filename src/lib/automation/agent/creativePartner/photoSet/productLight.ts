/**
 * The light, contrast and color strength that make one photo of a product look like another photo of the same product,
 * found from the product's own tones. The paper says what the light did only where the product agrees with it: a product
 * alike on another paper stands on another paper, and must not be tinted for it.
 */
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { MAX_MEASURED_BRIGHTNESS_PERMILLE, MAX_MEASURED_CONTRAST_PERMILLE, MAX_MEASURED_MILLI_EV, MAX_MEASURED_SATURATION_PERMILLE, MAX_MEASURED_TEMPERATURE_PERMILLE, MAX_MEASURED_TINT_PERMILLE } from '@/lib/automation/agent/creativePartner/measuredPhotoCorrection';

export type Rgb = readonly [number, number, number];
type Triple = [number, number, number];

const clamp = (value: number) => Math.max(0, Math.min(1, value));
const toLinear = (v: number) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
const toSrgb = (v: number) => v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055;

/** CIELAB from 0-255 sRGB, on the photo's own white (sRGB's). */
export function labOf([r, g, b]: Rgb): Triple {
  const f = (v: number) => v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116, R = toLinear(r / 255), G = toLinear(g / 255), B = toLinear(b / 255);
  const x = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.9505), y = f(0.2126 * R + 0.7152 * G + 0.0722 * B), z = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.089);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
const TONES = 6;
type Spots = readonly (Rgb | null)[];
/**
 * One product's spots in many photos, as six colors a photo from the darkest to the lightest. Which spots make a color is
 * decided once for all of them, so each is the same part of the product everywhere. Null with too few spots in common.
 */
export function tonesInCommon(photos: readonly Spots[]): readonly (readonly Rgb[])[] | null {
  const usual = photos[0]!.map((_, spot): Rgb | null => {
    const all = photos.flatMap(spots => spots[spot] ? [spots[spot]] : []);
    return all.length >= photos.length * 0.75 ? [0, 1, 2].map(c => all.map(rgb => rgb[c]!).sort((a, b) => a - b)[all.length >> 1]!) as unknown as Rgb : null;
  });
  const level = (rgb: Rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const ranks = usual.flatMap((rgb, spot) => rgb ? [{ spot, rgb }] : []).sort((a, b) => level(a.rgb) - level(b.rgb));
  if (ranks.length < TONES * 3) return null;
  return photos.map(spots => {
    // A spot this photo does not show is taken as usual, in this photo's light.
    const shown = ranks.filter(({ spot }) => spots[spot]), light = [0, 1, 2].map(c => shown.reduce((sum, { spot }) => sum + spots[spot]![c]!, 0) / Math.max(1, shown.reduce((sum, { rgb }) => sum + rgb[c]!, 0)));
    return Array.from({ length: TONES }, (_, k) => {
      const own = ranks.slice(Math.floor(k * ranks.length / TONES), Math.floor((k + 1) * ranks.length / TONES));
      return [0, 1, 2].map(c => own.reduce((sum, { spot, rgb }) => sum + (spots[spot]?.[c] ?? Math.min(255, rgb[c]! * light[c]!)), 0) / own.length) as unknown as Rgb;
    });
  });
}

/** Temperature, tint, exposure, brightness, contrast, saturation, each as a share of 1 (exposure in stops). */
type Knobs = readonly [number, number, number, number, number, number];
const NONE: Knobs = [0, 0, 0, 0, 0, 0];
const LIMITS: Knobs = [MAX_MEASURED_TEMPERATURE_PERMILLE / 1000, MAX_MEASURED_TINT_PERMILLE / 1000, MAX_MEASURED_MILLI_EV / 1000, MAX_MEASURED_BRIGHTNESS_PERMILLE / 1000, MAX_MEASURED_CONTRAST_PERMILLE / 1000, MAX_MEASURED_SATURATION_PERMILLE / 1000];

/** The editor's own adjustments in the order the draft lists them (`methodLocalOperations.ts` holds the same math per pixel). */
function relit(color: Rgb, [temperature, tint, stops, brightness, contrast, saturation]: Knobs): Triple {
  const gains = [1 + 0.3 * temperature + 0.06 * tint, 1 - 0.12 * tint, 1 - 0.3 * temperature + 0.06 * tint], slant = Math.tan((contrast + 1) * Math.PI / 4), lift = brightness * 0.5;
  const out = color.map((value, c) => {
    let s = clamp(toSrgb(clamp(toLinear(clamp(value / 255 * gains[c]!)) * 2 ** stops)));
    s = lift < 0 ? s * (1 + lift) : s + (1 - s) * lift;
    return clamp((s - 0.5) * slant + 0.5);
  }) as Triple;
  const level = 0.2126 * out[0] + 0.7152 * out[1] + 0.0722 * out[2], factor = Math.max(0, 1 + saturation);
  return out.map(value => clamp(level + (value - level) * factor) * 255) as Triple;
}
const knobsOf = (operations: readonly CreativeAssignmentOperationValueV1[]): Knobs => {
  const knobs = [...NONE] as [number, number, number, number, number, number];
  for (const op of operations) {
    if (op.kind === 'temperature') { knobs[0] = op.temperaturePermille / 1000; knobs[1] = op.tintPermille / 1000; }
    else if (op.kind === 'exposure') knobs[2] = op.exposureMilliEv / 1000;
    else if (op.kind === 'brightness-contrast') { knobs[3] = op.brightnessPermille / 1000; knobs[4] = op.contrastPermille / 1000; }
    else if (op.kind === 'vibrance') knobs[5] = op.saturationPermille / 1000;
  }
  return knobs;
};
function operationsOf(knobs: Knobs): CreativeAssignmentOperationValueV1[] {
  // The editor takes no negative zero, and rounding makes one.
  const [temperaturePermille, tintPermille, exposureMilliEv, brightnessPermille, contrastPermille, saturationPermille] = knobs.map(value => Math.round(value * 1000) || 0) as [number, number, number, number, number, number];
  return [
    ...(Math.max(Math.abs(temperaturePermille), Math.abs(tintPermille)) >= 6 ? [{ kind: 'temperature', temperaturePermille, tintPermille } as const] : []),
    ...(Math.abs(exposureMilliEv) >= 20 ? [{ kind: 'exposure', exposureMilliEv } as const] : []),
    ...(Math.max(Math.abs(brightnessPermille), Math.abs(contrastPermille)) >= 8 ? [{ kind: 'brightness-contrast', brightnessPermille, contrastPermille } as const] : []),
    ...(Math.abs(saturationPermille) >= 15 ? [{ kind: 'vibrance', vibrancePermille: 0, saturationPermille } as const] : []),
  ];
}

/** How far the tones are from the wanted ones, in CIELAB steps; the darkest and lightest count a little less, as clipping and glints sit there. */
const WEIGHTS = [0.8, 1, 1, 1, 1, 0.8];
function gaps(own: readonly Rgb[], wanted: readonly Triple[], paper: { own: Rgb; wanted: Triple } | null, knobs: Knobs): number[] {
  const out = own.flatMap((color, k) => { const lab = labOf(relit(color, knobs)), w = WEIGHTS[k] ?? 1; return lab.map((value, c) => (value - wanted[k]![c]!) * w); });
  if (paper) out.push(...labOf(relit(paper.own, knobs)).map((value, c) => (value - paper.wanted[c]!) * 2));
  return out;
}
const size = (values: readonly number[]) => Math.sqrt(values.reduce((sum, value) => sum + value * value, 0) / (values.length / 3));

/** Damped least squares over the knobs named in `free`; a knob costs a little, so none turns for nothing. */
function fit(measure: (knobs: Knobs) => number[], free: readonly number[], start: Knobs): Knobs {
  const COST = [2, 3, 1, 4, 3, 3], all = (knobs: Knobs) => [...measure(knobs), ...free.map(k => knobs[k]! * COST[k]!)];
  let knobs = start, now = all(knobs), error = now.reduce((sum, v) => sum + v * v, 0), damp = 0.01;
  for (let round = 0; round < 40 && damp < 1e6; round += 1) {
    const slopes = free.map(k => all(knobs.map((v, i) => i === k ? v + 0.002 : v) as unknown as Knobs).map((v, i) => (v - now[i]!) / 0.002));
    const n = free.length, rows = slopes.map((a, i) => [...slopes.map((b, j) => a.reduce((sum, v, m) => sum + v * b[m]!, 0) * (i === j ? 1 + damp : 1)), -a.reduce((sum, v, m) => sum + v * now[m]!, 0)]);
    for (let i = 0; i < n; i += 1) for (let j = 0; j < n; j += 1) if (j !== i) { const f = rows[j]![i]! / (rows[i]![i]! || 1e-9); for (let k = i; k <= n; k += 1) rows[j]![k]! -= f * rows[i]![k]!; }
    const next = knobs.map((v, k) => { const at = free.indexOf(k); return at < 0 ? v : Math.max(-LIMITS[k]!, Math.min(LIMITS[k]!, v + rows[at]![n]! / (rows[at]![at]! || 1e-9))); }) as unknown as Knobs;
    const values = all(next), after = values.reduce((sum, v) => sum + v * v, 0);
    if (after < error) { const gain = error - after; knobs = next; now = values; error = after; damp /= 4; if (gain < 0.002) break; } else damp *= 8;
  }
  return knobs;
}

const atLimit = (knobs: Knobs) => knobs.some((value, k) => Math.abs(value) >= LIMITS[k]! - 1e-6);

/** Below this a person sees no difference between two photos of one product. */
const ALIKE = 1;
/** What a further kind of change must win, so that a plainer reading is kept where both fit. Another light and another paper at once is the rarest. */
const LIGHT_PAPER_COST = 3.5, CONTRAST_COST = 0.9;
/** What pure light on another paper must beat before an already-matching backdrop is redrawn. */
const PURE_LIGHT_PAPER_COST = 1.85;
/** A paper this bright was cut off by the camera: it shows less of the light's color than the product does. */
const CUT_OFF = 252, CUT_OFF_COST = 1.2;
/** A fit no better than this is no fit: the photo is not simply the other one in another light. */
const NO_FIT = 9;
/** A change within reach that brings the product this near is a sure one, however well another out of reach would fit. */
const GOOD_FIT = 3.5;
/** A product with less color than this, a white shoe, says nothing about how strong the colors are: a tinted light would pass for it. */
const COLORLESS = 5;
/** Two papers further apart than this look like two papers side by side. */
const SEEN_PAPER = 3;

export interface ProductLight {
  readonly operations: readonly CreativeAssignmentOperationValueV1[];
  /** The paper is another one: it is to be brought to the set's color by itself. */
  readonly paper: boolean;
  /** The change that fits lies past what is changed here, so the photo is left as it is: no guess cut off at the limit. */
  readonly beyond: boolean;
}

/**
 * `byPaper`: the change that brings the paper alone to the set's. Null where nothing fits, and the paper is all there is
 * to go by.
 */
export function productLight(own: { tones: readonly Rgb[]; paper: Rgb }, wanted: { tones: readonly Rgb[]; paper: Rgb }, byPaper: readonly CreativeAssignmentOperationValueV1[], paperDiffers: boolean): ProductLight | null {
  const goal = wanted.tones.map(labOf), paper = { own: own.paper, wanted: labOf(wanted.paper) };
  const off = (knobs: Knobs) => size(gaps(own.tones, goal, null, knobs)), offWithPaper = (knobs: Knobs) => size(gaps(own.tones, goal, paper, knobs));
  const asIs = off(NONE), asPaper = byPaper.length ? off(knobsOf(byPaper)) : Infinity;
  if (!paperDiffers && asIs <= ALIKE) return { operations: [], paper: false, beyond: false };
  type Reading = ProductLight & { readonly cost: number; readonly off: number };
  const readings: Reading[] = [{ operations: [], paper: paperDiffers, beyond: false, cost: asIs, off: asIs }];
  if (byPaper.length) readings.push({ operations: byPaper, paper: false, beyond: false, cost: asPaper, off: asPaper });
  if (Math.min(asIs, asPaper) > ALIKE) {
    // A product without color of its own says nothing about how strong the colors are.
    const free = goal.reduce((sum, [, a, b]) => sum + Math.hypot(a, b), 0) / goal.length < COLORLESS ? [0, 1, 2, 3, 4] : [0, 1, 2, 3, 4, 5];
    // Paper is lit before the light is changed, and nothing is lit past white: what it would then lack counts as well.
    const lacks = (knobs: Knobs) => { const most = relit([255, 255, 255], knobs); return labOf(wanted.paper.map((value, c) => Math.min(value, most[c]!)) as Triple).map((value, c) => (value - paper.wanted[c]!) * 2); };
    // What the camera cut off is missing now: such a paper comes out too dark in this light, never too bright.
    const cutOff = (knobs: Knobs) => paperDiffers && relit(own.paper, knobs).every((value, c) => own.paper[c]! < CUT_OFF || value < wanted.paper[c]! + 6) && Math.max(...own.paper) >= CUT_OFF;
    const light = fit(knobs => [...gaps(own.tones, goal, null, knobs), ...lacks(knobs)], [0, 1, 2], NONE);
    const lightLacks = lacks(light), lightErr = Math.max(off(light), size([...gaps(own.tones, goal, null, light), ...lightLacks]));
    const pureLight = lightErr <= ALIKE && lightLacks.every(v => Math.abs(v) < 0.01);
    const lightReading: Reading = { operations: operationsOf(light), paper: true, beyond: atLimit(light), cost: lightErr + (cutOff(light) ? CUT_OFF_COST : pureLight ? PURE_LIGHT_PAPER_COST : LIGHT_PAPER_COST), off: off(light) };
    readings.push(lightReading);
    const paperPeak = Math.max(...own.paper.map(v => toLinear(v / 255)));
    for (const start of [NONE, knobsOf(byPaper)]) {
      const all = fit(knobs => gaps(own.tones, goal, paper, knobs), free, start), err = offWithPaper(all);
      // When pure light alone matches the product tones as well as a 6-knob fit (or a 6-knob fit on matching paper would clip it past white), contrast is only holding another paper still.
      if (pureLight && !lightReading.beyond && (lightErr <= Math.max(off(all), err) + 0.02 || !paperDiffers && all[2] > 0.08 && paperPeak * 2 ** all[2] > 1.02)) continue;
      readings.push({ operations: operationsOf(all), paper: false, beyond: atLimit(all), cost: err + CONTRAST_COST, off: err });
    }
  }
  const within = readings.filter(reading => !reading.beyond && reading.off <= GOOD_FIT);
  const best = (within.length ? within : readings).reduce((a, b) => b.cost < a.cost ? b : a);
  if (best.off > NO_FIT) return null;
  // Six tones of a product outvote its paper: where the light that suits them would leave a tint on the paper, the paper is lit to its own color.
  const after = labOf(relit(own.paper, knobsOf(best.operations)));
  return best.beyond || best.paper || Math.hypot(...after.map((value, c) => value - paper.wanted[c]!)) <= SEEN_PAPER ? best : { ...best, paper: true };
}

/**
 * A glint with less color than this is white to the eye, on a cream product too once the tint is out of the light; and so
 * much of its color must go for the one reading to beat the other. A pale warm cream glaze has no green or pink of its own,
 * so a green or pink cast matching the paper's shift speaks just as plainly.
 */
const WHITE = 4, CREAM = 5, CLEARER = 0.55, GREEN_NEUTRAL = 1.5, GREEN_CAST = 2.5, CREAM_WARM = 9, PALE_LIGHT = 70;
/**
 * Whether a tinted paper is a colored paper or a white one in tinted light, as its product tells: what shines on a product
 * is the light itself. Null where nothing on the product is white either way, as on a red mug.
 */
export function tintIsLight(glint: Rgb, paper: Rgb, untinted: Rgb): boolean | null {
  const level = (rgb: Rgb) => 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2];
  const gain = level(paper) / level(untinted);
  const gLab = labOf(glint), woLab = labOf(glint.map((value, c) => Math.min(255, value * untinted[c]! / Math.max(1, paper[c]!) * gain)) as Triple);
  const asItIs = Math.hypot(gLab[1], gLab[2]), without = Math.hypot(woLab[1], woLab[2]);
  if (without < CREAM && without < asItIs * CLEARER) return true;
  if (asItIs < WHITE && asItIs < without * CLEARER) return false;
  const paperA = labOf(paper)[1] - labOf(untinted)[1];
  const isCream = ([L, a, b]: Triple) => L >= PALE_LIGHT && Math.abs(a) <= GREEN_NEUTRAL && b >= -2 && b <= CREAM_WARM;
  if (Math.abs(paperA) >= GREEN_CAST && paperA * (gLab[1] - woLab[1]) > 0) {
    if (isCream(woLab) && Math.abs(gLab[1]) >= GREEN_CAST && Math.abs(woLab[1]) < Math.abs(gLab[1]) * CLEARER) return true;
    if (isCream(gLab) && Math.abs(woLab[1]) >= GREEN_CAST && Math.abs(gLab[1]) < Math.abs(woLab[1]) * CLEARER) return false;
  }
  return null;
}

/** The tones after `operations`, as the editor would show them. */
export function relitTones(tones: readonly Rgb[], operations: readonly CreativeAssignmentOperationValueV1[]): Rgb[] {
  const knobs = knobsOf(operations), curve = operations.find(op => op.kind === 'curves');
  return tones.map(tone => { const lit = relit(tone, knobs); return curve ? lit.map(value => bent(value / 255, curve) * 255) as Triple : lit; });
}
/** A curve that raises shadows and middle comes last, and black and white stay where they are. */
function bent(value: number, { toePermille, midPermille, shoulderPermille }: Extract<CreativeAssignmentOperationValueV1, { kind: 'curves' }>): number {
  const points = [[0, 0], [0.22, 0.22 + toePermille / 1000], [0.5, 0.5 + midPermille / 1000], [0.78, 0.78 + shoulderPermille / 1000], [1, 1]] as const;
  const next = Math.max(1, points.findIndex(([x]) => value <= x)), [x0, y0] = points[next - 1]!, [x1, y1] = points[next]!;
  return clamp(y0 + (value - x0) / (x1 - x0) * (y1 - y0));
}

/** What a look must win over that of a photo which stands on the set's own paper: that one was most likely never off. */
const RELIT_COST = 4;
/**
 * The look most of the photos agree on. Each offers its product as it is and as it is once its paper is brought to the
 * set's; whichever of the two is nearer counts, so neither a dark photo nor another paper pulls the answer its way.
 */
export function agreedTones(offers: readonly (readonly (readonly Rgb[])[])[]): readonly Rgb[] {
  const labs = offers.map(offer => offer.map(tones => tones.map(labOf)));
  const apart = (a: readonly Triple[], b: readonly Triple[]) => size(a.flatMap((lab, k) => lab.map((value, c) => (value - b[k]![c]!) * (WEIGHTS[k] ?? 1))));
  let best = offers[0]![0]!, least = Infinity;
  labs.forEach((offer, i) => offer.forEach((own, k) => {
    const sum = labs.reduce((all, other) => all + Math.min(8, ...other.map(tones => apart(own, tones))), 0) + (k || offer.length > 1 ? RELIT_COST : 0);
    if (sum < least - 1e-6) { least = sum; best = offers[i]![k]!; }
  }));
  return best;
}

/** The color a paper must have before `operations`, so that it has the color `wanted` after them. */
export function beforeOperations(wanted: Rgb, operations: readonly CreativeAssignmentOperationValueV1[]): Rgb {
  if (!operations.length) return wanted;
  let color = [...wanted] as Triple;
  for (let round = 0; round < 24; round += 1) { const now = relitTones([color], operations)[0]!; color = color.map((value, c) => Math.max(8, Math.min(255, value + (wanted[c]! - now[c]!) * 0.8))) as Triple; }
  return color;
}

/** One product in two photos, as far as its colors can say: the light may differ, or how strong the colors are, but not which. */
export function isSameColor(a: { tones: readonly Rgb[]; paper: Rgb }, b: { tones: readonly Rgb[]; paper: Rgb }): boolean {
  const mean = (tones: readonly Rgb[]) => { const labs = tones.map(labOf); return [0, 1, 2].map(c => labs.reduce((sum, lab) => sum + lab[c]!, 0) / labs.length) as Triple; };
  const close = (p: Triple, q: Triple) => {
    const strong = Math.hypot(q[1], q[2]), k = strong < 1 ? 1 : Math.max(0.5, Math.min(2, (p[1] * q[1] + p[2] * q[2]) / (strong * strong)));
    return Math.hypot(p[1] - q[1] * k, p[2] - q[2] * k) < 9 && Math.abs(p[0] - q[0]) < 14;
  };
  const wanted = mean(b.tones), gains = a.paper.map((channel, c) => toLinear(b.paper[c]! / 255) / Math.max(0.002, toLinear(channel / 255)));
  return close(mean(a.tones), wanted) || close(mean(a.tones.map(tone => tone.map((value, c) => clamp(toSrgb(toLinear(value / 255) * gains[c]!)) * 255) as Triple)), wanted);
}
