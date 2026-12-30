/**
 * Connected parts of a mask, and masks made of them, for photos of 24 megapixels and more: a cut goes over the whole photo
 * some twenty times. `labelComponents` gives label for label what the one in `pixelOps` gives (that file is pinned by the
 * methods on this device, so it stays as it is), by runs of a row instead of pixel by pixel.
 */
import type { LabelledMask, MaskComponent } from '@/lib/pixelOps/connectedComponents';

/** Shorter than this a loop is quicker than `fill`. */
const SHORT = 24;

export function labelComponents(mask: Uint8Array, width: number, height: number, connectivity: 4 | 8 = 8): LabelledMask {
  const labels = new Int32Array(mask.length), near = connectivity === 8 ? 1 : 0;
  // From, end and first run of the same part, for each run.
  let runs = new Int32Array(3 * 4096), many = 0;
  const rootOf = (run: number): number => { let at = run; while (runs[at * 3 + 2] !== at) { const up = runs[at * 3 + 2]!; at = runs[at * 3 + 2] = runs[up * 3 + 2]!; } return at; };
  const rows = new Int32Array(height + 1);
  for (let y = 0, above = 0; y < height; y += 1) {
    const first = many, start = y * width, end = start + width;
    rows[y] = first;
    for (let p = start; p < end;) {
      while (p < end && !mask[p]) p += 1;
      if (p === end) break;
      const from = p;
      while (p < end && mask[p]) p += 1;
      if (many * 3 + 3 > runs.length) { const more = new Int32Array(runs.length * 2); more.set(runs); runs = more; }
      runs[many * 3] = from; runs[many * 3 + 1] = p;
      let root = many;
      runs[many * 3 + 2] = many;
      // Runs of the row above that end before this one begins touch none of the later ones either.
      while (above < first && runs[above * 3 + 1]! + width + near <= from) above += 1;
      for (let one = above; one < first && runs[one * 3]! + width < p + near; one += 1) {
        const other = rootOf(one);
        if (other < root) { runs[root * 3 + 2] = other; root = other; } else if (other > root) runs[other * 3 + 2] = root;
      }
      many += 1;
    }
    above = first;
  }
  rows[height] = many;
  const ids = new Int32Array(many), found: { count: number; minX: number; minY: number; maxX: number; maxY: number; touches: boolean }[] = [];
  for (let y = 0; y < height; y += 1) for (let run = rows[y]!; run < rows[y + 1]!; run += 1) {
    const root = rootOf(run), from = runs[run * 3]!, end = runs[run * 3 + 1]!, left = from - y * width, right = end - 1 - y * width;
    // The first run of a part is its root: parts are numbered in the order of their first pixels.
    if (root === run) ids[run] = found.push({ count: 0, minX: left, minY: y, maxX: right, maxY: y, touches: false });
    const id = ids[root]!, part = found[id - 1]!;
    part.count += end - from; part.maxY = y;
    if (left < part.minX) part.minX = left;
    if (right > part.maxX) part.maxX = right;
    if (left === 0 || right === width - 1 || y === 0 || y === height - 1) part.touches = true;
    if (end - from < SHORT) for (let p = from; p < end; p += 1) labels[p] = id; else labels.fill(id, from, end);
  }
  const components = found.map(({ count, maxX, maxY, minX, minY, touches }, at): MaskComponent => ({ id: at + 1, pixels: count, box: { x: minX, y: minY, width: maxX - minX + 1, height: maxY - minY + 1 }, touchesFrame: touches }));
  return { labels, components };
}

/** One where the label is one of these, else zero. */
export function maskOf(labels: Int32Array, ids: Iterable<number>, components: { readonly length: number }): Uint8Array {
  const isOne = new Uint8Array(components.length + 1), out = new Uint8Array(labels.length);
  for (const id of ids) isOne[id] = 1;
  for (let p = 0; p < out.length; p += 1) out[p] = isOne[labels[p]!]!;
  return out;
}
/** One where the cover is at least so much, else zero. */
export function atLeast(cover: Uint8Array, least: number): Uint8Array {
  const out = new Uint8Array(cover.length);
  for (let p = 0; p < out.length; p += 1) out[p] = cover[p]! >= least ? 1 : 0;
  return out;
}
/** One where the cover is less than that, else zero. */
export function below(cover: Uint8Array, most: number): Uint8Array {
  const out = new Uint8Array(cover.length);
  for (let p = 0; p < out.length; p += 1) out[p] = cover[p]! < most ? 1 : 0;
  return out;
}
