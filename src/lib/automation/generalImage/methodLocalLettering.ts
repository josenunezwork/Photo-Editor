import { labelComponents } from '@/lib/marketplace/morphology';

/**
 * Whether a region of a photo carries a line of lettering: a row of small marks of one height standing on one straight
 * baseline, one tone each, and unlike one another. Wood grain, weave, stripes, dots, tiles and stone have edges too, but
 * their marks repeat, run on, or sit on no common line. This separates a printed face from a textured board or mat.
 */
export const LETTERING = Object.freeze({
  /** Glyph height on the 768 px working grid. Smaller print does not resolve into letters. */
  minimumHeight: 8, maximumHeight: 90,
  /** Ink stands this far (8-bit luminance) from the mean of its surroundings, read at each of these radii. */
  minimumContrast: 26, radii: [7, 20] as readonly number[],
  minimumWidth: 0.12, maximumWidth: 1.7,
  /** Neighbours on a line: height ratio, gap as a share of height. */
  heightRatio: 0.6, maximumGap: 0.8,
  /** A baseline may lean this much, and must pass within `baselineError` heights of `baselineShare` of the glyphs. */
  maximumSlope: 0.3, baselineError: 0.09, baselineShare: 0.7,
  minimumGlyphs: 6,
  /** Glyphs whose shapes agree this well (intersection over union on a small grid) are one repeated mark. */
  sameShape: 0.72, minimumShapes: 5, minimumShapeShare: 0.6,
  /**
   * A line that is found again within `repeatReach` px, at this correlation, is a pattern: words are not printed over and
   * over. This catches motifs whose shapes glare or the outline's edge has made to differ.
   */
  maximumRepeat: 0.6, repeatReach: 200, repeatSamples: 240, maximumRepeatChecks: 8,
});

type Glyph = { readonly x: number; readonly y: number; readonly width: number; readonly height: number; readonly id: number };
const CELLS_X = 8, CELLS_Y = 12;

/** Mean of a (2r+1) square about every pixel, clipped at the frame. */
function boxMean(plane: Float32Array, width: number, height: number, radius: number): Float32Array {
  const sums = new Float64Array((width + 1) * (height + 1)), out = new Float32Array(plane.length);
  for (let y = 0; y < height; y++) for (let x = 0, row = 0; x < width; x++) {
    row += plane[y * width + x]!;
    sums[(y + 1) * (width + 1) + x + 1] = sums[y * (width + 1) + x + 1]! + row;
  }
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const x0 = Math.max(0, x - radius), x1 = Math.min(width, x + radius + 1), y0 = Math.max(0, y - radius), y1 = Math.min(height, y + radius + 1);
    out[y * width + x] = (sums[y1 * (width + 1) + x1]! - sums[y0 * (width + 1) + x1]! - sums[y1 * (width + 1) + x0]! + sums[y0 * (width + 1) + x0]!) / ((x1 - x0) * (y1 - y0));
  }
  return out;
}

/** The glyph's ink on a small grid stretched to its box, so shapes compare whatever their size. */
function shapeOf(glyph: Glyph, labels: Int32Array, width: number): Uint8Array {
  const cells = new Uint8Array(CELLS_X * CELLS_Y);
  for (let j = 0; j < CELLS_Y; j++) for (let i = 0; i < CELLS_X; i++) {
    const x = glyph.x + Math.floor((i + 0.5) * glyph.width / CELLS_X), y = glyph.y + Math.floor((j + 0.5) * glyph.height / CELLS_Y);
    cells[j * CELLS_X + i] = labels[y * width + x] === glyph.id ? 1 : 0;
  }
  return cells;
}

function sameShape(a: Glyph, b: Glyph, one: Uint8Array, two: Uint8Array): boolean {
  if (Math.min(a.width * b.height, b.width * a.height) < 0.7 * Math.max(a.width * b.height, b.width * a.height)) return false;
  let both = 0, either = 0;
  for (let i = 0; i < one.length; i++) { if (one[i] && two[i]) both++; if (one[i] || two[i]) either++; }
  return !either || both >= LETTERING.sameShape * either;
}

/** Whether the glyphs of a left-to-right chain read as lettering: one baseline, and shapes that differ. */
function readsAsLettering(chain: readonly Glyph[], labels: Int32Array, width: number): boolean {
  const limits = LETTERING;
  const size = [...chain].map(g => g.height).sort((p, q) => p - q)[chain.length >> 1]!, tolerance = Math.max(1, limits.baselineError * size);
  let standing = 0;
  for (let i = 0; i < chain.length; i++) for (let k = i + 1; k < chain.length; k++) {
    const a = chain[i]!, b = chain[k]!, ax = a.x + a.width / 2, slope = (b.y + b.height - a.y - a.height) / (b.x + b.width / 2 - ax);
    if (Math.abs(slope) > limits.maximumSlope) continue;
    let on = 0;
    for (const g of chain) if (Math.abs(g.y + g.height - a.y - a.height - slope * (g.x + g.width / 2 - ax)) <= tolerance) on++;
    standing = Math.max(standing, on);
  }
  if (standing < limits.minimumGlyphs - 1 || standing < limits.baselineShare * chain.length) return false;
  const kinds: { glyph: Glyph; shape: Uint8Array }[] = [];
  for (const glyph of chain) {
    const shape = shapeOf(glyph, labels, width);
    if (!kinds.some(kind => sameShape(kind.glyph, glyph, kind.shape, shape))) kinds.push({ glyph, shape });
  }
  return kinds.length >= limits.minimumShapes && kinds.length >= limits.minimumShapeShare * chain.length;
}

/** Best correlation of the line's own patch with any other place near it on the region. */
function repeatOf(chain: readonly Glyph[], plane: Float32Array, region: Uint8Array, width: number, height: number, reach: number): number {
  const { repeatSamples, maximumRepeat } = LETTERING;
  const x0 = Math.min(...chain.map(g => g.x)), x1 = Math.max(...chain.map(g => g.x + g.width)), y0 = Math.min(...chain.map(g => g.y)), y1 = Math.max(...chain.map(g => g.y + g.height));
  const area = (x1 - x0) * (y1 - y0), step = Math.max(1, Math.floor(area / repeatSamples)), own = Math.max(3, Math.round(0.6 * (y1 - y0)));
  // A step sharing a factor with the patch width would sample only a few columns.
  const xs: number[] = [], ys: number[] = [];
  for (let k = 0, row = 0; k < area; k += step, row++) { const at = (k + row * 7 % step) % area; xs.push(x0 + at % (x1 - x0)); ys.push(y0 + Math.floor(at / (x1 - x0))); }
  const n = xs.length;
  let mean = 0, power = 0;
  for (let k = 0; k < n; k++) mean += plane[ys[k]! * width + xs[k]!]! / n;
  const patch = xs.map((x, k) => { const v = plane[ys[k]! * width + x]! - mean; power += v * v; return v; });
  let best = 0;
  for (let dy = -Math.min(reach, y0); dy <= Math.min(reach, height - y1); dy++) for (let dx = -Math.min(reach, x0); dx <= Math.min(reach, width - x1); dx++) {
    if (Math.abs(dx) < own && Math.abs(dy) < own) continue;
    if (!region[(y0 + dy) * width + x0 + dx] || !region[(y0 + dy) * width + x1 - 1 + dx] || !region[(y1 - 1 + dy) * width + x0 + dx] || !region[(y1 - 1 + dy) * width + x1 - 1 + dx]) continue;
    let sum = 0, squares = 0, cross = 0;
    for (let k = 0; k < n; k++) { const v = plane[(ys[k]! + dy) * width + xs[k]! + dx]!; sum += v; squares += v * v; cross += v * patch[k]!; }
    const spread = squares - sum * sum / n;
    if (spread > 0 && power > 0) best = Math.max(best, cross / Math.sqrt(spread * power));
    if (best > maximumRepeat) return best;
  }
  return best;
}

/** Reads the pixels where `region` is set, and only marks lying wholly inside it. */
export function carriesLettering(working: { readonly width: number; readonly height: number; readonly data: Uint8Array }, region: Uint8Array): boolean {
  const { width, height, data } = working, limits = LETTERING, unit = Math.max(width, height) / 768;
  const tone = new Float32Array(width * height);
  for (let i = 0; i < tone.length; i++) tone[i] = 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!;
  let checks = 0;
  for (const radius of limits.radii) {
    const mean = boxMean(tone, width, height, Math.max(2, Math.round(radius * unit)));
    for (const sign of [-1, 1]) {
      const ink = new Uint8Array(tone.length);
      for (let i = 0; i < ink.length; i++) if ((tone[i]! - mean[i]!) * sign >= limits.minimumContrast) ink[i] = 1;
      const { labels, components } = labelComponents(ink, width, height, 8);
      const cut = new Uint8Array(components.length + 1);
      for (let i = 0; i < ink.length; i++) if (!region[i]) cut[labels[i]!] = 1;
      const glyphs: Glyph[] = components.filter(({ id, box, touchesFrame }) => !cut[id] && !touchesFrame
        && box.height >= limits.minimumHeight * unit && box.height <= limits.maximumHeight * unit
        && box.width >= limits.minimumWidth * box.height && box.width <= limits.maximumWidth * box.height)
        .map(({ id, box }) => ({ id, ...box })).sort((a, b) => a.x - b.x);
      const next = glyphs.map((a, i) => {
        let best = -1, gap = Infinity;
        for (let k = i + 1; k < glyphs.length; k++) {
          const b = glyphs[k]!, tall = Math.max(a.height, b.height), between = b.x - a.x - a.width;
          if (b.x - a.x > a.width + limits.maximumGap * tall) break;
          if (Math.min(a.height, b.height) < limits.heightRatio * tall || between < -0.25 * tall || between >= gap || b.x + b.width / 2 <= a.x + a.width / 2) continue;
          if (Math.abs(b.y + b.height - a.y - a.height) > 0.35 * tall) continue;
          best = k; gap = between;
        }
        return best;
      });
      const follows = new Set(next);
      for (let start = 0; start < glyphs.length; start++) {
        if (follows.has(start)) continue;
        const chain: Glyph[] = [];
        for (let at = start; at >= 0; at = next[at]!) chain.push(glyphs[at]!);
        if (chain.length < limits.minimumGlyphs || !readsAsLettering(chain, labels, width)) continue;
        if (repeatOf(chain, tone, region, width, height, Math.round(limits.repeatReach * unit)) <= limits.maximumRepeat) return true;
        if (++checks >= limits.maximumRepeatChecks) return false;
      }
    }
  }
  return false;
}
