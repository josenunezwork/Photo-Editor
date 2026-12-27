import type { CableFind, CableImage, CablePoint } from './findCables';

/** Farther out than half the widest cable, and close enough to be the same ground. */
const FAR = [16, 19, 22, 25] as const;
const OUT = 14;

const medianOf = (list: number[]): number => { list.sort((a, b) => a - b); return list[list.length >> 1] ?? 0; };

/**
 * Where a found cable ends on both sides. A pale round cable on a pale wall shows as two thin shaded lines with a middle
 * as light as the wall, so the finder may take the middle for all of it. And its line may run a little beside the cable.
 * Either way a thin line would stay behind. Everything that differs from the wall farther out belongs to the cable.
 */
export function withWholeSides(image: CableImage, find: CableFind): CableFind {
  const { points } = find, { width, height, data } = image, inGap = gapTest(find);
  /** How far each point across the line is from the wall on its own side; one row a point of the line, none where it is hidden or at the border. */
  const rows = points.map((p, i): Float32Array | null => {
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1, tx = (b.x - a.x) / l, ty = (b.y - a.y) / l;
    if (inGap(i)) return null;
    const at = (d: number, c: number): number => {
      let sum = 0;
      for (let k = -2; k <= 2; k += 2) {
        const x = Math.round(p.x - ty * d + tx * k), y = Math.round(p.y + tx * d + ty * k);
        if (x < 0 || y < 0 || x >= width || y >= height) return NaN;
        sum += data[(y * width + x) * 4 + c]! / 3;
      }
      return sum;
    };
    const row = new Float32Array(2 * OUT + 1);
    for (let c = 0; c < 3; c += 1) {
      const left = medianOf(FAR.map((d) => at(-d, c))), right = medianOf(FAR.map((d) => at(d, c)));
      for (let d = -OUT; d <= OUT; d += 1) { const t = Math.min(1, Math.max(0, 0.5 + d / OUT)); row[d + OUT] = row[d + OUT]! + Math.abs(at(d, c) - left * (1 - t) - right * t) / 3; }
    }
    return row.every(Number.isFinite) ? row : null;
  });
  const seen = rows.filter((row) => row !== null);
  if (seen.length < 6) return find;
  // Together the points tell cable from wall: a mark on the wall is at one of them, the cable's side at most.
  const usual = Float32Array.from({ length: 2 * OUT + 1 }, (_, k) => medianOf(seen.map((row) => row[k]!))), whole = sidesOf(usual);
  if (!whole) return find;
  const wide = whole[1] - whole[0], middle = (whole[0] + whole[1]) / 2;
  const beside = rows.map((row) => { const here = row && sidesOf(row); return here && Math.abs(here[1] - here[0] - wide) < Math.max(2, 0.25 * wide) ? (here[0] + here[1]) / 2 : null; });
  const moved = points.map((p, i): CablePoint => {
    const near = beside.slice(Math.max(0, i - 2), i + 3).filter((v) => v !== null), by = near.length > 1 ? medianOf(near) : middle;
    const a = points[Math.max(0, i - 1)]!, b = points[Math.min(points.length - 1, i + 1)]!, l = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    return { x: Math.min(width - 1, Math.max(0, p.x - ((b.y - a.y) / l) * by)), y: Math.min(height - 1, Math.max(0, p.y + ((b.x - a.x) / l) * by)) };
  });
  const rounded = Math.round(Math.max(find.width, wide) * 10) / 10;
  return { ...find, points: moved, width: rounded, widths: moved.map(() => rounded) };
}

/** Where the cable ends on both sides, between pixels. Null when that is not before the place where the wall is measured. */
function sidesOf(row: Float32Array): readonly [number, number] | null {
  const top = Math.max(...row), bar = Math.max(5, 0.4 * top), last = 2 * OUT;
  if (top < 10) return null;
  let lo = OUT, hi = OUT;
  if (row[OUT]! >= bar) {
    // The line is on the cable, and only what is joined to it is that cable: a second wire may hang close by.
    while (lo > 0 && row[lo]! >= bar) lo -= 1;
    while (hi < last && row[hi]! >= bar) hi += 1;
    if (row[lo]! >= bar || row[hi]! >= bar) return null;
  } else {
    // Its middle is as light as the wall, or the line runs beside it.
    if (row[0]! >= bar || row[last]! >= bar) return null;
    lo = 0; hi = last;
    while (row[lo + 1]! < bar) lo += 1;
    while (row[hi - 1]! < bar) hi -= 1;
  }
  return [lo + (bar - row[lo]!) / (row[lo + 1]! - row[lo]!) - OUT, hi - (bar - row[hi]!) / (row[hi - 1]! - row[hi]!) - OUT];
}

function gapTest({ points, gaps }: CableFind): (index: number) => boolean {
  if (!gaps?.length) return () => false;
  let run = 0;
  const along = points.map((p, i) => { const q = points[i - 1] ?? p; run += Math.hypot(p.x - q.x, p.y - q.y); return run; });
  return (i) => gaps.some(([a, b]) => along[i]! >= a - 4 && along[i]! <= b + 4);
}
