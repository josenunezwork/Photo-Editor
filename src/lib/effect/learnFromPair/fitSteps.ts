import { withNewOpVersionedParams } from '@/engine/ops/registry';
import { applyAdjustmentNodeToRaster, startFromBytes } from '@/lib/automation/generalImage/layerProgramAdjustments';
import type { AdjustmentNodeValue, Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import { solveLinearSystem } from '@/lib/linearSystem';
import { srgb8ToLabInto } from '@/lib/marketplace/color';
import type { AdjustmentOpType, AdjustmentParamValue, CurveControlPoint } from '@/model/AdjustmentNode';

/** One value the fit may turn: its limits, how far it is turned to see what it does, and how firmly it stays at rest when nothing speaks for it. */
export interface StepValue { readonly rest: number; readonly min: number; readonly max: number; readonly nudge: number; readonly calm: number }

/** A tool of the app with the values the fit may turn. */
export interface StepKind {
  readonly type: AdjustmentOpType;
  readonly values: readonly StepValue[];
  readonly params: (values: readonly number[]) => Record<string, AdjustmentParamValue>;
  /** Brings values back that no tool can hold, such as a curve that falls. */
  readonly tidy?: (values: number[]) => void;
  /** Values no place feels two of: they are turned at once, and each place says by its own color which of them it felt. */
  readonly together?: { readonly groups: readonly (readonly number[])[]; readonly feels: (group: readonly number[], r: number, g: number, b: number) => number };
  /** Rows of a soft wish on the values, such as a curve without bumps: each is the values' factors, whose sum should be 0. */
  readonly wishes?: readonly { readonly factors: readonly number[]; readonly target: number }[];
}

export const replaceAt = <T>(list: readonly T[], at: number, by: T): T[] => list.map((one, index) => (index === at ? by : one));

export interface FittedStep { readonly kind: StepKind; readonly values: readonly number[] }

const value = (min: number, max: number, nudge: number, calm: number, rest = 0): StepValue => ({ rest, min, max, nudge, calm });

export const CURVE_PLACES = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1] as const;
const CHANNEL_PLACES = [0, 0.33, 0.67, 1] as const;

function rise(values: number[], from: number, count: number): void {
  for (let i = 0; i < count; i += 1) values[from + i] = Math.min(1, Math.max(i ? values[from + i - 1]! : 0, values[from + i]!));
}

const pointsOf = (places: readonly number[], values: readonly number[], from: number): CurveControlPoint[] =>
  places.map((x, i) => ({ x, y: Math.round(Math.min(1, Math.max(0, values[from + i]!)) * 1000) / 1000 }));

/** Three neighbors on a curve bend as little as the pictures allow, so that tones the pair does not show go on in line. */
const bends = (places: readonly number[], from: number, all: number, weight: number) => places.slice(1, -1).map((x, i) => {
  const before = places[i]!, after = places[i + 2]!, factors = new Array<number>(all).fill(0), share = (x - before) / (after - before);
  factors[from + i] = -(1 - share) * weight; factors[from + i + 1] = weight; factors[from + i + 2] = -share * weight;
  return { factors, target: 0 };
});

const lightCurve = CURVE_PLACES.map(x => value(0, 1, 0.025, 0.02, x));
const colorCurve = [...lightCurve, ...[0, 1, 2].flatMap(() => CHANNEL_PLACES.map(x => value(0, 1, 0.025, 0.12, x)))];
const straight = () => [{ x: 0, y: 0 }, { x: 1, y: 1 }];

/** The hue of a color in sixths of the wheel, red at 0. */
export function hueSixth(r: number, g: number, b: number): number {
  const max = Math.max(r, g, b), chroma = max - Math.min(r, g, b);
  if (!chroma) return 0;
  return (max === r ? (g - b) / chroma + 6 : max === g ? (b - r) / chroma + 2 : (r - g) / chroma + 4) % 6;
}

export const STEP = {
  exposure: {
    type: 'exposure', values: [value(-4, 4, 0.08, 0.002)],
    params: ([exposure]) => ({ exposure: exposure!, blackLevel: 0 }),
  },
  contrast: {
    type: 'brightness-contrast', values: [value(-1, 1, 0.04, 0.01), value(-1, 1, 0.04, 0.01)],
    params: ([brightness, contrast]) => ({ brightness: brightness!, contrast: contrast! }),
  },
  temperature: {
    type: 'color-temperature', values: [value(-1, 1, 0.05, 0.02), value(-1, 1, 0.08, 0.02)],
    params: ([temperature, tint]) => ({ temperature: temperature!, tint: tint! }),
  },
  curve: {
    type: 'curves', values: lightCurve, tidy: values => { rise(values, 0, CURVE_PLACES.length); },
    params: values => ({ space: 'perceptual', curves: { value: pointsOf(CURVE_PLACES, values, 0), red: straight(), green: straight(), blue: straight(), alpha: straight() } }),
    wishes: bends(CURVE_PLACES, 0, lightCurve.length, 0.35),
  },
  colorCurve: {
    type: 'curves', values: colorCurve,
    tidy: values => { rise(values, 0, CURVE_PLACES.length); for (let c = 0; c < 3; c += 1) rise(values, CURVE_PLACES.length + c * CHANNEL_PLACES.length, CHANNEL_PLACES.length); },
    params: values => {
      const [red, green, blue] = [0, 1, 2].map(c => pointsOf(CHANNEL_PLACES, values, CURVE_PLACES.length + c * CHANNEL_PLACES.length));
      return { space: 'perceptual', curves: { value: pointsOf(CURVE_PLACES, values, 0), red: red!, green: green!, blue: blue!, alpha: straight() } };
    },
    wishes: [...bends(CURVE_PLACES, 0, colorCurve.length, 0.35), ...[0, 1, 2].flatMap(c => bends(CHANNEL_PLACES, CURVE_PLACES.length + c * CHANNEL_PLACES.length, colorCurve.length, 0.35))],
  },
  shadows: {
    type: 'shadows-highlights', values: [value(-1, 1, 0.08, 0.02), value(-1, 1, 0.08, 0.02)],
    params: ([shadows, highlights]) => withNewOpVersionedParams('shadows-highlights', { shadows: shadows!, highlights: highlights!, radius: 0 }),
  },
  vibrance: {
    type: 'vibrance', values: [value(-1, 1, 0.08, 0.02), value(-1, 1, 0.08, 0.015)],
    params: ([vibrance, saturation]) => ({ vibrance: vibrance!, saturation: saturation! }),
  },
  hues: {
    type: 'hue-saturation', values: [
      // Further than a neighboring color nobody turns one, and such a value would spoil the next photo.
      ...Array.from({ length: 6 }, () => value(-0.35, 0.35, 0.03, 0.3)), ...Array.from({ length: 6 }, () => value(-1, 1, 0.08, 0.08)),
      ...Array.from({ length: 6 }, () => value(-0.6, 0.6, 0.05, 0.16)),
    ],
    params: values => withNewOpVersionedParams<AdjustmentParamValue>('hue-saturation', {
      hue: [0, ...values.slice(0, 6)], saturation: [0, ...values.slice(6, 12)], lightness: [0, ...values.slice(12, 18)], overlap: 0,
    }),
    together: {
      groups: [0, 6, 12].flatMap(from => [[from, from + 2, from + 4], [from + 1, from + 3, from + 5]]),
      // A color lies between two neighboring ranges, so of every second one it feels the nearest.
      feels: (group, r, g, b) => {
        const hue = hueSixth(r, g, b), apart = (range: number) => { const d = Math.abs(hue - range % 6); return Math.min(d, 6 - d); };
        return group.reduce((best, range) => (apart(range) < apart(best) ? range : best));
      },
    },
  },
  vignette: {
    type: 'vignette', values: [value(-1, 1, 0.08, 0.01), value(0.05, 0.95, 0.06, 0.02, 0.5), value(0.1, 1, 0.08, 0.02, 0.5)],
    params: ([amount, midpoint, feather]) => ({ amount: amount!, midpoint: midpoint!, feather: feather!, roundness: 0.5, centerX: 0.5, centerY: 0.5, radiusX: 1, radiusY: 1 }),
  },
} as const satisfies Record<string, StepKind>;

export const nodeOf = ({ kind, values }: FittedStep): AdjustmentNodeValue => ({ type: kind.type, params: kind.params(values) });

/** Draws the steps as the app draws them. `coarse` reads each step from bytes, which is much faster and off by half a tone at most. */
export function drawSteps(source: Raster, nodes: readonly AdjustmentNodeValue[], coarse = false): Raster {
  const roi = { x: 0, y: 0, width: source.width, height: source.height };
  // A radius of the app is a share of the picture here, so no scale is needed.
  return nodes.reduce((raster, node, index) => applyAdjustmentNodeToRaster(coarse ? startFromBytes(raster) : raster, roi, null, node, 'editor', 1,
    { last: coarse || index === nodes.length - 1 }), source);
}

/** The places of the pair the steps are fitted on: a small picture whose pixels stand where they stood. */
export interface PairPlaces {
  readonly before: Raster;
  readonly after: Raster;
  /** How much each place counts, 0..1. */
  readonly trust: Float32Array;
}

const LAB = new Float64Array(3);

/** Differences as the eye weighs them: three a place, in color steps. A strong color hides more than a gray. */
class EyeDifference {
  private readonly want: Float64Array;
  private readonly room: Float64Array;
  constructor(after: Raster) {
    const size = after.width * after.height;
    this.want = new Float64Array(size * 3);
    this.room = new Float64Array(size * 2);
    for (let i = 0; i < size; i += 1) {
      srgb8ToLabInto(after.data[i * 4]!, after.data[i * 4 + 1]!, after.data[i * 4 + 2]!, LAB);
      this.want.set(LAB, i * 3);
      const chroma = Math.hypot(LAB[1]!, LAB[2]!), light = (LAB[0]! - 50) ** 2;
      this.room[i * 2] = 1 / (1 + 0.015 * light / Math.sqrt(20 + light));
      this.room[i * 2 + 1] = 1 / (1 + 0.04 * chroma);
    }
  }

  read(raster: Raster, into: Float64Array): void {
    const { data } = raster, { want, room } = this;
    for (let i = 0, p = 0, q = 0; q < into.length; i += 2, p += 4, q += 3) {
      srgb8ToLabInto(data[p]!, data[p + 1]!, data[p + 2]!, LAB);
      into[q] = (LAB[0]! - want[q]!) * room[i]!;
      into[q + 1] = (LAB[1]! - want[q + 1]!) * room[i + 1]!;
      into[q + 2] = (LAB[2]! - want[q + 2]!) * room[i + 1]!;
    }
  }
}

export interface Fit {
  readonly steps: readonly FittedStep[];
  /** The difference left at every place, in color steps. */
  readonly left: Float32Array;
}

export interface Fitter {
  readonly places: PairPlaces;
  /** From these values to the best ones near them. `reach` is the difference beyond which a place counts as another picture. */
  readonly fit: (start: readonly FittedStep[], rounds: number, reach: number) => Fit;
  readonly judge: (steps: readonly FittedStep[]) => Fit;
}

export function createFitter(places: PairPlaces): Fitter {
  const { before, after, trust } = places, count = trust.length, eye = new EyeDifference(after);
  let allTrust = 0;
  for (const share of trust) allTrust += share;

  const lengths = (from: Float64Array): Float32Array => Float32Array.from({ length: count }, (_, i) => Math.hypot(from[i * 3]!, from[i * 3 + 1]!, from[i * 3 + 2]!));
  const calmCost = (steps: readonly FittedStep[]): number => {
    let sum = 0;
    for (const { kind, values } of steps) {
      kind.values.forEach(({ rest, calm }, i) => { sum += (values[i]! - rest) ** 2 * calm * CALM; });
      for (const { factors, target } of kind.wishes ?? []) sum += (factors.reduce((all, factor, i) => all + factor * values[i]!, 0) - target) ** 2 * CALM;
    }
    return sum;
  };
  const costOf = (rows: Float64Array, reach: number, steps: readonly FittedStep[]): number => {
    let sum = 0;
    const room = reach * reach;
    for (let i = 0, q = 0; i < count; i += 1, q += 3) {
      const all = rows[q]! ** 2 + rows[q + 1]! ** 2 + rows[q + 2]! ** 2;
      sum += trust[i]! * room * all / (room + all);
    }
    return sum / allTrust + calmCost(steps);
  };
  const judge = (steps: readonly FittedStep[]): Fit => {
    const rows = new Float64Array(count * 3);
    eye.read(drawSteps(before, steps.map(nodeOf)), rows);
    return { steps, left: lengths(rows) };
  };

  const fit = (start: readonly FittedStep[], rounds: number, reach: number): Fit => {
    let steps = start;
    const drawFrom = (from: readonly FittedStep[], first: number, base: Raster): Raster[] => {
      const drawn: Raster[] = [];
      let raster = base;
      for (let i = first; i < from.length; i += 1) drawn.push(raster = drawSteps(raster, [nodeOf(from[i]!)], true));
      return drawn;
    };
    const lastOf = (drawn: readonly Raster[], base: Raster) => drawn.at(-1) ?? base;
    let drawn = drawFrom(steps, 0, before), rows = new Float64Array(count * 3), cost: number, damping = 0.003;
    eye.read(lastOf(drawn, before), rows);
    cost = costOf(rows, reach, steps);
    const size = steps.reduce((sum, { kind }) => sum + kind.values.length, 0);
    if (!size) return judge(steps);
    const slopes = Array.from({ length: size }, () => new Float32Array(count * 3)), nudged = new Float64Array(count * 3);
    for (let round = 0; round < rounds; round += 1) {
      let at = 0;
      for (const [index, { kind, values }] of steps.entries()) {
        const base = index ? drawn[index - 1]! : before, own = at;
        for (const group of kind.together?.groups ?? kind.values.map((_, v) => [v])) {
          const ways = kind.values.map(({ nudge, max }, v) => (values[v]! + nudge > max ? -nudge : nudge));
          const moved = values.map((old, v) => (group.includes(v) ? old + ways[v]! : old));
          eye.read(lastOf(drawFrom(replaceAt(steps, index, { kind, values: moved }), index, base), base), nudged);
          for (const v of group) slopes[own + v]!.fill(0);
          for (let i = 0, q = 0; i < count; i += 1) {
            const v = group.length > 1 ? kind.together!.feels(group, base.data[i * 4]!, base.data[i * 4 + 1]!, base.data[i * 4 + 2]!) : group[0]!, slope = slopes[own + v]!;
            for (let c = 0; c < 3; c += 1, q += 1) slope[q] = (nudged[q]! - rows[q]!) / ways[v]!;
          }
        }
        at += kind.values.length;
      }
      const square = new Float64Array(size * size), pull = new Float64Array(size), room = reach * reach;
      const counts = new Float64Array(count * 3);
      for (let i = 0, q = 0; i < count; i += 1, q += 3) {
        const all = rows[q]! ** 2 + rows[q + 1]! ** 2 + rows[q + 2]! ** 2;
        counts[q] = counts[q + 1] = counts[q + 2] = trust[i]! / (1 + all / room) ** 2 / allTrust;
      }
      const weighed = new Float64Array(count * 3);
      for (let a = 0; a < size; a += 1) {
        const mine = slopes[a]!;
        let toward = 0;
        for (let q = 0; q < weighed.length; q += 1) { weighed[q] = mine[q]! * counts[q]!; toward -= weighed[q]! * rows[q]!; }
        pull[a] = toward;
        for (let b = a; b < size; b += 1) {
          const other = slopes[b]!;
          let sum = 0;
          for (let q = 0; q < weighed.length; q += 1) sum += weighed[q]! * other[q]!;
          square[a * size + b] = sum; square[b * size + a] = sum;
        }
      }
      let first = 0;
      for (const { kind, values } of steps) {
        kind.values.forEach(({ rest, calm }, i) => {
          square[(first + i) * (size + 1)] = square[(first + i) * (size + 1)]! + calm * CALM;
          pull[first + i] = pull[first + i]! - (values[i]! - rest) * calm * CALM;
        });
        for (const { factors, target } of kind.wishes ?? []) {
          const off = factors.reduce((all, factor, i) => all + factor * values[i]!, 0) - target;
          factors.forEach((f, i) => {
            if (!f) return;
            pull[first + i] = pull[first + i]! - f * off * CALM;
            factors.forEach((g, j) => { square[(first + i) * size + first + j] = square[(first + i) * size + first + j]! + f * g * CALM; });
          });
        }
        first += kind.values.length;
      }
      let better = false, gain = 0;
      for (let tries = 0; tries < 5; tries += 1) {
        const firm = square.slice();
        for (let a = 0; a < size; a += 1) firm[a * (size + 1)] = firm[a * (size + 1)]! * (1 + damping) + 1e-7;
        const move = solveLinearSystem(firm, pull.slice(), size);
        if (!move) break;
        let offset = 0;
        const next = steps.map(({ kind, values }): FittedStep => {
          const turned = values.map((old, i) => Math.min(kind.values[i]!.max, Math.max(kind.values[i]!.min, old + move[offset + i]!)));
          kind.tidy?.(turned);
          offset += kind.values.length;
          return { kind, values: turned };
        });
        const nextDrawn = drawFrom(next, 0, before), nextRows = new Float64Array(count * 3);
        eye.read(lastOf(nextDrawn, before), nextRows);
        const nextCost = costOf(nextRows, reach, next);
        if (nextCost < cost) {
          gain = (cost - nextCost) / cost;
          steps = next; drawn = nextDrawn; rows = nextRows; cost = nextCost; damping = Math.max(1e-4, damping * 0.3); better = true;
          break;
        }
        damping = Math.min(1e3, damping * 8);
      }
      if (!better || gain < 0.004) break;
    }
    return judge(steps);
  };
  return { places, fit, judge };
}

/** What one square color step weighs against the wish for quiet values. */
const CALM = 4;
