import type { OpPresetNode } from '@/engine/ops/presets';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

import { createFitter, CURVE_PLACES, drawSteps, hueSixth, nodeOf, replaceAt, STEP, type FittedStep, type Fitter, type PairPlaces, type StepKind } from './fitSteps';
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
const PLACE_SIDE = 5;

interface ChosenPlaces extends PairPlaces { /** The places whose drawing says that they show the same thing. */ readonly sure: Uint8Array }

/** From every small square the pixel whose surroundings are calmest: there a slip by a pixel or a JPEG's blocks change nothing. */
function choosePlaces({ width, height, before, after, sameDrawing }: PairLaidOver): ChosenPlaces {
  const across = Math.floor(width / PLACE_SIDE), down = Math.floor(height / PLACE_SIDE);
  const raster = (): Raster => ({ width: across, height: down, data: new Uint8Array(across * down * 4) });
  const from = raster(), to = raster(), trust = new Float32Array(across * down), sure = new Uint8Array(across * down);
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
      const noise = unrest(before, pixel * 4) + unrest(after, pixel * 4) + (Math.abs(u - 2) + Math.abs(v - 2)) * 4;
      if (noise < calmest) { calmest = noise; best = pixel; }
    }
    const place = y * across + x;
    from.data[place * 4 + 3] = 255; to.data[place * 4 + 3] = 255;
    if (best < 0) continue;
    for (let c = 0; c < 3; c += 1) { from.data[place * 4 + c] = before.data[best * 4 + c]!; to.data[place * 4 + c] = after.data[best * 4 + c]!; }
    trust[place] = sameDrawing[best]! / (1 + calmest / 120);
    sure[place] = sameDrawing[best]! > 0.75 ? 1 : 0;
  }
  return { before: from, after: to, trust, sure };
}

function middle(values: readonly (readonly [number, number])[], share = 0.5): number {
  const sorted = [...values].sort((a, b) => a[0] - b[0]), all = sorted.reduce((sum, [, weight]) => sum + weight, 0);
  let run = 0;
  for (const [value, weight] of sorted) if ((run += weight) >= all * share) return value;
  return sorted.at(-1)?.[0] ?? 0;
}

const resting = (kind: StepKind): FittedStep => ({ kind, values: kind.values.map(({ rest }) => rest) });

/** Where the search begins: the middle change of color, and of light at every place of the curve, over what is surely the same. */
function firstGuess({ before, after, trust, sure }: ChosenPlaces, onlySure: boolean): FittedStep[] {
  const tilt: [number, number][][] = [[], []], tones: [number, number, number][] = [];
  for (let i = 0; i < trust.length; i += 1) {
    const weight = trust[i]!;
    if (weight < 0.05 || (onlySure && !sure[i])) continue;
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
    return Math.max(...pick) - Math.min(...pick) < 40 ? -1 : Math.round(hueSixth(...pick)) % 6;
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
const looksWorse = (poorer: Left, richer: Left, share = 1): boolean => poorer.usual > richer.usual + 0.45 * share || poorer.worst > richer.worst + 1.4 * share
  || poorer.families.some((left, family) => left > richer.families[family]! + 1.3 * share);

/** How much there is to a step for a person who reads it: of two that do the same, the plainer one stays. */
const bulk = ({ kind }: FittedStep): number => (kind === STEP.hues ? 1.5 : kind === STEP.colorCurve || kind === STEP.curve ? 0.5 : 0);

/**
 * Where parts of the photo are another picture, a calm ground may be another one too, and no drawing tells. So the places
 * that surely show the same thing are fitted alone, starting from one step and adding only what clearly helps there; a calm
 * place joins only once those steps already explain it.
 */
function withoutReplaced(places: ChosenPlaces): { readonly places: PairPlaces; readonly start: readonly FittedStep[] } {
  const { trust, sure } = places;
  if (sure.reduce((sum, one) => sum + one, 0) < 40) return { places, start: firstGuess(places, false) };
  const sureTrust = trust.map((share, i) => share * sure[i]!);
  const sureFitter = createFitter({ ...places, trust: sureTrust }), readSure = createLeftReader(sureFitter.places, sureTrust);
  const pool = firstGuess(places, true), orderOf = (kind: StepKind): number => pool.findIndex(step => step.kind === kind);
  const globalPool = pool.filter(({ kind }) => kind !== STEP.hues), huesStep = pool.find(({ kind }) => kind === STEP.hues)!;
  let fit = sureFitter.judge([]), best = readSure(fit.left);
  // Fit global tone and color steps first so 18-value hue-saturation does not hijack a simpler edit on narrow-hue subjects.
  while (best.usual >= 1 || best.worst >= 3) {
    let picked: { readonly fit: ReturnType<Fitter['fit']>; readonly left: Left; readonly score: number } | null = null;
    for (const candidate of globalPool) {
      if (fit.steps.some(({ kind }) => kind === candidate.kind)) continue;
      const tried = sureFitter.fit([...fit.steps, candidate].sort((a, b) => orderOf(a.kind) - orderOf(b.kind)), 4, 12), left = readSure(tried.left);
      if (!looksWorse(best, left)) continue;
      const score = left.usual + bulk(candidate) * 0.25;
      if (!picked || score < picked.score) picked = { fit: tried, left, score };
    }
    if (!picked) break;
    fit = picked.fit; best = picked.left;
  }
  // Only add hue-saturation if visible error still remains on the sure places after all helpful global steps.
  if (best.usual >= 1 || best.worst >= 3) {
    const tried = sureFitter.fit([...fit.steps, huesStep].sort((a, b) => orderOf(a.kind) - orderOf(b.kind)), 4, 12), left = readSure(tried.left);
    // When global steps already explain part of the edit, require a larger gain before bringing in 18-value hue-saturation ahead of shadows/colorCurve.
    if (looksWorse(best, left, fit.steps.length ? 1.5 : 1)) { fit = tried; best = left; }
  }
  let now = sureFitter;
  for (let round = 0; round < 3; round += 1) {
    const { left } = fit;
    now = createFitter({ ...places, trust: trust.map((share, i) => (sure[i] ? share : share / (1 + (left[i]! / 3) ** 6))) });
    fit = now.fit(fit.steps, 2, 6);
  }
  return { places: now.places, start: fit.steps };
}

/** The fewest steps that do what all of them do. */
function chooseSteps(fitter: Fitter, start: readonly FittedStep[]): { steps: readonly FittedStep[]; weights: Float32Array } {
  const wide = fitter.fit(start, 4, 14), full = fitter.fit(wide.steps, 5, 6);
  // From here on a place that fits nothing is another picture, and no longer asked.
  const weights = Float32Array.from(fitter.places.trust, (share, i) => share / (1 + (full.left[i]! / 6) ** 4));
  const read = createLeftReader(fitter.places, weights);
  let richest = full, best = read(full.left);
  const tryRicher = (steps: readonly FittedStep[], share = 1) => {
    if (best.usual < 1 && best.worst < 3) return;
    const richer = fitter.fit(steps, 5, 6), left = read(richer.left);
    if (looksWorse(best, left, share)) { richest = richer; best = left; }
  };
  const curveAt = full.steps.findIndex(({ kind }) => kind === STEP.curve);
  if (curveAt >= 0) {
    const { values } = full.steps[curveAt]!;
    // Channel curves replace the light curve in place, without adding a step.
    tryRicher(replaceAt(full.steps, curveAt, { kind: STEP.colorCurve, values: [...values, ...resting(STEP.colorCurve).values.slice(values.length)] }), 0.5);
  } else {
    // If a replaced-ground fit started without a curve, still allow curves or channel curves when visible error remains.
    const insertAt = full.steps.findIndex(({ kind }) => kind !== STEP.temperature);
    const at = insertAt < 0 ? full.steps.length : insertAt;
    const withStep = (step: FittedStep) => [...full.steps.slice(0, at), step, ...full.steps.slice(at)];
    tryRicher(withStep(resting(STEP.curve)));
    const addedAt = richest.steps.findIndex(({ kind }) => kind === STEP.curve);
    if (addedAt >= 0) {
      const { values } = richest.steps[addedAt]!;
      tryRicher(replaceAt(richest.steps, addedAt, { kind: STEP.colorCurve, values: [...values, ...resting(STEP.colorCurve).values.slice(values.length)] }), 0.5);
    } else {
      tryRicher(withStep(resting(STEP.colorCurve)));
    }
  }
  tryRicher([resting(STEP.shadows), ...richest.steps]);
  // What the others cannot make up for now, they cannot with fewer of them: so every step is tried once, the least needed first.
  let chosen = richest;
  const needed = (step: FittedStep): number => read(fitter.judge(richest.steps.filter(one => one !== step)).left).usual - bulk(step);
  const order = richest.steps.map(step => ({ kind: step.kind, needed: needed(step) })).sort((one, other) => one.needed - other.needed);
  for (const { kind } of order) {
    let fit = fitter.fit(chosen.steps.filter(step => step.kind !== kind), 2, 6), left = read(fit.left);
    // Far off after two rounds stays far off.
    if (left.usual > best.usual + 2) continue;
    if (looksWorse(left, best)) { fit = fitter.fit(fit.steps, 4, 6); left = read(fit.left); }
    if (!looksWorse(left, best)) {
      chosen = fit;
      if (left.usual < best.usual && left.worst <= best.worst) best = left;
    }
  }
  // One slider says it more plainly than a curve, where hardly anything is lost against either the kept steps or the richest fit.
  const at = chosen.steps.findIndex(({ kind }) => kind.type === 'curves');
  if (at >= 0) {
    const chosenLeft = read(chosen.left);
    let plainPick: { readonly fit: ReturnType<Fitter['fit']>; readonly left: Left } | null = null;
    for (const plain of [STEP.exposure, STEP.contrast]) {
      const fit = fitter.fit(replaceAt(chosen.steps, at, resting(plain)), 8, 6), left = read(fit.left);
      if (looksWorse(left, best) || looksWorse(left, chosenLeft, 0.5)) continue;
      if (!plainPick || looksWorse(plainPick.left, left, 0.5)) plainPick = { fit, left };
      if (plain === STEP.exposure && left.usual < 1 && left.worst < 3) break;
    }
    if (plainPick) chosen = plainPick.fit;
  }
  return { steps: fitter.fit(chosen.steps, 4, 6).steps, weights };
}

const round = (value: number): number => Math.round(value * 100) / 100;

/** The before and the after of one photo, both some 700 pixels long at most, and the steps of this app that lead from one to the other. */
export function learnStepsFromPair(beforePhoto: RgbaImage, afterPhoto: RgbaImage): LearnedFromPair {
  const laid = layPairOver(beforePhoto, afterPhoto);
  if (!laid) return { ok: false, reason: 'not-the-same-photo' };
  const all = choosePlaces(laid), { places, start } = laid.partsReplaced ? withoutReplaced(all) : { places: all, start: firstGuess(all, false) };
  const fitter = createFitter(places), { steps, weights } = chooseSteps(fitter, start);
  const nodes = steps.map((step) => nodeOf({ ...step, values: step.values.map(round) }));
  const drawn = drawSteps({ ...laid.before, data: new Uint8Array(laid.before.data) }, nodes);
  const left = createLeftReader(fitter.places, weights)(fitter.judge(steps).left);
  return {
    ok: true, nodes: nodes.map(({ type, params }) => ({ type, params: { ...params } })), usual: left.usual, worst: left.worst,
    places: readUnexplained(laid, drawn), cropped: laid.cropped, turnedDegrees: laid.turnedDegrees,
  };
}
