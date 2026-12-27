/** Puts the damages of `detailCases.ts` into a good photo. Runs in the page, in linear light where the damage happens before the camera counts to 255. */
import type { Damage } from './detailCases';

export interface Pixels { readonly width: number; readonly height: number; readonly data: Uint8ClampedArray }

const LINEAR = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
const STEPS = 16384;
const ENCODED = Uint8ClampedArray.from({ length: STEPS + 1 }, (_, i) => { const v = i / STEPS; return 255 * (v <= 0.0031308 ? 12.92 * v : 1.055 * v ** (1 / 2.4) - 0.055); });

/** A repeatable stream of normal numbers. */
function normals(seed: number): () => number {
  let state = seed >>> 0;
  const uniform = () => { state = (state + 0x6d2b79f5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let spare: number | null = null;
  return () => {
    if (spare !== null) { const value = spare; spare = null; return value; }
    const size = Math.sqrt(-2 * Math.log(1 - uniform())), turn = 2 * Math.PI * uniform();
    spare = size * Math.sin(turn);
    return size * Math.cos(turn);
  };
}

/** Weighted offsets of a disk or a line, each pixel by how much of it is covered. */
function spread({ disk, smear }: Damage): { dx: number; dy: number; share: number }[] {
  const weights = new Map<string, number>(), fine = 8;
  const add = (x: number, y: number) => { const key = `${Math.round(x)},${Math.round(y)}`; weights.set(key, (weights.get(key) ?? 0) + 1); };
  if (disk) {
    const reach = Math.ceil(disk) * fine + fine;
    for (let y = -reach; y <= reach; y += 1) for (let x = -reach; x <= reach; x += 1) if ((x / fine) ** 2 + (y / fine) ** 2 <= disk * disk) add(x / fine, y / fine);
  } else if (smear) {
    const turn = smear.degrees * Math.PI / 180;
    for (let i = 0; i <= 400; i += 1) { const at = (i / 400 - 0.5) * smear.length; for (const side of [-0.25, 0.25]) add(at * Math.cos(turn) - side * Math.sin(turn), at * Math.sin(turn) + side * Math.cos(turn)); }
  }
  const total = [...weights.values()].reduce((a, b) => a + b, 0);
  return [...weights].map(([key, weight]) => { const [dx, dy] = key.split(',').map(Number) as [number, number]; return { dx, dy, share: weight / total }; });
}

function blurred(plane: Float32Array, width: number, height: number, offsets: readonly { dx: number; dy: number; share: number }[]): Float32Array {
  const out = new Float32Array(plane.length);
  for (const { dx, dy, share } of offsets) {
    for (let y = 0; y < height; y += 1) {
      const row = Math.min(height - 1, Math.max(0, y + dy)) * width, to = y * width;
      const first = Math.max(0, -dx), end = Math.min(width, width - dx);
      for (let x = 0; x < first; x += 1) out[to + x]! += share * plane[row]!;
      for (let x = first; x < end; x += 1) out[to + x]! += share * plane[row + x + dx]!;
      for (let x = end; x < width; x += 1) out[to + x]! += share * plane[row + width - 1]!;
    }
  }
  return out;
}

/**
 * The noise of a small sensor: more light, more noise in light but less in what the eye sees. Red and blue sit on every
 * fourth pixel, need more gain, and are filled in from their neighbors, which makes the color blotches.
 */
function addGrain(planes: readonly Float32Array[], width: number, height: number, share: number, seed: number): void {
  const next = normals(seed), shot = 0.0075 * share * share, read = 0.0002 * share * share;
  const gain = [1.6, 1, 1.8];
  const own = [new Float32Array(width * height), new Float32Array(width * height), new Float32Array(width * height)];
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const c = y % 2 === x % 2 ? 1 : y % 2 ? 2 : 0, i = y * width + x;
      own[c]![i] = next() * Math.sqrt(shot * gain[c]! * planes[c]![i]! + read * gain[c]! * gain[c]!);
    }
  }
  // Bilinear filling, as weights over the 3 by 3 neighbors: green 1/4 to each side, red and blue also over the corners.
  for (let c = 0; c < 3; c += 1) {
    const from = own[c]!, to = planes[c]!, corner = c === 1 ? 0 : 0.25, side = c === 1 ? 0.25 : 0.5;
    for (let y = 0; y < height; y += 1) {
      const up = Math.max(0, y - 1) * width, here = y * width, down = Math.min(height - 1, y + 1) * width;
      for (let x = 0; x < width; x += 1) {
        const l = Math.max(0, x - 1), r = Math.min(width - 1, x + 1);
        to[here + x]! += from[here + x]! + side * (from[up + x]! + from[down + x]! + from[here + l]! + from[here + r]!)
          + corner * (from[up + l]! + from[up + r]! + from[down + l]! + from[down + r]!);
      }
    }
  }
}

/** The photo with its focus, hand and grain damage; `smaller` and `saves` are done by the canvas afterwards. */
export function damagePixels({ width, height, data }: Pixels, damage: Damage, seed: number): Pixels {
  if (!damage.disk && !damage.smear && !damage.grain) return { width, height, data };
  let planes: Float32Array[] = [0, 1, 2].map((c) => { const plane = new Float32Array(width * height); for (let i = 0; i < plane.length; i += 1) plane[i] = LINEAR[data[i * 4 + c]!]!; return plane; });
  if (damage.disk || damage.smear) { const offsets = spread(damage); planes = planes.map((plane) => blurred(plane, width, height, offsets)); }
  if (damage.grain) addGrain(planes, width, height, damage.grain, seed);
  const out = new Uint8ClampedArray(data.length);
  for (let i = 0; i < width * height; i += 1) {
    for (let c = 0; c < 3; c += 1) out[i * 4 + c] = ENCODED[Math.round(Math.min(1, Math.max(0, planes[c]![i]!)) * STEPS)]!;
    out[i * 4 + 3] = 255;
  }
  return { width, height, data: out };
}
