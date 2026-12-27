import { rgbToOklab } from '@/lib/hand/naturalTint';
import type { MapPicture, PartMap } from './partsOfPhoto';

/** What is known of one number of the map. Places and sizes are pixels of the photo. */
export interface PartFacts {
  readonly number: number;
  /** A point well inside it. */
  readonly at: readonly [number, number];
  /** Left, top, width, height. */
  readonly box: readonly [number, number, number, number];
  /** Percent of the photo. */
  readonly share: number;
  /** Its middle color, and how light it is, from 0 to 100. */
  readonly color: string;
  readonly light: number;
  /** How much fine detail it holds, from 0 for a blur or a plain wall to 100 for the sharpest part. */
  readonly sharp: number;
  /** The number it lies in, or 0. */
  readonly inside: number;
  readonly touches: readonly number[];
  /** For a thing: the parts it is made of. */
  readonly parts: readonly number[];
}

/** The pixel of each number furthest from its rim: where its number stands, and where a tap would hit it. */
export function middles({ width, height, labels }: Pick<PartMap, 'width' | 'height' | 'labels'>, count: number): { readonly x: Int32Array; readonly y: Int32Array; readonly room: Float32Array } {
  const far = new Float32Array(width * height), x = new Int32Array(count + 1), y = new Int32Array(count + 1), room = new Float32Array(count + 1).fill(-1);
  const step = (i: number, j: number, inside: boolean, by: number) => (inside && labels[j] === labels[i] ? far[j]! + by : by === 1 ? 0.5 : 0.7);
  for (let v = 0; v < height; v += 1) for (let u = 0; u < width; u += 1) {
    const i = v * width + u;
    far[i] = Math.min(step(i, i - 1, u > 0, 1), step(i, i - width, v > 0, 1), step(i, i - width - 1, u > 0 && v > 0, 1.41), step(i, i - width + 1, u < width - 1 && v > 0, 1.41));
  }
  for (let v = height - 1; v >= 0; v -= 1) for (let u = width - 1; u >= 0; u -= 1) {
    const i = v * width + u, label = labels[i]!;
    far[i] = Math.min(far[i]!, step(i, i + 1, u < width - 1, 1), step(i, i + width, v < height - 1, 1), step(i, i + width + 1, u < width - 1 && v < height - 1, 1.41), step(i, i + width - 1, u > 0 && v < height - 1, 1.41));
    if (far[i]! > room[label]!) { room[label] = far[i]!; x[label] = u; y[label] = v; }
  }
  return { x, y, room };
}

/** Measures every number on `picture`, which has the size of the map and shows the photo as it looks now. `scale` is photo pixels for each of its pixels. */
export function partFacts(map: PartMap, { data }: MapPicture, scale: number): PartFacts[] {
  const { width, height, labels, parts, things } = map, n = width * height, all = parts + 1;
  const count = new Float64Array(all), sums = new Float64Array(all * 3), fine = new Float64Array(all), steps = new Float64Array(all), frame = new Float64Array(all);
  const left = new Int32Array(all).fill(width), top = new Int32Array(all).fill(height), right = new Int32Array(all), bottom = new Int32Array(all), meets = new Float64Array(all * all);
  const lightOf = (i: number) => 0.2126 * data[i * 4]! + 0.7152 * data[i * 4 + 1]! + 0.0722 * data[i * 4 + 2]!;
  for (let i = 0; i < n; i += 1) {
    const x = i % width, y = (i - x) / width, a = labels[i]!;
    count[a]! += 1; for (let k = 0; k < 3; k += 1) sums[a * 3 + k]! += data[i * 4 + k]!;
    left[a] = Math.min(left[a]!, x); right[a] = Math.max(right[a]!, x + 1); top[a] = Math.min(top[a]!, y); bottom[a] = Math.max(bottom[a]!, y + 1);
    if (x === 0 || y === 0 || x === width - 1 || y === height - 1) frame[a]! += 1;
    for (const j of [x < width - 1 ? i + 1 : -1, y < height - 1 ? i + width : -1]) {
      if (j < 0) continue;
      const b = labels[j]!;
      if (a === b) { fine[a]! += Math.abs(lightOf(i) - lightOf(j)); steps[a]! += 1; } else { meets[a * all + b]! += 1; meets[b * all + a]! += 1; }
    }
  }
  const middle = middles(map, parts), sharpness = (a: number) => fine[a]! / Math.max(1, steps[a]!), sharpest = Math.max(4, ...Array.from({ length: parts }, (_, i) => sharpness(i + 1)));
  const of = (number: number, own: readonly number[]): PartFacts => {
    const size = own.reduce((sum, a) => sum + count[a]!, 0), mean = [0, 1, 2].map((k) => own.reduce((sum, a) => sum + sums[a * 3 + k]!, 0) / size);
    const l = Math.min(...own.map((a) => left[a]!)), t = Math.min(...own.map((a) => top[a]!)), r = Math.max(...own.map((a) => right[a]!)), b = Math.max(...own.map((a) => bottom[a]!));
    const [light] = rgbToOklab(...mean.map((v) => { const c = v / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }) as [number, number, number]);
    const around = Array.from({ length: parts }, (_, i) => i + 1).filter((a) => !own.includes(a)).map((a) => [a, own.reduce((sum, one) => sum + meets[one * all + a]!, 0)] as const).filter(([, met]) => met > 0).sort((x, y) => y[1] - x[1]);
    const rim = around.reduce((sum, [, met]) => sum + met, 0), first = around[0], widest = own.reduce((best, a) => (middle.room[a]! > middle.room[best]! ? a : best), own[0]!);
    const thing = things.findIndex((of_) => number <= parts && of_.includes(number));
    const holder = thing >= 0 && things[thing]!.length > 1 ? parts + 1 + thing : first && !own.some((a) => frame[a]) && first[1] > 0.8 * rim && count[first[0]]! > size ? first[0] : 0;
    return {
      number, at: [Math.round((middle.x[widest]! + 0.5) * scale), Math.round((middle.y[widest]! + 0.5) * scale)], box: [l, t, r - l, b - t].map((v) => Math.round(v * scale)) as unknown as PartFacts['box'],
      share: 100 * size / n, color: `#${mean.map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`, light: Math.round(100 * light),
      sharp: Math.round(100 * own.reduce((sum, a) => sum + sharpness(a) * count[a]!, 0) / size / sharpest), inside: holder, touches: around.filter(([, met]) => met >= Math.min(6, rim * 0.05)).map(([a]) => a), parts: number > parts ? own : [],
    };
  };
  return [...Array.from({ length: parts }, (_, i) => of(i + 1, [i + 1])), ...things.map((own, t) => of(parts + 1 + t, own))];
}

/** A fact as one short line: a table of sixty has to be read by a program that pays for every word. */
export const factLine = ({ at, box, color, inside, light, number, parts, share, sharp, touches }: PartFacts): string =>
  `${String(number)}: ${share < 1 ? share.toFixed(1) : String(Math.round(share))}% of the photo, inside point ${at.join(',')}, box ${box.join(',')}, color ${color}, light ${String(light)}, sharp ${String(sharp)}`
  + `${parts.length > 0 ? `, a thing made of ${parts.join(' ')}` : ''}${inside ? `, lies in ${String(inside)}` : ''}, touches ${touches.slice(0, 8).join(' ') || 'nothing'}`;
