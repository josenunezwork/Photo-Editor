/** Finds the straight edge of a thing near a line that was only read off a small picture. */
import type { Picture } from './pictures';
import type { Corner, Segment } from './straight';

/** On so many samples along the line, and so many pixels across on each side of it. */
const ALONG = 48, BESIDE = 3, PARTS = 6;
/** Step of color, 0 to 255, below which there is no edge. */
const LEAST = 5;
/** A step like this is plain to see: of several edges the near one counts, not the hardest. */
const PLAIN = 12;
/** Two lines whose ends lie closer than this, together, are one edge. */
const APART = 12;

interface Found { readonly line: Segment; readonly step: number; readonly score: number }

/**
 * Each end moves by itself up to `reach`. The steps of all samples are summed with their direction, so the grain of a carpet or of
 * cardboard cancels out and an edge does not. `pixel`: how far apart two tries lie.
 */
function search({ data, height, width }: Picture, a: Corner, b: Corner, reach: number, pixel: number, most = 1): readonly Found[] {
  const long = Math.hypot(b[0] - a[0], b[1] - a[1]), tries = Math.max(1, Math.round(reach / pixel)), wide = tries + BESIDE;
  if (long < 8) return [];
  const nx = -(b[1] - a[1]) / long, ny = (b[0] - a[0]) / long, across = wide * 2 + 1, sums = new Float64Array(ALONG * (across + 1) * 3), steps = new Float64Array(ALONG * (tries * 2 + 1) * 3);
  for (let n = 0; n < ALONG; n += 1) {
    const t = 0.04 + 0.92 * n / (ALONG - 1), x = a[0] + (b[0] - a[0]) * t, y = a[1] + (b[1] - a[1]) * t;
    for (let o = 0; o < across; o += 1) {
      const px = Math.min(width - 1, Math.max(0, Math.round(x + nx * (o - wide) * pixel - 0.5))), py = Math.min(height - 1, Math.max(0, Math.round(y + ny * (o - wide) * pixel - 0.5))), at = (n * (across + 1) + o) * 3;
      for (let c = 0; c < 3; c += 1) sums[at + 3 + c] = sums[at + c]! + data[(py * width + px) * 4 + c]!;
    }
    for (let o = 0; o <= tries * 2; o += 1) for (let c = 0; c < 3; c += 1) {
      const middle = o + BESIDE, between = (from: number, to: number): number => sums[(n * (across + 1) + to) * 3 + c]! - sums[(n * (across + 1) + from) * 3 + c]!;
      steps[(n * (tries * 2 + 1) + o) * 3 + c] = (between(middle + 1, middle + 1 + BESIDE) - between(middle - BESIDE, middle)) / BESIDE;
    }
  }
  const size = tries * 2 + 1, scores = new Float64Array(size * size), founds = new Float64Array(size * size), sum = new Float64Array(PARTS * 3);
  for (let one = 0; one <= tries * 2; one += 1) for (let other = 0; other <= tries * 2; other += 1) {
    sum.fill(0);
    for (let n = 0; n < ALONG; n += 1) { const at = (n * size + Math.round(one + (other - one) * n / (ALONG - 1))) * 3, part = Math.floor(n * PARTS / ALONG) * 3; for (let c = 0; c < 3; c += 1) sum[part + c]! += steps[at + c]!; }
    let r = 0, g = 0, blue = 0;
    for (let part = 0; part < PARTS * 3; part += 3) { r += sum[part]!; g += sum[part + 1]!; blue += sum[part + 2]!; }
    const all = Math.hypot(r, g, blue);
    // Another line that this one only crosses is hard in one part and nothing in the others. One part may be hidden.
    let least = Infinity, second = Infinity;
    for (let part = 0; part < PARTS * 3; part += 3) { const value = all && (sum[part]! * r + sum[part + 1]! * g + sum[part + 2]! * blue) / all * PARTS / ALONG; if (value < least) { second = least; least = value; } else if (value < second) second = value; }
    const found = Math.max(0, second), off = (Math.abs(one - tries) + Math.abs(other - tries)) / 2 / tries, score = found / (found + PLAIN) * Math.exp(-((off / 0.6) ** 2));
    scores[one * size + other] = score; founds[one * size + other] = found;
  }
  const all: Found[] = [];
  while (all.length < most) {
    let top = -1;
    scores.forEach((score, at) => { if (founds[at]! >= LEAST && score > (top < 0 ? 0 : scores[top]!)) top = at; });
    if (top < 0) break;
    // The samples stop short of both ends.
    const other = top % size, one = (top - other) / size, slope = (other - one) / 0.92, start = one - tries - slope * 0.04, end = start + slope;
    all.push({ score: scores[top]!, step: founds[top]!, line: [[a[0] + nx * start * pixel, a[1] + ny * start * pixel], [b[0] + nx * end * pixel, b[1] + ny * end * pixel]] });
    for (let m = 0; m < size; m += 1) for (let n = 0; n < size; n += 1) if (Math.abs(m - one) + Math.abs(n - other) < APART) scores[m * size + n] = 0;
  }
  return all;
}

/** What the search needs of a photo: itself, and at 1 / `by` of its size, in which edges are looked for first. */
export interface Edges { readonly photo: Picture; readonly small: Picture; readonly by: number }
const near = ({ by, small }: Edges, a: Corner, b: Corner, reach: number, most: number): readonly Found[] => search(small, [a[0] / by, a[1] / by], [b[0] / by, b[1] / by], reach / by, 1, most);
function sharpened({ by, photo }: Edges, { line }: Found): Segment {
  const [from, to] = line.map(([x, y]): Corner => [x * by, y * by]) as [Corner, Corner];
  return by <= 1 ? [from, to] : search(photo, from, to, by * 2, Math.max(0.5, by / 4))[0]?.line ?? [from, to];
}
export function edgeLine(edges: Edges, a: Corner, b: Corner, reach: number): Segment | null {
  const [found] = near(edges, a, b, reach, 1);
  return found ? sharpened(edges, found) : null;
}

/** The long edges of a face lie nearly parallel in a photo, 3 degrees more or less, and its short ones need not: so opposite ones are chosen together. `across`: how far apart they lie. */
const TILT = 3 * Math.PI / 180, CHOICES = 10, SAME = 0.6, SLIP = 10 * Math.PI / 180;
export function edgePair(edges: Edges, one: Segment, other: Segment, reach: number, across: number): readonly [Segment | null, Segment | null] {
  const all = [one, other].map(([a, b]) => near(edges, a, b, reach, CHOICES)) as [readonly Found[], readonly Found[]], [first, second] = all, slant = ([a, b]: Segment): number => Math.atan2(b[1] - a[1], b[0] - a[0]);
  // Seen from near they run together, and then the corners that were read off do so, too; a little of it is only a slip of the eye.
  const turned = (a: Segment, b: Segment): number => { const turn = slant(a) - slant(b); return turn - Math.PI * Math.round(turn / Math.PI); }, read = turned(one, other), said = Math.abs(read) > SLIP ? read : 0;
  const tilt = TILT * Math.max(1, across / Math.max(1, Math.hypot(one[1][0] - one[0][0], one[1][1] - one[0][1]))) ** 2;
  let most = 0, pair: readonly [Found | undefined, Found | undefined] = [first[0], second[0]];
  for (const a of first) for (const b of second) {
    const turn = turned(a.line, b.line), apart = Math.max(0, turn - Math.max(0, said), Math.min(0, said) - turn), score = a.score * b.score * Math.exp(-((apart / tilt) ** 2));
    if (score > most) { most = score; pair = [a, b]; }
  }
  // Where something hides one of them, a line of that thing finds a weak one beside the clear edge that runs like it. Then only the clearest counts.
  if (pair[0] && pair[1] && (pair[0].score < first[0]!.score * SAME || pair[1].score < second[0]!.score * SAME)) pair = first[0]!.score >= second[0]!.score ? [first[0], undefined] : [undefined, second[0]];
  return [pair[0] ? sharpened(edges, pair[0]) : null, pair[1] ? sharpened(edges, pair[1]) : null];
}
