import type { HairStroke } from '@/lib/selection/hairBand';
import { cutOut } from './patch';
import type { HandPorts } from './play';
import { cornersOf, rectAround, type HandCover } from './shape';
import { evenPoints, type HandPhoto, type HandPoint } from './snapPath';

/** Along hair at least this share of the pixels beside an outline belongs to the other side of it: ground seen between the strands, and strands on the ground. */
const LOOSE = 0.1;

/**
 * Along hair, fur and grass no line is the edge. The same cover, read strand by strand `reach` pixels to both sides of its
 * outlines, as Refine Edge's hair brush does under a hand: only where the outline does run through hair, for a sleeve has
 * a plain edge.
 */
export async function withHair(
  photo: HandPhoto,
  { rect, data }: HandCover,
  lines: readonly (readonly HandPoint[])[],
  reach: number,
  refine?: HandPorts['hair'],
  signal: AbortSignal = new AbortController().signal,
): Promise<HandCover> {
  // Colors of hair and ground are looked for this far beyond the brush.
  const wide = rectAround(cornersOf(rect), Math.ceil(reach * 3.5), photo)!, marks = new Float32Array(wide.w * wide.h), seen = cutOut(photo, wide), step = Math.max(1, reach / 6);
  for (let y = 0; y < rect.h; y += 1) marks.set(data.subarray(y * rect.w, (y + 1) * rect.w), (y + rect.y - wide.y) * wide.w + rect.x - wide.x);
  const strokes = lines.flatMap((line): HairStroke[] => {
    const points = evenPoints(line, step, true).map((p) => ({ x: p.x - wide.x, y: p.y - wide.y })), n = points.length, at = (i: number) => points[(i + n) % n]!;
    /** The pixels between `from` and `to` steps to one side of a point, those that lie on that side of the outline. */
    const strip = (i: number, side: 1 | -1, from: number, to: number): number[] => {
      const p = points[i]!, a = at(i - 3), b = at(i + 3), long = Math.hypot(b.x - a.x, b.y - a.y) || 1, tx = (b.x - a.x) / long, ty = (b.y - a.y) / long, found: number[] = [];
      for (let u = from; u <= to; u += 0.35) for (let v = -1.5; v <= 1.5; v += 0.5) {
        const x = Math.floor(p.x + (ty * u * side + tx * v) * step), y = Math.floor(p.y + (-tx * u * side + ty * v) * step), k = y * wide.w + x;
        if (x >= 0 && y >= 0 && x < wide.w && y < wide.h && (marks[k]! >= 0.5) === (side < 0)) found.push(k * 4);
      }
      return found;
    };
    const mean = (pixels: readonly number[]) => [0, 1, 2].map((c) => pixels.reduce((sum, k) => sum + seen[k + c]!, 0) / Math.max(1, pixels.length));
    const loose = points.map((_, i) => {
      const thing = strip(i, -1, 7, 12), ground = strip(i, 1, 7, 12), t = mean(thing), g = mean(ground), way = t.map((v, c) => v - g[c]!), long = way.reduce((sum, v) => sum + v * v, 0);
      if (thing.length < 8 || ground.length < 8 || long < 400) return 0;
      const lies = (k: number) => way.reduce((sum, v, c) => sum + v * (seen[k + c]! - g[c]!), 0) / long, share = (pixels: readonly number[], other: (v: number) => boolean) => pixels.filter((k) => other(lies(k))).length / Math.max(1, pixels.length);
      return share(strip(i, -1, 1, 6), (v) => v < 0.35) + share(strip(i, 1, 1, 6), (v) => v > 0.5);
    });
    // One lock on a shoulder makes no hair of cloth: what counts is the outline round about.
    const hairy = loose.map((_, i) => { let sum = 0; for (let k = -6; k <= 6; k += 1) sum += loose[(i + k + n * 6) % n]!; return sum / 13 > LOOSE; }), runs: HairStroke[] = [];
    for (let i = 0; i < n; i += 1) if (hairy[i]) { const run: number[] = []; for (; i < n && hairy[i]; i += 1) run.push(points[i]!.x, points[i]!.y); runs.push({ points: run, size: reach * 2, take: false }); }
    return runs;
  });
  const refined = strokes.length && refine ? await refine(marks, wide.w, wide.h, { width: wide.w, height: wide.h, data: seen }, strokes, signal) : null;
  return { rect: wide, data: refined ?? marks };
}
