/** Lines of printed words on a small copy: letters are patches of one height that stand in a row, close together. No word is read, and handwriting is not found. */
import type { Box, Picture } from './pictures';
import { patches } from './things';

/** Darker or lighter than what is around by so much, of 255. */
const STANDS_OUT = 26;
/** Letters are so high, in pixels at least and as a share of the picture at most; so many of them stand in a row. */
const LOW = 6, HIGH = 0.14, LETTERS = 5;

export function wordsIn({ data, height, width }: Picture): Box[] {
  const light = new Float32Array(width * height), out: Box[] = [];
  for (let p = 0; p < light.length; p += 1) light[p] = data[p * 4]! * 0.299 + data[p * 4 + 1]! * 0.587 + data[p * 4 + 2]! * 0.114;
  const sums = new Float64Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y += 1) { let line = 0; for (let x = 0; x < width; x += 1) { line += light[y * width + x]!; sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + line; } }
  for (const reach of [10, 32]) for (const sign of [1, -1]) {
    const open = new Uint8Array(light.length);
    for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
      const l = Math.max(0, x - reach), r = Math.min(width, x + reach + 1), t = Math.max(0, y - reach), b = Math.min(height, y + reach + 1), mean = (sums[b * (width + 1) + r]! - sums[t * (width + 1) + r]! - sums[b * (width + 1) + l]! + sums[t * (width + 1) + l]!) / ((r - l) * (b - t));
      if ((light[y * width + x]! - mean) * sign > STANDS_OUT) open[y * width + x] = 1;
    }
    const { map, sizes } = patches(open, width, height, false), boxes = sizes.map(() => ({ left: width, top: height, right: 0, bottom: 0 }));
    for (let p = 0; p < map.length; p += 1) { const one = boxes[map[p]!]!, x = p % width, y = (p - x) / width; if (!map[p]) continue; if (x < one.left) one.left = x; if (x >= one.right) one.right = x + 1; if (y < one.top) one.top = y; if (y >= one.bottom) one.bottom = y + 1; }
    const letters = boxes.filter((one, n) => { const w = one.right - one.left, h = one.bottom - one.top, full = sizes[n]! / (w * h); return n > 0 && h >= LOW && h <= height * HIGH && w <= h * 1.8 && w >= h * 0.08 && full > 0.15 && full < 0.97; }).sort((a, b) => a.left - b.left), isUsed = new Set<number>();
    for (let n = 0; n < letters.length; n += 1) {
      if (isUsed.has(n)) continue;
      const row = [n];
      let last = letters[n]!;
      for (let m = n + 1; m < letters.length && letters[m]!.left - last.right < (last.bottom - last.top) * 1.3; m += 1) {
        const one = letters[m]!, h = one.bottom - one.top, was = last.bottom - last.top;
        if (!isUsed.has(m) && one.left > last.left && one.left - last.right > -was * 0.3 && h > was * 0.6 && h < was * 1.65 && Math.abs(one.bottom - last.bottom) < Math.min(h, was) * 0.32) { row.push(m); last = one; }
      }
      if (row.length < LETTERS) continue;
      // Beads and stitches stand in rows as well, but all of one shape: letters go apart in their width.
      const wide = row.map((m) => letters[m]!.right - letters[m]!.left).sort((a, b) => a - b), high = row.map((m) => letters[m]!.bottom - letters[m]!.top).sort((a, b) => a - b), spread = (wide[Math.floor(wide.length * 0.85)]! - wide[Math.floor(wide.length * 0.15)]!) / high[high.length >> 1]!;
      if (spread < 0.15) continue;
      row.forEach((m) => isUsed.add(m));
      const all = row.map((m) => letters[m]!);
      out.push({ left: Math.min(...all.map((one) => one.left)), top: Math.min(...all.map((one) => one.top)), right: Math.max(...all.map((one) => one.right)), bottom: Math.max(...all.map((one) => one.bottom)) });
    }
  }
  return out;
}
