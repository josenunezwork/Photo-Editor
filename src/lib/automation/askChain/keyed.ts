/** A mask from an image model: it makes everything around a thing one flat color, and where that color is, the thing is not. The pixels stay those of the photo. */
import { patches } from './ground';
import { stepsTo } from './maskReport';
import type { Pixels } from './types';

export type Key = 'green' | 'magenta';
export const KEYS: Readonly<Record<Key, string>> = { green: '#00FF00', magenta: '#FF00FF' };
/** How much of the key's color a pixel has: 0 to 255. */
const keyed = (key: Key, r: number, g: number, b: number): number => Math.max(0, key === 'green' ? g - Math.max(r, b) : Math.min(r, b) - g);
/** From here on it is the thing, and from here on the ground. */
const THING = 45, GROUND = 125;
/** So far the picture may lie off the photo, and so much its light may differ where the thing is. */
const REACH = 7, MOST_OFF = 26;

/** The color of which the photo has the least. */
export function keyFor({ data }: Pixels): Key {
  let green = 0, magenta = 0;
  for (let i = 0; i < data.length; i += 28) { if (keyed('green', data[i]!, data[i + 1]!, data[i + 2]!) > 30) green += 1; if (keyed('magenta', data[i]!, data[i + 1]!, data[i + 2]!) > 30) magenta += 1; }
  return green > magenta * 1.5 ? 'magenta' : 'green';
}

/** The thing in the size of `photo`, 0 to 255; `null` when hardly anything was cleared, or nearly all, or the thing lies elsewhere or is another one. `patch`: clear where the model changed nothing. */
export function coverFrom(photo: Pixels, patch: Pixels, key: Key): Uint8Array | null {
  const { height, width } = photo, size = width * height, raw = new Uint8Array(size);
  for (let p = 0; p < size; p += 1) { const at = p * 4, by = patch.data[at + 3]! < 16 ? 0 : keyed(key, patch.data[at]!, patch.data[at + 1]!, patch.data[at + 2]!); raw[p] = Math.round(255 * Math.min(1, Math.max(0, (GROUND - by) / (GROUND - THING)))); }
  // A shine of the color on metal is no opening: those are wholly of it.
  const far = stepsTo((p) => raw[p] === 0, width, height, 5);
  for (let p = 0; p < size; p += 1) if (far[p]! > 3) raw[p] = 255;
  const { at, count } = patches(raw, width), sizes = new Uint32Array(count + 1);
  at.forEach((n) => { sizes[n]! += 1; });
  let all = 0;
  for (let p = 0; p < size; p += 1) { if (at[p] && sizes[at[p]!]! < size * 0.0002) raw[p] = 0; if (raw[p]! >= 128) all += 1; }
  if (all < size * 0.002 || all > size * 0.97) return null;
  // Where it lies: over all small shifts, the one with which its light is that of the photo.
  const light = ({ data }: Pixels, p: number): number => data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11, deep = stepsTo((p) => raw[p]! < 250, width, height, 4), some: number[] = [];
  // Every third point, and all of them where the thing is small.
  for (const step of [3, 1]) if (some.length < 2000) { some.length = 0; for (let y = REACH; y < height - REACH; y += step) for (let x = REACH; x < width - REACH; x += step) { const p = y * width + x; if (deep[p]! > 2 && patch.data[p * 4 + 3]! >= 16) some.push(p); } }
  let dx = 0, dy = 0, least = Infinity;
  // Where nothing was changed under the thing, it is the photo's own and lies right.
  if (some.length > 400) {
    const every = Math.max(1, Math.floor(some.length / 20_000)), few = some.filter((_, n) => n % every === 0), mean = few.reduce((sum, p) => sum + light(patch, p), 0) / few.length;
    for (let v = -REACH; v <= REACH; v += 1) for (let u = -REACH; u <= REACH; u += 1) {
      let there = 0, off = 0;
      for (const p of few) there += light(photo, p + v * width + u);
      there /= few.length;
      for (const p of few) off += Math.abs(light(photo, p + v * width + u) - there - light(patch, p) + mean);
      off = off / few.length + (Math.abs(u) + Math.abs(v)) * 0.02;
      if (off < least) { least = off; dx = u; dy = v; }
    }
    if (least > MOST_OFF) return null;
  }
  if (!dx && !dy) return raw;
  const out = new Uint8Array(size);
  for (let y = Math.max(0, dy); y < Math.min(height, height + dy); y += 1) for (let x = Math.max(0, dx); x < Math.min(width, width + dx); x += 1) out[y * width + x] = raw[(y - dy) * width + x - dx]!;
  return out;
}
