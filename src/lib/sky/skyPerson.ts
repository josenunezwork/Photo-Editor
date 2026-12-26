/**
 * The border of a person before the sky.
 *
 * The model knows where a person is, but only in steps of about ten pixels of the photo. The photo knows where an edge
 * is, but not what it belongs to: a shirt can be as white as the sky. So the sky and the person both grow from where
 * the model is sure, across the faintest change of color first, and meet where the change is strongest. On its way in,
 * the sky keeps its own color: a shoulder in the sun is only a little warmer.
 */
import { boxBlur, distanceFromMask } from './skyGuidedFilter';

const SKY_SIDE = 1, PERSON_SIDE = 2, LAND_SIDE = 3;
const LEVELS = 256;

interface PersonBorderInput {
  readonly r: Float32Array;
  readonly g: Float32Array;
  readonly b: Float32Array;
  /** 1 where the sky was found. Corrected here close to a person. */
  readonly inside: Uint8Array;
  /** How sure the model is, 0 to 1, that this is skin or clothes, and that it is hair. */
  readonly solid: Float32Array;
  readonly hair: Float32Array;
  /** How wide one step of the model is here. */
  readonly step: number;
  /** The last row of each column that may be sky. */
  readonly lowestRow: Int32Array;
  readonly w: number;
  readonly h: number;
}

export interface PersonBorder {
  /** 1 in a person, up to the border. */
  readonly inside: Uint8Array;
  /** 1 in a person and close to one. */
  readonly near: Uint8Array;
  /** 1 in hair, and where hair is closer than skin and clothes. */
  readonly nearHair: Uint8Array;
}

/** The greatest value within `radius` of each pixel. */
function greatestNearby(values: Uint16Array, w: number, h: number, radius: number): Uint16Array {
  const along = (from: Uint16Array, step: number, place: (i: number) => number, length: number): Uint16Array => {
    const out = new Uint16Array(from.length);
    for (let i = 0; i < from.length; i += 1) {
      if (!from[i]) continue;
      const at = place(i);
      for (let k = Math.max(0, at - radius); k <= Math.min(length - 1, at + radius); k += 1) {
        const other = i + (k - at) * step;
        if (out[other]! < from[i]!) out[other] = from[i]!;
      }
    }
    return out;
  };
  return along(along(values, 1, (i) => i % w, w), w, (i) => Math.floor(i / w), h);
}

/** Corrects `inside` close to a person. Null where the model sees nobody. */
export function followPersonBorder({ r, g, b, inside, solid, hair, step, lowestRow, w, h }: PersonBorderInput): PersonBorder | null {
  const n = w * h;
  const side = new Uint8Array(n);
  const isPerson = Uint8Array.from(solid, (sure, i) => (Math.max(sure, hair[i]!) >= 0.5 ? 1 : 0));
  if (!isPerson.includes(1)) return null;
  const unsure = Math.max(3, Math.ceil(step * 2.5));
  const out = distanceFromMask(isPerson, w, h, unsure), within = distanceFromMask(isPerson.map((v) => 1 - v), w, h, unsure);
  const beside = (i: number): readonly number[] => [i % w > 0 ? i - 1 : -1, i % w + 1 < w ? i + 1 : -1, i - w, i + w < n ? i + w : -1];

  // How much the color changes at each pixel, without the grain.
  const soft = [boxBlur(r, w, h, 1), boxBlur(g, w, h, 1), boxBlur(b, w, h, 1)] as const;
  const change = (i: number): number => {
    const [left, right, up, down] = beside(i).map((next) => (next < 0 ? i : next)) as [number, number, number, number];
    let sum = 0;
    for (const channel of soft) sum += (channel[right]! - channel[left]!) ** 2 + (channel[down]! - channel[up]!) ** 2;
    return Math.min(LEVELS - 1, Math.round(Math.sqrt(sum) * LEVELS));
  };

  // The more the model doubts that a pixel belongs to one side, the later that side gets there.
  const waiting: number[][] = Array.from({ length: LEVELS }, () => []);
  const queue = (from: number, level: number): void => {
    for (const next of beside(from)) {
      if (next < 0 || side[next]) continue;
      const sure = Math.max(solid[next]!, hair[next]!) - 0.5;
      const doubt = Math.max(0, side[from] === PERSON_SIDE ? -sure : sure) * 0.5 * LEVELS;
      waiting[Math.min(LEVELS - 1, Math.max(level, Math.round(change(next) + doubt)))]!.push(next * 4 + side[from]!);
    }
  };
  // In an arm or a small figure no place is far from the border: there the middle is sure.
  const widest = greatestNearby(within, w, h, unsure);
  for (let i = 0; i < n; i += 1) {
    if (isPerson[i]) {
      const isSure = Math.max(solid[i]!, hair[i]!) >= 0.9;
      if (within[i]! > (widest[i]! <= unsure ? widest[i]! / 2 : isSure ? unsure / 2 : unsure)) side[i] = PERSON_SIDE;
    } else if (out[i]! > unsure) side[i] = inside[i] ? SKY_SIDE : LAND_SIDE;
  }
  for (let i = 0; i < n; i += 1) if (side[i]) queue(i, 0);
  for (let level = 0; level < LEVELS; level += 1) {
    const here = waiting[level]!;
    for (let k = 0; k < here.length; k += 1) {
      const i = here[k]! >> 2;
      if (side[i]) continue;
      side[i] = here[k]! & 3;
      queue(i, level);
    }
  }

  // The sky once more, from outside the unsure stretch, over what has its color.
  const isOutside = (i: number): boolean => !isPerson[i] && out[i]! > unsure;
  const open = Float32Array.from(inside, (v, i) => (v && isOutside(i) ? 1 : 0));
  const around = unsure * 3, weight = boxBlur(open, w, h, around);
  const sky = soft.map((channel) => boxBlur(channel.map((value, i) => value * open[i]!), w, h, around));
  const hasSkyColor = (i: number): boolean => weight[i]! > 1e-4 && Math.hypot(
    soft[0][i]! - sky[0]![i]! / weight[i]!, soft[1][i]! - sky[1]![i]! / weight[i]!, soft[2][i]! - sky[2]![i]! / weight[i]!,
  ) <= 0.05;
  const way: number[] = [];
  for (let i = 0; i < n; i += 1) if (!isOutside(i)) inside[i] = 0; else if (inside[i]) way.push(i);
  for (let k = 0; k < way.length; k += 1) for (const next of beside(way[k]!)) {
    if (next < 0 || inside[next] || isOutside(next) || side[next] === PERSON_SIDE || Math.floor(next / w) > lowestRow[next % w]!) continue;
    if (hasSkyColor(next)) { inside[next] = 1; way.push(next); }
  }

  // Around a person, each pixel goes with the closest part of it: hair, or skin and clothes.
  const HAIR = 1, SKIN = 2;
  const part = isPerson.map((v, i) => (!v ? 0 : hair[i]! > solid[i]! ? HAIR : SKIN));
  let rim: number[] = [];
  part.forEach((v, i) => { if (v) rim.push(i); });
  for (let round = 0; round < unsure * 2; round += 1) {
    const next: number[] = [];
    for (const i of rim) for (const other of beside(i)) if (other >= 0 && !part[other]) { part[other] = part[i]!; next.push(other); }
    rim = next;
  }
  return {
    inside: side.map((v) => (v === PERSON_SIDE ? 1 : 0)),
    near: side.map((v, i) => (v === PERSON_SIDE || !isOutside(i) ? 1 : 0)),
    nearHair: part.map((v) => (v === HAIR ? 1 : 0)),
  };
}
