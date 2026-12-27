import type { OpPresetNode } from '@/engine/ops/presets';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { createFitter, CURVE_PLACES, drawSteps, nodeOf, replaceAt, STEP, type FittedStep, type Fitter, type PairPlaces, type StepKind } from './fitSteps';
import { layPairOver, type PairLaidOver } from './layPairOver';
import { readUnexplained, type UnexplainedPlace } from './unexplainedPlaces';

export type LearnedFromPair =
  | {
    readonly ok: true;
    /** At most six ordinary adjustments, in the order they are laid on. None when the two look the same. */
    readonly nodes: readonly OpPresetNode[];
    /** How far the steps on the before are from the after, in color steps, where both show the same things: the middle and the worst twentieth. */
    readonly usual: number;
    readonly worst: number;
    /** What no adjustment explains, the largest first. */
    readonly places: readonly UnexplainedPlace[];
    readonly cropped: boolean;
    readonly turnedDegrees: number;
  }
  | { readonly ok: false; readonly reason: 'not-the-same-photo' };

/** Pixels of the small picture a place is chosen from, along each side. */
const PLACE_SIDE = 4;

/** From every small square the pixel whose surroundings are calmest: there a slip by a pixel or a JPEG's blocks change nothing. */
function choosePlaces({ width, height, before, after, sameDrawing }: PairLaidOver): PairPlaces {
  const across = Math.floor(width / PLACE_SIDE), down = Math.floor(height / PLACE_SIDE);
  const raster = (): Raster => ({ width: across, height: down, data: new Uint8Array(across * down * 4) });
  const from = raster(), to = raster(), trust = new Float32Array(across * down);
  const unrest = ({ data }: RgbaImage, i: number): number => {
    let sum = 0;
    for (const next of [i - 4, i + 4, i - width * 4, i + width * 4]) for (let c = 0; c < 3; c += 1) sum += Math.abs((data[next + c] ?? data[i + c]!) - data[i + c]!);
    return sum;
  };
  for (let y = 0; y < down; y += 1) for (let x = 0; x < across; x += 1) {
    let best = -1, calmest = Infinity;
    for (let v = 0; v < PLACE_SIDE; v += 1) for (let u = 0; u < PLACE_SIDE; u += 1) {
      const pixel = (y * PLACE_SIDE + v) * width + x * PLACE_SIDE + u;
      if (!after.data[pixel * 4 + 3] || !before.data[pixel * 4 + 3]) continue;
      const noise = unrest(before, pixel * 4) + unrest(after, pixel * 4) + (Math.abs(u - 1.5) + Math.abs(v - 1.5)) * 4;
      if (noise < calmest) { calmest = noise; best = pixel; }
    }
    const place = y * across + x;
    from.data[place * 4 + 3] = 255; to.data[place * 4 + 3] = 255;
    if (best < 0) continue;
    for (let c = 0; c < 3; c += 1) { from.data[place * 4 + c] = before.data[best * 4 + c]!; to.data[place * 4 + c] = after.data[best * 4 + c]!; }
    trust[place] = Math.max(0.02, sameDrawing[best]!) * (1 / (1 + calmest / 60));
  }
  return { before: from, after: to, trust };
}

function middle(values: readonly (readonly [number, number])[], share = 0.5): number {
  const sorted = [...values].sort((a, b) => a[0] - b[0]), all = sorted.reduce((sum, [, weight]) => sum + weight, 0);
  let run = 0;
  for (const [value, weight] of sorted) if ((run += weight) >= all * share) return value;
  return sorted.at(-1)?.[0] ?? 0;
}

const resting = (kind: StepKind): FittedStep => ({ kind, values: kind.values.map(({ rest }) => rest) });

/** Where the search begins: the middle change of color, and of light at every place of the curve, over what is surely the same. */
function firstGuess({ before, after, trust }: PairPlaces): FittedStep[] {
  const sure = trust.some(share => share > 0.6) ? 0.55 : 0.2, tilt: [number, number][][] = [[], []], tones: [number, number, number][] = [];
  for (let i = 0; i < trust.length; i += 1) {
    const weight = trust[i]!;
    if (weight < sure) continue;
    const a = before.data.subarray(i * 4, i * 4 + 3), b = after.data.subarray(i * 4, i * 4 + 3);
    tones.push([0.2126 * a[0]! + 0.7152 * a[1]! + 0.0722 * a[2]!, 0.2126 * b[0]! + 0.7152 * b[1]! + 0.0722 * b[2]!, weight]);
    if (Math.min(...a, ...b) < 25 || Math.max(...a, ...b) > 235) continue;
    tilt[0]!.push([Math.log(b[0]! / b[1]! * a[1]! / a[0]!), weight]);
    tilt[1]!.push([Math.log(b[2]! / b[1]! * a[1]! / a[2]!), weight]);
  }
  const clamp = (v: number) => Math.min(0.9, Math.max(-0.9, v));
  const red = Math.exp(tilt[0]!.length > 20 ? middle(tilt[0]!) : 0), blue = Math.exp(tilt[1]!.length > 20 ? middle(tilt[1]!) : 0);
  // red = (1 + .3t + .06m) / (1 - .12m), blue = (1 - .3t + .06m) / (1 - .12m); their sum gives the tint, their difference the temperature.
  const tint = clamp((red + blue - 2) / (0.12 + 0.12 * (red + blue))), temperature = clamp((red - blue) * (1 - 0.12 * tint) / 0.6);
  let last = 0;
  const curve = CURVE_PLACES.map((x) => {
    const near = tones.filter(([tone]) => Math.abs(tone / 255 - x) < 0.06).map(([tone, seen, weight]): [number, number] => [seen / 255 - tone / 255, weight]);
    if (near.length >= 5) last = middle(near);
    return Math.min(1, Math.max(0, x + last));
  });
  STEP.curve.tidy(curve);
  return [{ kind: STEP.temperature, values: [temperature, tint] }, { kind: STEP.curve, values: curve }, resting(STEP.vibrance), resting(STEP.hues), resting(STEP.vignette)];
}

/** What is left of the difference: in the middle, at the worst twentieth, and in every family of colors by itself. */
interface Left { readonly usual: number; readonly worst: number; readonly families: readonly number[] }

function createLeftReader({ before, after }: PairPlaces, weights: Float32Array): (left: Float32Array) => Left {
  const family = Int8Array.from(weights, (_, i) => {
    const pick = [before, after].map(({ data }) => [data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!] as const).sort((a, b) => Math.max(...b) - Math.min(...b) - Math.max(...a) + Math.min(...a))[0]!;
    const [r, g, b] = pick, max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
    if (chroma < 40) return -1;
    return Math.round(((max === r ? (g - b) / chroma + 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) % 6)) % 6;
  });
  return (left) => {
    const mean = (of: (i: number) => boolean, atLeast: number): number => {
      let sum = 0, all = 0;
      left.forEach((value, i) => { if (of(i)) { sum += value * weights[i]!; all += weights[i]!; } });
      return all >= atLeast ? sum / all : 0;
    };
    return {
      usual: mean(() => true, 0), worst: middle(Array.from(left, (value, i) => [value, weights[i]!] as const), 0.95),
      families: Array.from({ length: 6 }, (_, f) => mean(i => family[i] === f, 5)),
    };
  };
}

/** Whether a person would see that `poorer` is further from the after than `richer`. */
const looksWorse = (poorer: Left, richer: Left): boolean => poorer.usual > richer.usual + 0.45 || poorer.worst > richer.worst + 1.4
  || poorer.families.some((left, family) => left > richer.families[family]! + 1.3);

/** The fewest steps that do what all of them do. */
function chooseSteps(fitter: Fitter, start: readonly FittedStep[]): { steps: readonly FittedStep[]; weights: Float32Array } {
  const wide = fitter.fit(start, 5, 14), full = fitter.fit(wide.steps, 6, 6);
  // From here on a place that fits nothing is another picture, and no longer asked.
  const weights = Float32Array.from(fitter.places.trust, (share, i) => share / (1 + (full.left[i]! / 6) ** 4));
  const read = createLeftReader(fitter.places, weights);
  let richest = full, best = read(full.left);
  const curveAt = full.steps.findIndex(({ kind }) => kind === STEP.curve);
  if (best.usual > 1 || best.worst > 3) {
    const { values } = full.steps[curveAt]!;
    const colored = fitter.fit(replaceAt(full.steps, curveAt, { kind: STEP.colorCurve, values: [...values, ...resting(STEP.colorCurve).values.slice(values.length)] }), 5, 6);
    const got = read(colored.left);
    if (looksWorse(best, got)) { richest = colored; best = got; }
  }
  let chosen = richest;
  for (;;) {
    const tries = chosen.steps.map((_, index) => fitter.fit(chosen.steps.filter((_step, at) => at !== index), 4, 6)).map(fit => ({ fit, left: read(fit.left) }))
      .filter(({ left }) => !looksWorse(left, best)).sort((a, b) => a.left.usual + a.left.worst / 4 - b.left.usual - b.left.worst / 4);
    if (!tries[0]) break;
    chosen = tries[0].fit;
  }
  // One slider says it more plainly than a curve.
  const at = chosen.steps.findIndex(({ kind }) => kind.type === 'curves');
  if (at >= 0) for (const plain of [STEP.exposure, STEP.contrast]) {
    const fit = fitter.fit(replaceAt(chosen.steps, at, resting(plain)), 8, 6);
    if (!looksWorse(read(fit.left), best)) { chosen = fit; break; }
  }
  return { steps: chosen.steps, weights };
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** The before and the after of one photo, both some 700 pixels long at most, and the steps of this app that lead from one to the other. */
export function learnStepsFromPair(beforePhoto: RgbaImage, afterPhoto: RgbaImage): LearnedFromPair {
  const laid = layPairOver(beforePhoto, afterPhoto);
  if (!laid) return { ok: false, reason: 'not-the-same-photo' };
  const fitter = createFitter(choosePlaces(laid));
  const { steps, weights } = chooseSteps(fitter, firstGuess(fitter.places));
  const nodes = steps.map((step) => nodeOf({ ...step, values: step.values.map(round) }));
  const drawn = drawSteps({ ...laid.before, data: new Uint8Array(laid.before.data) }, nodes);
  const left = createLeftReader(fitter.places, weights)(fitter.judge(steps).left);
  return {
    ok: true, nodes: nodes.map(({ type, params }) => ({ type, params: { ...params } })), usual: left.usual, worst: left.worst,
    places: readUnexplained(laid, drawn), cropped: laid.cropped, turnedDegrees: laid.turnedDegrees,
  };
}
