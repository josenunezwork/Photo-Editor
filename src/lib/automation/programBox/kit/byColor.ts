/** A photo has far fewer colors than pixels: what was reckoned of one is remembered. For whatever depends on the color of a pixel alone, never on its place. */

const MOST_SLOTS = 20, LEAST_SLOTS = 10;
const slotsFor = (pixels: number): number => Math.min(MOST_SLOTS, Math.max(LEAST_SLOTS, Math.ceil(Math.log2(Math.max(1, pixels)))));

/** Every pixel that is not clear in a new color; its cover stays. `paint` writes red, green and blue, 0 to 255, into `into`. */
export function changedColors(data: Uint8ClampedArray, paint: (r: number, g: number, b: number, into: Float64Array) => void): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(data.length), bits = slotsFor(data.length >> 2), by = 32 - bits, known = new Uint32Array(1 << bits), made = new Uint8ClampedArray(4 << bits), into = new Float64Array(3);
  for (let at = 0; at < data.length; at += 4) {
    const alpha = data[at + 3]!;
    if (alpha === 0) continue;
    const r = data[at]!, g = data[at + 1]!, b = data[at + 2]!, color = ((r << 16) | (g << 8) | b) + 1, slot = Math.imul(color, 0x9e3779b1) >>> by, from = slot * 4;
    if (known[slot] !== color) {
      paint(r, g, b, into);
      known[slot] = color; made[from] = into[0]!; made[from + 1] = into[1]!; made[from + 2] = into[2]!;
    }
    out[at] = made[from]!; out[at + 1] = made[from + 1]!; out[at + 2] = made[from + 2]!; out[at + 3] = alpha;
  }
  return out;
}

/** Three numbers for each color. `at` gives the place in `values` where the three stand until it is asked again. */
export interface ColorTable { readonly values: Float64Array; readonly at: (r: number, g: number, b: number) => number }
export function colorTable(pixels: number, reckon: (r: number, g: number, b: number) => readonly [number, number, number]): ColorTable {
  const bits = Math.min(18, slotsFor(pixels)), by = 32 - bits, known = new Uint32Array(1 << bits), values = new Float64Array(3 << bits);
  return { values, at: (r, g, b) => {
    const color = ((r << 16) | (g << 8) | b) + 1, slot = Math.imul(color, 0x9e3779b1) >>> by, at = slot * 3;
    if (known[slot] !== color) { const [x, y, z] = reckon(r, g, b); known[slot] = color; values[at] = x; values[at + 1] = y; values[at + 2] = z; }
    return at;
  } };
}

/**
 * The byte that `shown` gives of a value from 0 to 1, without reckoning it each time: where each byte begins is looked for once.
 * `shown` rises with the value, and its result is rounded as a picture rounds it.
 */
export function byteOf(shown: (value: number) => number): (value: number) => number {
  const STEPS = 4096, one = new Uint8ClampedArray(1), exact = (value: number): number => { one[0] = shown(value); return one[0]!; }, begins = new Float64Array(257).fill(Infinity), first = new Uint8Array(STEPS + 1);
  for (let byte = 1; byte < 256; byte += 1) {
    if (exact(1) < byte) break;
    let low = 0, high = 1;
    for (let half = (low + high) / 2; half > low && half < high; half = (low + high) / 2) if (exact(half) >= byte) high = half; else low = half;
    begins[byte] = high;
  }
  for (let step = 0, byte = exact(0); step <= STEPS; step += 1) { while (step / STEPS >= begins[byte + 1]!) byte += 1; first[step] = byte; }
  return (value) => {
    if (!(value > 0)) return first[0]!;
    if (value >= 1) return first[STEPS]!;
    let byte = first[Math.floor(value * STEPS)]!;
    while (value >= begins[byte + 1]!) byte += 1;
    return byte;
  };
}

/** The middle one of a list by size, as sorting would find it; the list is left in another order. */
export function middleOf(list: Float64Array): number {
  const wanted = list.length >> 1;
  let low = 0, high = list.length - 1;
  while (low < high) {
    const pivot = list[(low + high) >> 1]!;
    let i = low, j = high;
    while (i <= j) {
      while (list[i]! < pivot) i += 1;
      while (list[j]! > pivot) j -= 1;
      if (i <= j) { const one = list[i]!; list[i] = list[j]!; list[j] = one; i += 1; j -= 1; }
    }
    if (wanted <= j) high = j; else if (wanted >= i) low = i; else break;
  }
  return list[wanted] ?? 0;
}
