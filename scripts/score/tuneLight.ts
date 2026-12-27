/**
 * Light and color for `tune.ts`: a good photo gets a fault of light by arithmetic, the app's own reading of its small copy says
 * which steps mend it, the steps are worked out here as the shaders do, and `lightMeasure.ts` compares with the photo as it was.
 * Left out, because they need a mask or the neighbors of a pixel: a side in shade, a thing against the light, Shadows and Clarity.
 */
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { bakeCurve, curveParam } from '@/engine/ops/curveMath';
import type { CreativeAssignmentOperationValueV1 as Operation } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { creativeAssignmentFieldRangesV1 } from '@/lib/automation/agent/creativePartner/assignmentValidation';
import { besideOtherFaults, inMendingOrder } from '@/lib/automation/agent/creativePartner/faultsTogether';
import { measuredEnhancement } from '@/lib/automation/agent/creativePartner/measuredEnhancement';
import { colourCastOperations, readColourCastRequest, readMeasuredWish } from '@/lib/automation/agent/creativePartner/namedProblems';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from '@/lib/automation/agent/creativePartner/operationOrder';
import { analysePhotoStatistics, type PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import { withExposureEvidence } from '@/lib/automation/agent/creativePartner/photoStatisticsExposure';
import { mapCreativeAssignmentTreatmentV1 } from '@/lib/automation/agent/creativePartner/treatmentMapping';
import { enhancePhoto } from '@/lib/automation/agent/creativePartner/unnamedFaults';
import type { Case, Damage } from './lightCases';
import { complaint, distance, patches, strain, type Patches, type Picture } from './lightMeasure';
import { type Area, type Knob, type Part, ROOT } from './tuneKnobs';
import { chance } from './tuneSearch';

declare const KEPT: Map<string, unknown>;
const FILM = process.env.GIMPSHOP_FILM_PHOTOS ?? join(homedir(), '.gimpshop-tools/film-photos');
const FOLDERS = [FILM, join(FILM, 'skin'), join(ROOT, 'src/ui/hub/samples'), join(ROOT, 'src/lib/image'), join(ROOT, 'src/ui/canvas/segmentation-lazy/__fixtures__/generated-products')];
/** Other photos in each part. The last are the counted half of `light.ts`; the others are its work half and pictures the app brings along, both kinds in both parts. */
const PHOTOS: Readonly<Record<Part, readonly string[]>> = {
  search: ['alpine-lake', 'bath-bottle', 'cat-bowl', 'cat-cushion', 'coral-shoe', 'green-sofa', 'cat-sneaker', 'desk-lamp', 'desk-lamp2', 'desk-lamp3', 'portrait-curls', 'mug-spoon', 'clay-mug', 'ribbed-vase', 'dark-headphones',
    'sample-photo-dog', 'sample-product-backpack', 'sample-product-lamp', 'sample-product-shoe', 'sample-product-vase', 'w03-sneaker', 'w05-bottle', 'w08-person-tote', 'w10-two-bottles'],
  choose: ['brunch', 'linen-lamp', 'cat-vase', 'green-mug', 'portrait-day', 'sample-lake', 'sample-product-bowl', 'sample-product-mug', 'w06-backpack', 'w07-lamp', 'w09-person-headphones'],
  closed: ['beach-dog', 'box-sneakers', 'candle-fur', 'cat-basket', 'cat-candle', 'cat-lamp', 'cat-mug', 'city-rain', 'floor-backpack', 'knit-sneaker', 'navy-backpack', 'steel-bottle', 'candle-amber', 'sneaker', 'watch-desk', 'cream-headphones', 'blue-candle'],
};
const EDGE = 256;
const linear = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), encoded = (v: number) => (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055);
const LINEAR = Float32Array.from({ length: 256 }, (_, i) => linear(i / 255));

interface Light { readonly width: number; readonly height: number; readonly data: Float32Array }
/** The photo in linear light, small enough to keep all of them. */
function photo(name: string): Light {
  const had = KEPT.get(name) as Light | undefined;
  if (had) return had;
  const file = FOLDERS.map(folder => join(folder, `${name}.jpg`)).find(existsSync);
  if (!file) throw new Error(`The photo ${name} is missing.`);
  const { width, height, data } = jpeg.decode(readFileSync(file), { useTArray: true, maxMemoryUsageInMB: 2048 });
  const kept = smaller({ width, height, data: Float32Array.from({ length: width * height * 3 }, (_, i) => LINEAR[data[Math.floor(i / 3) * 4 + i % 3]!]!) }, 0, 0, width, height, 768);
  KEPT.set(name, kept);
  return kept;
}
/** Means over a part of a photo, so large that its long side has `edge` pixels. */
function smaller(from: Light, left: number, top: number, w: number, h: number, edge: number): Light {
  const by = Math.max(1, Math.max(w, h) / edge), width = Math.floor(w / by), height = Math.floor(h / by), data = new Float32Array(width * height * 3);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const x0 = left + Math.floor(x * by), x1 = Math.max(x0 + 1, left + Math.floor((x + 1) * by)), y0 = top + Math.floor(y * by), y1 = Math.max(y0 + 1, top + Math.floor((y + 1) * by));
    for (let c = 0; c < 3; c += 1) {
      let sum = 0;
      for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) sum += from.data[(v * from.width + u) * 3 + c]!;
      data[(y * width + x) * 3 + c] = sum / ((x1 - x0) * (y1 - y0));
    }
  }
  return { width, height, data };
}
function pictureOf({ width, height, data }: Light, { gain = [1, 1, 1], veil = [0, 0, 0], power = [1, 1, 1] }: Damage): Picture {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) {
    for (let c = 0; c < 3; c += 1) out[i * 4 + c] = Math.round(encoded(Math.min(1, data[i * 3 + c]! ** power[c]! * gain[c]! + veil[c]!)) * 255);
    out[i * 4 + 3] = 255;
  }
  return { width, height, data: out };
}

type Fault = readonly [kind: string, words: string, damage: (next: () => number) => Damage];
const between = (next: () => number, from: number, to: number) => from + (to - from) * next();
const even = (light: number): Damage => ({ gain: [light, light, light] });
const lit = (red: number, blue: number, light = 1, green = 1): Damage => ({ gain: [red * light, green * light, blue * light] });
/** How strong a lamp or a shade is: the red it adds and the blue it takes go together, within a little. */
const lamp = (next: () => number): readonly [number, number] => { const much = between(next, 0.3, 1); return [1 + 0.33 * much * between(next, 0.8, 1.15), 1 - 0.55 * much]; };
const shade = (next: () => number): readonly [number, number] => { const much = between(next, 0.35, 1); return [1 - 0.32 * much * between(next, 0.85, 1.1), 1 + 0.5 * much]; };
const tubes = (next: () => number): readonly [number, number, number] => { const much = between(next, 0.4, 1); return [1 - 0.22 * much, 1 + 0.12 * much, 1 - 0.3 * much]; };
const dark = (next: () => number) => 2 ** -between(next, 0.8, 2.4);
const haze = (next: () => number, light = 1): Damage => { const veil = between(next, 0.08, 0.27), left = 1 - veil * 2.4; return { gain: [left * light, left * light, left * light], veil: [veil * light, veil * 1.02 * light, veil * 1.05 * light] }; };
const DARK: Fault = ['too dark', 'it’s too dark', next => even(dark(next))], BRIGHT: Fault = ['too bright', 'it’s too bright', next => even(between(next, 1.4, 2.2))];
const YELLOW: Fault = ['yellow lamp', 'it looks yellow', next => lit(...lamp(next))], BLUE: Fault = ['blue shade', 'it looks blue', next => lit(...shade(next))];
const GREEN: Fault = ['green tubes', 'it looks green', next => { const [r, g, b] = tubes(next); return lit(r, b, 1, g); }], HAZY: Fault = ['foggy', 'it looks washed out', next => haze(next)];
const unnamed = ([kind, , damage]: Fault): Fault => [`unnamed: ${kind}`, 'fix this photo', damage];
const GOOD: Fault = ['nothing wrong', 'fix this photo', () => ({})];
/** Taken in turn, so that every part has the same share of each. */
const FAULTS: readonly Fault[] = [
  DARK, YELLOW, GOOD, HAZY, BLUE, unnamed(DARK), BRIGHT, GREEN, GOOD,
  ['two: dark, yellow', 'it’s too dark and it looks yellow', next => { const [r, b] = lamp(next); return lit(r, b, between(next, 0.25, 0.55)); }], unnamed(YELLOW),
  DARK, GOOD, YELLOW, BRIGHT, unnamed(HAZY), BLUE, GOOD,
  ['two: dark, blue', 'it’s too dark and it looks blue', next => { const [r, b] = shade(next); return lit(r, b, between(next, 0.25, 0.5)); }], HAZY, unnamed(BLUE), GREEN,
  GOOD, ['two: dark, green', 'it’s too dark and it looks green', next => { const [r, g, b] = tubes(next), light = between(next, 0.28, 0.5); return lit(r, b, light, g); }],
  ['two: bright, yellow', 'it’s too bright and it looks yellow', next => { const [r, b] = lamp(next); return lit(r, b, between(next, 1.4, 1.8)); }], unnamed(BRIGHT),
  ['two: dark, foggy', 'it’s dark and it looks washed out', next => haze(next, between(next, 0.35, 0.6))],
];

interface Ready { readonly kind: string; readonly words: string; readonly one: Case; readonly was: Picture; readonly truth: Patches; readonly damaged: Picture; readonly stats: PhotoStatistics }
function prepare(part: Part, index: number): Ready {
  const next = chance(index * 7919 + { search: 1, choose: 500_009, closed: 900_001 }[part]);
  next();
  const names = PHOTOS[part], [kind, words, damageOf] = FAULTS[index % FAULTS.length]!, name = names[Math.floor(next() * names.length)]!, whole = photo(name);
  // A part of the photo is another photo, with other things in it.
  const share = between(next, 0.62, 1), w = Math.round(whole.width * share), h = Math.round(whole.height * share);
  const seen = smaller(whole, Math.floor(next() * (whole.width - w)), Math.floor(next() * (whole.height - h)), w, h, EDGE);
  const damage = damageOf(next), was = pictureOf(seen, {}), damaged = pictureOf(seen, damage), size = { width: was.width, height: was.height };
  const stats = withExposureEvidence(analysePhotoStatistics(damaged.data, undefined, size), damaged.data, undefined, size)!;
  return { kind, words, was, truth: patches(was), damaged, stats, one: { photo: name, half: 'work', kind: kind === 'nothing wrong' ? 'nothing wrong' : 'two faults', damage, large: false } };
}

/** The steps Ask would take, in the order in which the app works them out (`parseClause` and its caller in `intentCompiler.ts`). */
export function stepsFor(stats: PhotoStatistics, words: string): readonly Operation[] {
  if (words === 'fix this photo') { const steps = enhancePhoto(stats, 'all'); return steps[0]?.kind === 'temperature' ? steps : inOrder(steps); }
  const clauses = words.split(' and '), all: Operation[] = [];
  for (const own of inMendingOrder(clauses)) {
    const seen = clauses.length > 1 ? besideOtherFaults(stats, own, clauses) : stats, cast = readColourCastRequest(own), wish = readMeasuredWish(own, seen);
    if (!cast && !wish) throw new Error(`Nothing is read in “${own}”.`);
    for (const step of cast ? colourCastOperations(seen, cast) : measuredEnhancement(seen, wish!)) {
      const at = all.findIndex(({ kind }) => kind === step.kind);
      // One step of each kind: what is there already gets more.
      if (at < 0) all.push(step); else all[at] = Object.fromEntries(Object.entries(step).map(([key, value]) => [key, typeof value === 'number' ? value + (all[at] as unknown as Record<string, number>)[key]! : value])) as unknown as Operation;
    }
  }
  return inOrder(all);
}
/** As `clampField` does it: what is asked beyond the slider's end is its end. */
const withinSliders = (step: Operation): Operation => Object.fromEntries(Object.entries(step).map(([field, value]) => {
  const range = creativeAssignmentFieldRangesV1('local')[step.kind]?.find(([name]) => name === field);
  return [field, range && typeof value === 'number' ? Math.min(range[2], Math.max(range[1], Math.round(value))) || 0 : value];
})) as unknown as Operation;
const inOrder = (steps: readonly Operation[]) => [...steps].sort((a, b) => CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1.indexOf(a.kind) - CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1.indexOf(b.kind));

const clamp = (v: number) => Math.max(0, Math.min(1, v));
/**
 * `src/engine/shaders/ops`: exposure in linear light, everything else on encoded values. All but Vibrance, which comes last,
 * look at one channel of one pixel, so each channel's 256 bytes go through the steps once instead of every pixel.
 */
export function withSteps({ width, height, data }: Picture, steps: readonly Operation[]): Picture {
  const lines = [0, 1, 2].map(() => Float64Array.from({ length: 256 }, (_, i) => i / 255));
  const change = (own: (v: number, c: number) => number) => { lines.forEach((line, c) => { line.forEach((v, i) => { line[i] = clamp(own(v, c)); }); }); };
  let vibrance = 0, saturation = 0;
  for (const step of steps) {
    const node = mapCreativeAssignmentTreatmentV1(withinSliders(step), 'step');
    if (!node || vibrance || saturation) throw new Error(`${step.kind} is not a step the app takes here.`);
    const value = (name: string) => node.params[name] as number;
    if (step.kind === 'exposure') { const gain = 2 ** value('exposure'); change(v => encoded(clamp(linear(v) * gain))); }
    else if (step.kind === 'curves') {
      const line = bakeCurve(curveParam(node.params.curves).value);
      change(v => { const at = Math.min(254, Math.floor(v * 255)); return line[at]! + (line[at + 1]! - line[at]!) * (v * 255 - at); });
    } else if (step.kind === 'brightness-contrast') {
      const b = value('brightness') * 0.5, slant = Math.tan(Math.min((value('contrast') + 1) * Math.PI / 4, 1.5707));
      change(v => ((b >= 0 ? v + (1 - v) * b : v * (1 + b)) - 0.5) * slant + 0.5);
    } else if (step.kind === 'temperature') {
      const t = value('temperature'), tint = value('tint'), gains = [1 + 0.3 * t + 0.06 * tint, 1 - 0.12 * tint, 1 - 0.3 * t + 0.06 * tint];
      change((v, c) => v * gains[c]!);
    } else if (step.kind === 'vibrance') { vibrance = value('vibrance'); saturation = value('saturation'); }
  }
  const out = new Uint8Array(data), [reds, greens, blues] = lines as [Float64Array, Float64Array, Float64Array];
  for (let at = 0; at < out.length; at += 4) {
    let r = reds[data[at]!]!, g = greens[data[at + 1]!]!, b = blues[data[at + 2]!]!;
    if (vibrance || saturation) {
      const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b, grow = Math.max(0, 1 + saturation + vibrance * (1 - Math.max(r, g, b) + Math.min(r, g, b)));
      r = clamp(luma + (r - luma) * grow); g = clamp(luma + (g - luma) * grow); b = clamp(luma + (b - luma) * grow);
    }
    out[at] = Math.round(r * 255); out[at + 1] = Math.round(g * 255); out[at + 2] = Math.round(b * 255);
  }
  return { width, height, data: out };
}

/** A case of `light.ts` worked out here, to see that both agree. */
export function photoCase(one: Case, words: string) {
  const whole = photo(one.photo), seen = smaller(whole, 0, 0, whole.width, whole.height, EDGE), was = pictureOf(seen, {}), damaged = pictureOf(seen, one.damage), size = { width: was.width, height: was.height };
  const stats = withExposureEvidence(analysePhotoStatistics(damaged.data, undefined, size), damaged.data, undefined, size)!, steps = stepsFor(stats, words === 'enhance' ? 'fix this photo' : words);
  return { stats, steps, after: distance(one, was, withSteps(damaged, steps)) };
}

const HERE = 'src/lib/automation/agent/creativePartner/';
const knobsIn = (file: string, rows: readonly (readonly [name: string, at: string, from: number, to: number, tens?: 'tens'])[]): Knob[] =>
  rows.map(([name, at, from, to, tens]) => ({ name, file: `${HERE}${file}`, at, from, to, tens: !!tens }));
const KNOBS: readonly Knob[] = [
  ...knobsIn('measuredEnhancement.ts', [
    ['white.is', 'Math.log2(# / Math.max(0.01, linear(brightest)))', 0.7, 1],
    ['dim.paper.toe', 'toePermille: #, midPermille: -105', -150, 0], ['dim.paper.mid', 'midPermille: #, shoulderPermille: -90', -200, 0], ['dim.paper.shoulder', 'shoulderPermille: #, whitePermille: 0 }];\n  }', -200, 0],
    ['dim.toe', 'Math.round(# * much), midPermille', -150, 0], ['dim.mid', 'midPermille: Math.round(# * much)', -220, 0], ['dim.shoulder', 'shoulderPermille: Math.round(# * much)', -260, 0], ['dim.white', 'whitePermille: Math.round(# * Math.min(1.3', -220, 0],
    ['dim.least', 'Math.min(1.7, # + 1.6', 0.4, 1.3], ['dim.byCutOff', '0.85 + # * stats.faultEvidence', 0, 3.5], ['dim.most', 'Math.min(#, 0.85 + 1.6', 1, 2.4], ['dim.whiteMost', 'Math.min(#, much)', 0.8, 2],
    ['haze.black', 'veilOf(stats, #);\n    // Haze', 0.08, 0.5], ['haze.white', 'Math.max(#, Math.min(1, linear(stats.highlightChannel) / 0.92))', 0.45, 1], ['haze.whiteIs', 'linear(stats.highlightChannel) / #)', 0.75, 1.1], ['haze.vibrance', 'vibrancePermille: #, saturationPermille: 0 } as const] : [])]', 0, 450],
  ]),
  ...knobsIn('colorOfLight.ts', [
    ['lamp.most', 'const YELLOWEST_LAMP = #', 0.25, 0.9], ['lamp.share', 'const yellow = # * Math.min', 0.7, 1.15], ['lamp.redLeast', 'LAMP_RED = [#, 0.45]', 0, 0.42], ['lamp.redMost', 'LAMP_RED = [0.3, #]', 0.3, 0.8],
    ['light.lightest', 'const LIGHTEST_HEARD = #', 0.2, 1], ['light.lightestGreen', 'LIGHTEST_HEARD_GREEN = #', 0, 1],
    ['find.grayLeft', 'const GRAY_LEFT = #', 0.005, 0.12, 'tens'], ['find.grayShade', 'GRAY_IN_SHADE = #', 0.03, 0.4, 'tens'], ['find.grayTubes', 'GRAY_UNDER_TUBES = #', 0.001, 0.05, 'tens'],
    ['find.blue', 'const blueish = colder > # &&', 0, 0.3], ['find.blueEdges', 'edgesColder > # &&', -0.05, 0.25], ['find.blueGreen', 'edgesLessGreen > #;', -0.3, 0], ['find.blueGray', "blueish && both > # ? 'blue' : null;\n  // Skin", 0.15, 0.8], ['find.blueBoth', "return blueish && both > # ? 'blue' : null;\n}", 0.1, 0.6],
    ['find.yellow', 'colder < # &&', -0.35, 0], ['find.yellowBoth', 'both < # && redder', -0.8, -0.15], ['find.yellowRed', 'redder < # ||', 0.3, 0.9], ['find.yellowSure', '|| both < #)', -1.4, -0.5],
    ['find.green', 'lessGreen < # &&', -0.25, -0.03], ['find.greenEdges', 'edgesLessGreen < # &&', -0.2, 0], ['find.greenBoth', 'both < #) return', 0.1, 0.8],
    ['leans.from', '>= #;', 0.1, 0.6], ['painted.apart', '> # && Math.hypot(...seen.edges)', 0.1, 0.7], ['painted.edges', 'Math.hypot(...seen.edges) < #;', 0.03, 0.3],
  ]),
  ...knobsIn('unnamedFaults.ts', [
    ['lacks.from', 'const LACKS_LIGHT = [#, 3.6]', 0.2, 1.2], ['lacks.to', 'const LACKS_LIGHT = [0.5, #]', 2, 5], ['lacks.most', 'const MOST_LIGHT = #', 1.4, 3.6], ['lacks.spread', 'const SPREAD = #', 0.1, 0.8],
    ['haze.from', 'const HAZE = #', 0.02, 0.16, 'tens'], ['haze.stopsFrom', 'HAZE_STOPS = [#, 0.83]', 0, 0.5], ['haze.stopsTo', 'HAZE_STOPS = [0.18, #]', 0.5, 2], ['bright.cutOff', 'const TOO_MUCH_LIGHT = #', 0.03, 0.4, 'tens'],
  ]),
  ...knobsIn('namedProblems.ts', [['cast.room', 'Math.max(#, Math.floor((k - 1) * 2000))', -500, 0], ['cast.roomShare', 'Math.floor((k - 1) * #)', 0, 2400]]),
  ...knobsIn('faultsTogether.ts', [['cast.greenTakes', '1 - # * step.tintPermille', 0, 0.3]]),
];

const area: Area<Ready> = {
  name: 'light and color', knobs: KNOBS, counts: { search: 297, choose: 135, closed: 270 }, prepare,
  score({ kind, words, one, was, truth, damaged, stats }) {
    const apart = distance(one, was, withSteps(damaged, stepsFor(stats, words)), truth), near = strain(one, apart);
    return { kind, why: complaint(one, apart), score: 0.75 / (1 + Math.exp((near - 1) / 0.15)) + 0.25 / (1 + near * near) };
  },
};
export default area;
