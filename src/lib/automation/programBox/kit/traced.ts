/** The writer's own outline, when no finder could cut a thing out: rough points round it, and the photo's colors on both sides of the line say where its edge lies. */
import { seen, type CutThing } from './photoTools';
import { checkedPicture, inRange, type Picture } from './pictures';

/** Of the longer side of the thing: so far from the line its edge may lie, and from so wide a strip both colors are read. */
const OFF = 0.02, LEAST_OFF = 3;
/** From this distance of 255 on two colors are told apart; with less the line itself is the edge. */
const APART = 24;
const MOST_POINTS = 200;

/** Cover of a polygon, by the middle of each pixel. */
function inside(points: readonly (readonly [number, number])[], width: number, height: number): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const at = y + 0.5, cross = points.flatMap(([x, v], n) => { const [u, w] = points[(n + 1) % points.length]!; return (v <= at) === (w <= at) ? [] : [x + (at - v) / (w - v) * (u - x)]; }).sort((a, b) => a - b);
    for (let n = 0; n + 1 < cross.length; n += 2) out.fill(1, y * width + Math.min(width, Math.max(0, Math.round(cross[n]!))), y * width + Math.min(width, Math.max(0, Math.round(cross[n + 1]!))));
  }
  return out;
}
/** Sums of a value over boxes: `sum(x, y, by)` over all within `by` of a pixel. */
function sums(of: Float32Array, width: number, height: number): (x: number, y: number, by: number) => number {
  const row = width + 1, all = new Float64Array(row * (height + 1));
  for (let y = 0; y < height; y += 1) for (let x = 0, line = 0; x < width; x += 1) { line += of[y * width + x]!; all[(y + 1) * row + x + 1] = all[y * row + x + 1]! + line; }
  return (x, y, by) => { const l = Math.max(0, x - by), r = Math.min(width, x + by + 1), t = Math.max(0, y - by) * row, b = Math.min(height, y + by + 1) * row; return all[b + r]! - all[t + r]! - all[b + l]! + all[t + l]!; };
}

export function traced(photo: Picture, name: string, points: unknown): CutThing {
  const place = '`traced(photo, \'the blouse\', [[x, y], [x, y], …])`: ', { data, height: high, left: atX, top: atY, width: wide } = checkedPicture(photo);
  if (typeof name !== 'string' || name.trim().length < 3) throw new Error(`${place}it needs a name for the thing.`);
  if (!Array.isArray(points) || points.length < 3 || points.length > MOST_POINTS || points.some((one) => !Array.isArray(one) || one.length !== 2)) throw new Error(`${place}it needs 3 to ${MOST_POINTS.toString()} points [x, y] round the thing, one after the other, read off the small picture of the photo.`);
  const all = (points as readonly (readonly number[])[]).map((one) => seen(photo, one) as [number, number]), xs = all.map(([x]) => x), ys = all.map(([, y]) => y);
  const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)), off = Math.max(LEAST_OFF, Math.round(inRange(size, 8, 30_000, `${place}the outline`, 'It is too small.') * OFF)), room = off * 4;
  const left = Math.max(0, Math.min(...xs) - room), top = Math.max(0, Math.min(...ys) - room), width = Math.min(wide, Math.max(...xs) + room) - left, height = Math.min(high, Math.max(...ys) + room) - top;
  const mask = inside(all.map(([x, y]) => [x - left, y - top] as const), width, height), full = sums(Float32Array.from(mask), width, height), pixels = new Uint8ClampedArray(width * height * 4);
  // Sure on one side of the line or the other; between them the colors decide.
  const side = new Int8Array(width * height), box = (x: number, y: number): number => (Math.min(width, x + off + 1) - Math.max(0, x - off)) * (Math.min(height, y + off + 1) - Math.max(0, y - off));
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const has = full(x, y, off); side[y * width + x] = has >= box(x, y) ? 1 : has === 0 ? -1 : 0; }
  const meansOf = (which: number): readonly ((x: number, y: number, by: number) => number)[] => [-1, 0, 1, 2].map((c) => sums(Float32Array.from(side, (one, p) => (one === which ? c < 0 ? 1 : data[((Math.floor(p / width) + top) * wide + p % width + left) * 4 + c]! : 0)), width, height)), ins = meansOf(1), outs = meansOf(-1);
  const mean = (from: typeof ins, x: number, y: number): readonly number[] | null => { for (const by of [off * 2, off * 4]) { const count = from[0]!(x, y, by); if (count >= off * 2) return [1, 2, 3].map((c) => from[c]!(x, y, by) / count); } return null; };
  let left0 = width, top0 = height, right0 = 0, bottom0 = 0;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = y * width + x, from = ((y + top) * wide + x + left) * 4, own = [data[from]!, data[from + 1]!, data[from + 2]!];
    let cover = side[p]! > 0 ? 1 : 0, color: readonly number[] = own;
    if (!side[p]) {
      const thing = mean(ins, x, y), ground = mean(outs, x, y), far = thing && ground ? thing.reduce((sum, one, c) => sum + (one - ground[c]!) ** 2, 0) : 0;
      if (!thing || !ground || far < APART ** 2) cover = Math.min(1, Math.max(0, full(x, y, 1) / 9));
      else {
        cover = Math.min(1, Math.max(0, own.reduce((sum, one, c) => sum + (one - ground[c]!) * (thing[c]! - ground[c]!), 0) / far * 1.6 - 0.3));
        // Nothing of the old ground stays in the rim.
        if (cover > 0 && cover < 1) color = own.map((one, c) => Math.min(255, Math.max(0, (one - (1 - cover) * ground[c]!) / Math.max(cover, 0.25))));
      }
    }
    if (cover <= 0.02) continue;
    pixels.set([color[0]!, color[1]!, color[2]!, cover * 255], p * 4);
    left0 = Math.min(left0, x); right0 = Math.max(right0, x + 1); top0 = Math.min(top0, y); bottom0 = Math.max(bottom0, y + 1);
  }
  if (right0 <= left0) throw new Error(`${place}nothing lies inside that outline.`);
  const out = new Uint8ClampedArray((right0 - left0) * (bottom0 - top0) * 4);
  for (let y = top0; y < bottom0; y += 1) out.set(pixels.subarray((y * width + left0) * 4, (y * width + right0) * 4), (y - top0) * (right0 - left0) * 4);
  const cutOff = [...(left + left0 <= 0 ? ['left'] : []), ...(top + top0 <= 0 ? ['top'] : []), ...(left + right0 >= wide ? ['right'] : []), ...(top + bottom0 >= high ? ['bottom'] : [])];
  return { width: right0 - left0, height: bottom0 - top0, left: left + left0 + (atX || 0), top: top + top0 + (atY || 0), data: out, name: name.trim().slice(0, 60), foot: top + bottom0 + (atY || 0), cutOff };
}
