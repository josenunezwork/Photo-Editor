import type { Raster } from './layerProgramTypes';

const ROUND_BINS = 72;
const ROUND_MIN_RADIUS = 5;
const ROUND_MAX_RADIUS = 42;
const ROUND_MIN_CONTRAST = 16;
/** How far a rim may lie from the fitted circle: under a pixel, less on a small part, where a pixel is a real change of size. */
const roundRimTolerance = (radius: number): number => Math.min(0.75, 0.05 * radius);
/**
 * How far past half round the visible rim must run, as the distance a straight side would leave the circle. Up to half
 * round, a bar pull's end and a half-moon plate show the same rim as a knob.
 */
const ROUND_BEYOND_HALF_PX = 1.5;
/** How far outside the circle the new part's centre may lie: the uncovered piece is often a thin crescent along the rim. */
const ROUND_PART_REACH = 4;
/** Colour levels, per channel, the uncovered face and rim may differ from what the visible part predicts. */
const ROUND_COLOUR_TOLERANCE = 8;
/** The same for the ground around the part, where blending the reply in shifts the photo's own ground by about 10 levels. */
const ROUND_GROUND_TOLERANCE = 12;
/** A surround whose own texture needs more than this many levels of tolerance cannot show that nothing was added to it. */
const ROUND_MAX_SURROUND_TOLERANCE = 16;

/**
 * Whether the new part `pt` (its pixels `partPixels`) is the rest of a round part the source shows beside the mark, and
 * nothing more was drawn around it. The circle is found in the source alone, from more than half of a rim no mark covers. The draft must
 * then carry the same rim, at the same radius and in the same colour step, all the way round; the uncovered face must be
 * the one the visible face predicts; and outside the circle the uncovered ground must be the plain ground the source shows.
 * Every doubt answers false.
 */
export function completesVisibleRound(
  sourceRaster: Raster, draftRaster: Raster, hidden: Uint8Array, pt: readonly [number, number], partPixels: readonly number[],
): boolean {
  const { width, height } = sourceRaster;
  const source = lumaPlane(sourceRaster), draft = lumaPlane(draftRaster);
  const reach = ROUND_MAX_RADIUS;
  const bx = Math.round(pt[0]) - reach, by = Math.round(pt[1]) - reach, side = 2 * reach + 1;
  // Rim pixels vote for the centre lying one radius along their gradient, on either side.
  const rim: { x: number; y: number; ux: number; uy: number }[] = [];
  for (let y = Math.max(1, by - reach); y < Math.min(height - 1, by + side + reach); y++) {
    for (let x = Math.max(1, bx - reach); x < Math.min(width - 1, bx + side + reach); x++) {
      const p = y * width + x;
      if (hidden[p]) continue;
      const gx = source[p + 1]! - source[p - 1]!, gy = source[p + width]! - source[p - width]!;
      const strength = Math.hypot(gx, gy);
      if (strength >= ROUND_MIN_CONTRAST) rim.push({ x, y, ux: gx / strength, uy: gy / strength });
    }
  }
  const at = (plane: Float32Array, x: number, y: number): number => {
    const x0 = Math.floor(x), y0 = Math.floor(y);
    if (x0 < 0 || y0 < 0 || x0 >= width - 1 || y0 >= height - 1) return Number.NaN;
    const fx = x - x0, fy = y - y0, p = y0 * width + x0;
    return (plane[p]! * (1 - fx) + plane[p + 1]! * fx) * (1 - fy) + (plane[p + width]! * (1 - fx) + plane[p + width + 1]! * fx) * fy;
  };
  /** The strongest signed step within 3 px of the radius, and how far from the radius it lies; null when there is none. */
  const step = (plane: Float32Array, cx: number, cy: number, radius: number, bin: number): { rise: number; offset: number } | null => {
    const angle = bin * 2 * Math.PI / ROUND_BINS, ux = Math.cos(angle), uy = Math.sin(angle);
    const rises: number[] = [];
    let best = 0;
    for (let d = -3; d <= 3; d += 0.5) {
      const rise = at(plane, cx + ux * (radius + d + 1), cy + uy * (radius + d + 1)) - at(plane, cx + ux * (radius + d - 1), cy + uy * (radius + d - 1));
      if (Number.isNaN(rise)) return null;
      rises.push(rise);
      if (Math.abs(rise) > Math.abs(best)) best = rise;
    }
    if (Math.abs(best) < ROUND_MIN_CONTRAST) return null;
    let sum = 0, n = 0;
    rises.forEach((rise, i) => { if (rise * best >= 0.9 * best * best) { sum += i * 0.5 - 3; n++; } });
    return { rise: best, offset: sum / n };
  };
  const uncovered = (cx: number, cy: number, radius: number): number[] => {
    const bins: number[] = [];
    for (let bin = 0; bin < ROUND_BINS; bin++) {
      const angle = bin * 2 * Math.PI / ROUND_BINS;
      let covered = false;
      for (let d = -4; d <= 4 && !covered; d++) {
        const x = Math.round(cx + Math.cos(angle) * (radius + d)), y = Math.round(cy + Math.sin(angle) * (radius + d));
        covered = x < 0 || y < 0 || x >= width || y >= height || hidden[y * width + x] !== 0;
      }
      if (!covered) bins.push(bin);
    }
    return bins;
  };
  /**
   * The uncovered face is the one the visible face predicts, in every colour channel: a tone per distance from the centre
   * plus one light slope over the whole face, read from the source only. Differences are averaged over 3 x 3 pixels, so
   * grain passes and a faint added button does not. Written pixels the source does show must keep their colour.
   */
  const sameFace = (cx: number, cy: number, radius: number): boolean => {
    const s4 = sourceRaster.data, d4 = draftRaster.data;
    const rings = Math.ceil(radius) + 1;
    const x0 = Math.max(0, Math.floor(cx - radius)), y0 = Math.max(0, Math.floor(cy - radius));
    const x1 = Math.min(width - 1, Math.ceil(cx + radius)), y1 = Math.min(height - 1, Math.ceil(cy + radius));
    const w = x1 - x0 + 1, h = y1 - y0 + 1;
    const ringOf = new Int16Array(w * h).fill(-1);
    const count = new Float64Array(rings);
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d > radius - 0.5) continue;
      const ring = Math.round(d);
      ringOf[(y - y0) * w + x - x0] = ring;
      if (!hidden[y * width + x]) count[ring]!++;
    }
    const outside = [0, 0, 0], inside = [0, 0, 0];
    let nOutside = 0, nInside = 0;
    for (let bin = 0; bin < ROUND_BINS; bin++) for (const [reachOut, sums] of [[radius + 3, outside], [radius * 0.5, inside]] as const) {
      const angle = bin * 2 * Math.PI / ROUND_BINS;
      const x = Math.round(cx + Math.cos(angle) * reachOut), y = Math.round(cy + Math.sin(angle) * reachOut);
      if (x < 0 || y < 0 || x >= width || y >= height || hidden[y * width + x]) continue;
      for (let c = 0; c < 3; c++) sums[c] = sums[c]! + s4[(y * width + x) * 4 + c]!;
      if (sums === outside) nOutside++; else nInside++;
    }
    // A ring drawn on the surface is a print or a logo, not a part: its inside is the surface itself.
    if (!nOutside || !nInside || Math.max(...outside.map((sum, c) => Math.abs(sum / nOutside - inside[c]! / nInside))) < ROUND_MIN_CONTRAST) return false;
    const off = new Float32Array(w * h).fill(Number.NaN);
    for (let c = 0; c < 3; c++) {
      const tone = new Float64Array(rings);
      let sx = 0, sy = 0;
      for (let pass = 0; pass < 8; pass++) {
        tone.fill(0);
        for (let i = 0; i < off.length; i++) {
          const ring = ringOf[i]!, x = i % w + x0, y = Math.floor(i / w) + y0, p = y * width + x;
          if (ring >= 0 && !hidden[p]) tone[ring] = tone[ring]! + (s4[p * 4 + c]! - sx * (x - cx) - sy * (y - cy)) / count[ring]!;
        }
        let xx = 0, yy = 0, xy = 0, xv = 0, yv = 0;
        for (let i = 0; i < off.length; i++) {
          const ring = ringOf[i]!, x = i % w + x0, y = Math.floor(i / w) + y0, p = y * width + x;
          if (ring < 0 || hidden[p]) continue;
          const v = s4[p * 4 + c]! - tone[ring]!, dx = x - cx, dy = y - cy;
          xx += dx * dx; yy += dy * dy; xy += dx * dy; xv += dx * v; yv += dy * v;
        }
        const det = xx * yy - xy * xy;
        if (det <= 0) return false;
        sx = (xv * yy - yv * xy) / det;
        sy = (yv * xx - xv * xy) / det;
      }
      for (let i = 0; i < off.length; i++) {
        const ring = ringOf[i]!, x = i % w + x0, y = Math.floor(i / w) + y0, p = y * width + x;
        if (ring < 0) continue;
        if (count[ring]! < 3 && hidden[p]) return false; // nothing visible says what this distance looks like
        off[i] = hidden[p] ? d4[p * 4 + c]! - tone[ring]! - sx * (x - cx) - sy * (y - cy) : d4[p * 4 + c]! - s4[p * 4 + c]!;
      }
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        let sum = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const v = off[(y + dy) * w + x + dx]!;
          if (!Number.isNaN(v)) { sum += v; n++; }
        }
        if (n === 9 && Math.abs(sum / 9) > ROUND_COLOUR_TOLERANCE) return false;
      }
    }
    return true;
  };
  /**
   * Outside the circle the reply drew nothing: within three radii (and wherever the new part reaches) uncovered pixels
   * follow a flat slope of colour fitted to the ground the source shows, and shown pixels keep their colour. A lever, a
   * plate or a second part joined to the true one fails here, as does ground too textured to tell.
   */
  const plainGround = (cx: number, cy: number, radius: number): boolean => {
    const s4 = sourceRaster.data, d4 = draftRaster.data;
    let far = Math.max(3 * radius, radius + 40);
    for (const p of partPixels) far = Math.max(far, Math.hypot(p % width - cx, Math.floor(p / width) - cy) + 2);
    const x0 = Math.max(0, Math.floor(cx - far)), y0 = Math.max(0, Math.floor(cy - far));
    const w = Math.min(width - 1, Math.ceil(cx + far)) - x0 + 1, h = Math.min(height - 1, Math.ceil(cy + far)) - y0 + 1;
    const ground = new Uint8Array(w * h);
    for (let i = 0; i < ground.length; i++) {
      const x = i % w + x0, y = Math.floor(i / w) + y0, d = Math.hypot(x - cx, y - cy);
      if (d > radius + 1.5 && d <= far) ground[i] = hidden[y * width + x] ? 2 : 1;
    }
    for (let c = 0; c < 3; c++) {
      // Least squares of colour = m0 + m1 dx + m2 dy over the shown ground.
      const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      for (let i = 0; i < ground.length; i++) {
        if (ground[i] !== 1) continue;
        const x = i % w + x0, y = Math.floor(i / w) + y0, row = [1, (x - cx) / far, (y - cy) / far, s4[(y * width + x) * 4 + c]!];
        for (let a = 0; a < 3; a++) for (let b = 0; b < 4; b++) m[a]![b] = m[a]![b]! + row[a]! * row[b]!;
      }
      const fit = solve3(m);
      if (!fit) return false;
      const shown = new Float32Array(w * h), drawn = new Float32Array(w * h);
      for (let i = 0; i < ground.length; i++) {
        const x = i % w + x0, y = Math.floor(i / w) + y0, at4 = (y * width + x) * 4 + c;
        const level = fit[0] + fit[1] * (x - cx) / far + fit[2] * (y - cy) / far;
        shown[i] = s4[at4]! - level;
        drawn[i] = ground[i] === 2 ? d4[at4]! - level : d4[at4]! - s4[at4]!;
      }
      let square = 0, n = 0, worst = 0;
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        let shownSum = 0, drawnSum = 0, allShown = true, allGround = true;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const i = (y + dy) * w + x + dx;
          if (ground[i] !== 1) allShown = false;
          if (!ground[i]) allGround = false;
          shownSum += shown[i]!;
          drawnSum += drawn[i]!;
        }
        if (allShown) { square += (shownSum / 9) ** 2; n++; }
        if (allGround) worst = Math.max(worst, Math.abs(drawnSum / 9));
      }
      if (n < 200) return false;
      const tolerance = Math.max(ROUND_GROUND_TOLERANCE, 4 * Math.sqrt(square / n));
      if (tolerance > ROUND_MAX_SURROUND_TOLERANCE || worst > tolerance) return false;
    }
    return true;
  };
  /** Refines a voted circle on the rim the source shows, then asks the draft for the same rim all the way round. */
  const closes = (cx: number, cy: number, radius: number): boolean => {
    for (let pass = 0; pass < 3; pass++) {
      const bins = uncovered(cx, cy, radius);
      if (longestRun(bins) * 2 * Math.PI / ROUND_BINS < Math.PI + 2 * Math.acos(radius / (radius + ROUND_BEYOND_HALF_PX))) return false;
      // Least squares of offset = dr + dx cos + dy sin.
      const m = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      let shown = 0, on = 0, contrast = 0;
      for (const bin of bins) {
        const found = step(source, cx, cy, radius, bin);
        if (!found) continue;
        shown++;
        contrast += found.rise;
        if (Math.abs(found.offset) <= roundRimTolerance(radius)) on++;
        const angle = bin * 2 * Math.PI / ROUND_BINS, row = [1, Math.cos(angle), Math.sin(angle), found.offset];
        for (let i = 0; i < 3; i++) for (let j = 0; j < 4; j++) m[i]![j] = m[i]![j]! + row[i]! * row[j]!;
      }
      if (shown < 0.7 * bins.length) return false;
      if (pass === 2) {
        const mean = contrast / shown;
        if (on < 0.9 * bins.length || Math.abs(mean) < ROUND_MIN_CONTRAST) return false;
        let closed = 0;
        for (let bin = 0; bin < ROUND_BINS; bin++) {
          const found = step(draft, cx, cy, radius, bin);
          if (found && Math.abs(found.offset) <= roundRimTolerance(radius) && found.rise * mean >= 0.5 * mean * mean) closed++;
        }
        return closed >= 0.95 * ROUND_BINS && sameFace(cx, cy, radius) && plainGround(cx, cy, radius);
      }
      const shift = solve3(m);
      if (!shift) return false;
      radius += shift[0];
      cx += shift[1];
      cy += shift[2];
      if (radius < ROUND_MIN_RADIUS || radius > ROUND_MAX_RADIUS || Math.hypot(cx - pt[0], cy - pt[1]) > radius + ROUND_PART_REACH) return false;
    }
    return false;
  };
  const votes = new Uint16Array(side * side);
  for (let radius = ROUND_MAX_RADIUS; radius >= ROUND_MIN_RADIUS; radius--) {
    votes.fill(0);
    for (const { x, y, ux, uy } of rim) for (const sign of [-1, 1]) {
      const cx = Math.round(x + sign * ux * radius) - bx, cy = Math.round(y + sign * uy * radius) - by;
      if (cx >= 1 && cy >= 1 && cx < side - 1 && cy < side - 1) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) votes[(cy + dy) * side + cx + dx]!++;
      }
    }
    let top = 0;
    for (let v = 1; v < votes.length; v++) if (votes[v]! > votes[top]!) top = v;
    if (votes[top]! >= radius && closes(top % side + bx, Math.floor(top / side) + by, radius)) return true;
  }
  return false;
}

/** Solves three equations given as rows of three factors and a value; null when they do not fix an answer. */
function solve3(m: number[][]): readonly [number, number, number] | null {
  for (let i = 0; i < 3; i++) {
    if (Math.abs(m[i]![i]!) < 1e-6) return null;
    for (let k = 0; k < 3; k++) {
      if (k === i) continue;
      const f = m[k]![i]! / m[i]![i]!;
      for (let j = i; j < 4; j++) m[k]![j] = m[k]![j]! - f * m[i]![j]!;
    }
  }
  return [m[0]![3]! / m[0]![0]!, m[1]![3]! / m[1]![1]!, m[2]![3]! / m[2]![2]!];
}

/** Longest unbroken run of rim directions, going round. */
function longestRun(bins: readonly number[]): number {
  if (bins.length === ROUND_BINS) return ROUND_BINS;
  const shown = new Set(bins);
  let best = 0;
  for (const bin of bins) {
    if (shown.has((bin + ROUND_BINS - 1) % ROUND_BINS)) continue;
    let run = 1;
    while (shown.has((bin + run) % ROUND_BINS)) run++;
    best = Math.max(best, run);
  }
  return best;
}

function lumaPlane({ data, width, height }: Raster): Float32Array {
  return Float32Array.from({ length: width * height }, (_, p) => 0.2126 * data[p * 4]! + 0.7152 * data[p * 4 + 1]! + 0.0722 * data[p * 4 + 2]!);
}
