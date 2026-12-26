/**
 * Where the sky ends, for the whole width at once, and the clouds above that border.
 *
 * The first pass in `skyMask.ts` grows over smooth color and stops at every edge, so a white cloud on a blue sky
 * stays outside. Here each column gets one border: sky above, land below. The borders of all columns are worked out
 * together, so the edge of a cloud high up cannot win against the real skyline, while a tree or a mast may still
 * stand up into the sky. What looks like cloud above that border then joins the sky.
 */
import { boxBlur, oklabDist } from './skyGuidedFilter';

interface SkyPicture {
  readonly w: number;
  readonly h: number;
  /** Oklab, three values for each pixel. */
  readonly lab: Float32Array;
  /** How restless the close surroundings of a pixel are. */
  readonly tex: Float32Array;
  readonly isPerson: (index: number) => boolean;
}

export interface SkylineInput extends SkyPicture {
  /** 1 where the first pass found sky. Clouds are written into it. */
  readonly sky: Uint8Array;
  /** From this row on, everything in a column is land. */
  readonly landFrom: Int32Array;
  /** 0 as a rule, up to 1 to take less and down to -0.8 to take more. */
  readonly strictDelta: number;
}

const L_BINS = 26;
const AB_BINS = 21;

function colorBin(lab: Float32Array, index: number): number {
  const L = Math.max(0, Math.min(L_BINS - 1, Math.round(lab[index * 3]! / 0.04)));
  const a = Math.max(0, Math.min(AB_BINS - 1, Math.round(lab[index * 3 + 1]! / 0.02) + 10));
  const b = Math.max(0, Math.min(AB_BINS - 1, Math.round(lab[index * 3 + 2]! / 0.02) + 10));
  return (L * AB_BINS + a) * AB_BINS + b;
}

/** The share of each color among some pixels. A pixel counts for the colors right beside its own as well. */
function colorShares(lab: Float32Array, pixels: readonly number[]): Float32Array {
  const bins = new Float32Array(L_BINS * AB_BINS * AB_BINS);
  for (const pixel of pixels) bins[colorBin(lab, pixel)]! += 1 / pixels.length;
  const shares = new Float32Array(bins.length);
  for (let bin = 0; bin < bins.length; bin += 1) {
    if (bins[bin] === 0) continue;
    const L = Math.floor(bin / (AB_BINS * AB_BINS)), a = Math.floor(bin / AB_BINS) % AB_BINS, b = bin % AB_BINS;
    for (let nL = Math.max(0, L - 1); nL <= Math.min(L_BINS - 1, L + 1); nL += 1) {
      for (let na = Math.max(0, a - 1); na <= Math.min(AB_BINS - 1, a + 1); na += 1) {
        for (let nb = Math.max(0, b - 1); nb <= Math.min(AB_BINS - 1, b + 1); nb += 1) {
          shares[(nL * AB_BINS + na) * AB_BINS + nb]! += bins[bin]!;
        }
      }
    }
  }
  return shares;
}

/** How much of their color two groups of pixels have in common, from 0 to 1. */
function commonColor(lab: Float32Array, one: readonly number[], other: readonly number[]): number {
  const first = colorShares(lab, one), second = colorShares(lab, other);
  let sumFirst = 0, sumSecond = 0;
  for (let i = 0; i < first.length; i += 1) { sumFirst += first[i]!; sumSecond += second[i]!; }
  if (sumFirst === 0 || sumSecond === 0) return 1;
  let common = 0;
  for (let i = 0; i < first.length; i += 1) common += Math.min(first[i]! / sumFirst, second[i]! / sumSecond);
  return common;
}

interface StraightLine {
  readonly y: number;
  /** How far each column lies above or below `y`. */
  readonly shift: readonly number[];
  /** The step in color across the line, and how large it is. */
  readonly way: readonly number[];
  readonly size: number;
}

/**
 * The first row of water or plain under a straight horizon, for each column, or null. Pale water can have the color
 * of the pale sky above it. But the step between them runs straight across the photo, level or a little tilted, and
 * the two sides have few colors in common. Clouds have their steps anywhere, with the same colors on both sides.
 */
export function findHorizon(picture: SkyPicture): Int32Array | null {
  const { lab, w, h, isPerson } = picture;
  if (h < 40 || w < 40) return null;
  const columns: number[] = [];
  for (let x = 0; x < w; x += Math.max(1, Math.round(w / 140))) columns.push(x);
  const count = columns.length;

  // The step between the three rows above and the three rows below each border: a hazy horizon takes a few rows.
  const steps = new Float32Array(count * h * 3);
  const sizes = new Float32Array(count * h);
  for (let k = 0; k < count; k += 1) for (let y = 3; y < h - 3; y += 1) {
    const at = (row: number, c: number): number => lab[((y + row) * w + columns[k]!) * 3 + c]!;
    const own = k * h + y;
    for (let c = 0; c < 3; c += 1) {
      steps[own * 3 + c] = (at(0, c) + at(1, c) + at(2, c) - at(-1, c) - at(-2, c) - at(-3, c)) / 3 * (c === 0 ? 1 : 1.45);
    }
    sizes[own] = Math.hypot(steps[own * 3]!, steps[own * 3 + 1]!, steps[own * 3 + 2]!);
  }

  let best: Int32Array | null = null;
  let bestScore = 0;
  const values = new Float32Array(count);
  const middle = new Float32Array(h * 3);
  for (let tilt = -2.5; tilt <= 2.5; tilt += 0.5) {
    const slope = Math.tan(tilt * Math.PI / 180);
    const shift = columns.map((x) => Math.round((x - w / 2) * slope));
    const edge = 3 + Math.ceil(Math.abs(slope) * w / 2);
    // The middle step of all columns: a few trees, masts or people in front do not move it.
    middle.fill(0);
    for (let y = edge; y < h - edge; y += 1) for (let c = 0; c < 3; c += 1) {
      let used = 0;
      for (let k = 0; k < count; k += 1) {
        const row = y + shift[k]!;
        if (isPerson(row * w + columns[k]!)) continue;
        values[used] = steps[(k * h + row) * 3 + c]!;
        used += 1;
      }
      if (used >= count * 0.4) middle[y * 3 + c] = values.subarray(0, used).sort()[used >> 1]!;
    }
    for (let y = Math.max(edge + 4, Math.floor(h * 0.08)); y < Math.min(h - edge - 4, h * 0.8); y += 1) {
      // Only what stands out from the slow change above and below it is a border.
      const way = [0, 1, 2].map((c) => middle[y * 3 + c]! - (middle[(y - 4) * 3 + c]! + middle[(y + 4) * 3 + c]!) / 2);
      const size = Math.hypot(way[0]!, way[1]!, way[2]!);
      if (size < 0.02) continue;
      const line: StraightLine = { y, shift, way, size };
      const sharp = sharpness(line, steps, sizes, h);
      if (size * sharp <= bestScore || !partsSkyFromLand(line, sharp, columns, sizes, picture)) continue;
      bestScore = size * sharp;
      best = Int32Array.from({ length: w }, (_, x) => Math.max(1, Math.min(h - 1, Math.round(y + (x - w / 2) * slope))));
    }
  }
  return best;
}

/** The share of columns whose greatest step close by lies on the line and goes the same way. */
function sharpness({ y, shift, way, size }: StraightLine, steps: Float32Array, sizes: Float32Array, h: number): number {
  let on = 0;
  for (let k = 0; k < shift.length; k += 1) {
    const line = y + shift[k]!;
    let at = -1;
    let greatest = 0;
    for (let row = Math.max(3, line - 6); row <= Math.min(h - 4, line + 6); row += 1) {
      if (sizes[k * h + row]! > greatest) { greatest = sizes[k * h + row]!; at = row; }
    }
    if (at < 0 || Math.abs(at - line) > 1) continue;
    const i = (k * h + at) * 3;
    if ((steps[i]! * way[0]! + steps[i + 1]! * way[1]! + steps[i + 2]! * way[2]!) / size >= greatest * 0.6) on += 1;
  }
  return on / shift.length;
}

function partsSkyFromLand(
  { y, shift, size }: StraightLine,
  sharp: number,
  columns: readonly number[],
  sizes: Float32Array,
  { lab, tex, w, h, isPerson }: SkyPicture,
): boolean {
  const above: number[] = [];
  const below: number[] = [];
  const mean = [0, 0, 0];
  let restless = 0;
  let used = 0;
  for (let k = 0; k < columns.length; k += 1) {
    const x = columns[k]!, row = y + shift[k]!;
    if (isPerson(row * w + x)) continue;
    used += 1;
    for (let c = 0; c < 3; c += 1) mean[c]! += lab[((row - 3) * w + x) * 3 + c]!;
    restless += tex[Math.min(h - 1, row + 7) * w + x]!;
    for (let off = 2; off < 24; off += 1) {
      if (row - 1 - off >= 0) above.push((row - 1 - off) * w + x);
      if (row + off < h) below.push((row + off) * w + x);
    }
  }
  if (used === 0 || commonColor(lab, above, below) - sharp > 0.16) return false;
  // A layer of haze has a straight edge too, but what lies under it is as calm as the sky.
  if (size < 0.05 && restless < used * 0.0055) return false;
  // Where the sky simply goes on beside the step, it is the edge of a roof.
  let goesOn = 0;
  for (let k = 0; k < columns.length; k += 1) {
    const x = columns[k]!, row = y + shift[k]!;
    if (isPerson(row * w + x)) continue;
    const i = ((row - 3) * w + x) * 3;
    const off = Math.hypot(lab[i]! - mean[0]! / used, (lab[i + 1]! - mean[1]! / used) * 1.45, (lab[i + 2]! - mean[2]! / used) * 1.45);
    if (off < 0.1 && Math.max(sizes[k * h + row - 1]!, sizes[k * h + row]!, sizes[k * h + row + 1]!) < 0.009) goesOn += 1;
  }
  return goesOn <= used * 0.08;
}

/**
 * One border for each column, the best for all of them together: `evidence` is above 0 where a pixel speaks for sky
 * and below 0 where it speaks for land. A border costs little on an edge of the photo and much on a smooth place.
 */
function bestSkyline(evidence: Float32Array, lab: Float32Array, w: number, h: number): Int32Array {
  const best = new Float64Array(h + 1);
  const next = new Float64Array(h + 1);
  const from = new Int32Array(w * (h + 1));
  for (let x = 0; x < w; x += 1) {
    if (x > 0) {
      // The border of the column before may move up or down; the way there is cheap along an upright edge.
      const row = x * (h + 1);
      for (let s = 0; s <= h; s += 1) { next[s] = best[s]!; from[row + s] = s; }
      const move = (y: number): number => 0.02 + 0.35 * Math.exp(-oklabDist(lab, y * w + x - 1, y * w + x) / 0.04);
      for (let s = 1; s <= h; s += 1) {
        const cost = next[s - 1]! + move(s - 1);
        if (cost < next[s]!) { next[s] = cost; from[row + s] = from[row + s - 1]!; }
      }
      for (let s = h - 1; s >= 0; s -= 1) {
        const cost = next[s + 1]! + move(s);
        if (cost < next[s]!) { next[s] = cost; from[row + s] = from[row + s + 1]!; }
      }
      for (let s = 0; s <= h; s += 1) best[s] = next[s]!;
    }
    let below = 0;
    for (let y = 0; y < h; y += 1) below += Math.max(0, evidence[y * w + x]!);
    let above = 0;
    for (let s = 0; s <= h; s += 1) {
      const edge = s === 0 || s === h ? 0 : 2 * Math.exp(-oklabDist(lab, (s - 1) * w + x, s * w + x) / 0.03);
      best[s]! += above + below + edge;
      if (s < h) {
        const value = evidence[s * w + x]!;
        if (value > 0) below -= value; else above -= value;
      }
    }
  }
  const line = new Int32Array(w);
  let at = 0;
  for (let s = 1; s <= h; s += 1) if (best[s]! < best[at]!) at = s;
  for (let x = w - 1; x >= 0; x -= 1) {
    line[x] = at;
    if (x > 0) at = from[x * (h + 1) + at]!;
  }
  return line;
}

/** Adds the clouds to `sky`. */
export function joinClouds({ sky, w, h, lab, tex, isPerson, landFrom, strictDelta }: SkylineInput): void {
  const n = w * h;
  const found: number[] = [];
  let sumL = 0;
  let sumB = 0;
  let warmSky = 0;
  for (let i = 0; i < n; i += 1) {
    if (!sky[i]) continue;
    found.push(i);
    sumL += lab[i * 3]!;
    sumB += lab[i * 3 + 2]!;
    if (lab[i * 3 + 2]! > 0.035) warmSky += 1;
  }
  if (found.length === 0) return;

  // Orange and pink clouds belong to a sky that is warm itself; under a blue noon sky such a color is rock or brick.
  const topRows = Math.max(2, Math.round(h * 0.12));
  let warmTop = 0;
  for (let i = 0; i < topRows * w; i += 1) {
    if (!sky[i] && tex[i]! <= 0.014 && lab[i * 3]! >= 0.5 && lab[i * 3 + 2]! > 0.03) warmTop += 1;
  }
  const evening = warmSky >= found.length * 0.1 || warmTop >= topRows * w * 0.08;
  // Between blue sky even the shaded side of a cloud is bright; what is much darker than the blue is rock.
  const darkest = Math.max(0.3, sumL / found.length - (sumB / found.length < -0.045 ? 0.18 : 0.32) * (1 - 0.3 * strictDelta));
  const isCloudColor = (index: number): boolean => {
    const L = lab[index * 3]!, a = lab[index * 3 + 1]!, b = lab[index * 3 + 2]!;
    if (L < darkest) return false;
    const chroma = Math.hypot(a, b);
    // Gray to white, or bluish. A creamy white is still a cloud, a dull brown is not.
    if (chroma <= 0.045 && (b <= 0.012 || L >= 0.75)) return true;
    if (b < 0 && a <= 0.06 && a >= -0.07) return true;
    return evening && a > -0.02 && chroma <= 0.18 && L >= 0.45;
  };

  const lowest: number[] = [];
  for (let i = (h - topRows) * w; i < n; i += 1) if (!sky[i]) lowest.push(i);
  const landColors = colorShares(lab, lowest);
  const skyColors = colorShares(lab, found);
  const usual = (shares: Float32Array, index: number): number => Math.min(1, shares[colorBin(lab, index)]! / 0.02);

  // Water that mirrors the sky looks like cloud, but a band of land lies between: only what the sky reaches counts.
  const around = Math.max(1, Math.round(Math.max(w, h) / 140));
  const rough = roughness(lab, w, h, around);
  const cloud = new Uint8Array(n);
  const wayOn = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    if (sky[i]) { wayOn[i] = 1; continue; }
    if (Math.floor(i / w) >= landFrom[i % w]! || isPerson(i) || !isCloudColor(i)) continue;
    cloud[i] = 1;
    if (rough[i]! <= 0.0125) wayOn[i] = 1;
  }
  const reached = widen(reachedBySky(wayOn, sky, w, h), w, h, around * 2);
  dropBuilt(cloud, sky, lab, w, h);

  // Snow lies in patches between rock: a place with rock beside or above it is no cloud.
  const rock = new Float32Array(n);
  for (let i = 0; i < n; i += 1) if (!sky[i] && !cloud[i]) rock[i] = 1;
  const wide = Math.round(Math.max(w, h) / 28);
  const rocks = boxBlur(rock, w, h, wide);

  const evidence = new Float32Array(n);
  for (let y = 0; y < h; y += 1) {
    const place = 0.55 - 0.45 * (y / h) - 0.2 * strictDelta;
    for (let x = 0; x < w; x += 1) {
      const i = y * w + x;
      if (y >= landFrom[x]! || isPerson(i)) { evidence[i] = -1.2; continue; }
      if (sky[i]) { evidence[i] = 1; continue; }
      if (!cloud[i]) { evidence[i] = -0.7; continue; }
      const roughest = Math.max(0, Math.min(1, (rough[i]! - 0.0095) / 0.0055));
      const like = place + 0.4 * usual(skyColors, i) - 0.6 * usual(landColors, i) - 0.9 * roughest
        - 3 * rocks[Math.max(0, y - wide) * w + x]!;
      evidence[i] = reached[i] ? like : Math.min(like, -0.4);
    }
  }
  const line = bestSkyline(evidence, lab, w, h);

  // Keep off anything that is neither sky nor cloud: the thin mixed seam along a twig or a roof looks like cloud too.
  const near = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (!sky[i] && (!cloud[i] || Math.floor(i / w) >= line[i % w]!)) near[i] = 1;
  const reach = Math.max(2, Math.round(Math.max(w, h) / 190));
  const blocked = widen(near, w, h, reach);
  let front: number[] = [];
  for (let i = 0; i < n; i += 1) if (!sky[i] && cloud[i] && !near[i] && !blocked[i]) front.push(i);
  for (const i of front) sky[i] = 1;

  // Then close up to the real edge, as long as the color stays that of the cloud.
  for (let round = 0; round < reach && front.length > 0; round += 1) {
    const more: number[] = [];
    for (const i of front) {
      const x = i % w;
      const tryAt = (j: number): void => {
        if (sky[j] || !cloud[j] || near[j] || oklabDist(lab, i, j) > 0.03) return;
        sky[j] = 1;
        more.push(j);
      };
      if (x > 0) tryAt(i - 1);
      if (x + 1 < w) tryAt(i + 1);
      if (i >= w) tryAt(i - w);
      if (i + w < n) tryAt(i + w);
    }
    front = more;
  }
}

/**
 * How rough each place is for its brightness: in dim light every step is smaller. Along the crispest edge of a cloud
 * one neighbor still has the same color; in rock and leaves none has. Beside a tree or a roof the side away from it
 * counts, so the last bit of sky is not taken for leaves.
 */
function roughness(lab: Float32Array, w: number, h: number, around: number): Float32Array {
  const n = w * h;
  const least = new Float32Array(n);
  const light = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i % w;
    let step = Infinity;
    if (x > 0) step = Math.min(step, oklabDist(lab, i, i - 1));
    if (x + 1 < w) step = Math.min(step, oklabDist(lab, i, i + 1));
    if (i >= w) step = Math.min(step, oklabDist(lab, i, i - w));
    if (i + w < n) step = Math.min(step, oklabDist(lab, i, i + w));
    least[i] = step;
    light[i] = lab[i * 3]!;
  }
  const steps = boxBlur(least, w, h, around);
  const bright = boxBlur(light, w, h, around);
  for (let i = 0; i < n; i += 1) steps[i] = steps[i]! * 0.85 / Math.max(0.2, bright[i]!);
  const out = new Float32Array(n);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const higher = Math.max(0, y - (around >> 1)) * w;
    out[y * w + x] = Math.min(
      steps[y * w + x]!, steps[Math.max(0, y - around) * w + x]!,
      steps[higher + Math.max(0, x - around)]!, steps[higher + Math.min(w - 1, x + around)]!,
    );
  }
  return out;
}

/**
 * Takes out of `cloud` what is built, and what does not touch the sky at all. A white wall, a balloon or a plane meets
 * the sky in one crisp line that hardly bends; the edge of a cloud is soft or ragged.
 */
function dropBuilt(cloud: Uint8Array, sky: Uint8Array, lab: Float32Array, w: number, h: number): void {
  const n = w * h;
  const beside = (i: number, marked: Uint8Array): boolean => {
    const x = i % w;
    return (x > 0 && marked[i - 1] === 1) || (x + 1 < w && marked[i + 1] === 1)
      || (i >= w && marked[i - w] === 1) || (i + w < n && marked[i + w] === 1);
  };
  const edge = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (cloud[i] && beside(i, sky)) edge[i] = 1;

  // Around each point of the edge: a piece of the edge ten steps long to both sides, and how much it bends.
  const straight = new Uint8Array(n);
  const counted = new Uint8Array(n);
  const reach = Math.max(6, Math.round(Math.max(w, h) / 56));
  const seen = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i += 1) {
    if (!edge[i]) continue;
    const piece = [i];
    seen[i] = i;
    for (let from = 0, step = 0; step < reach && from < piece.length; step += 1) {
      const end = piece.length;
      for (; from < end; from += 1) {
        const x = piece[from]! % w, y = Math.floor(piece[from]! / w);
        for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
          if (x + dx < 0 || x + dx >= w || y + dy < 0 || y + dy >= h) continue;
          const j = (y + dy) * w + x + dx;
          if (!edge[j] || seen[j] === i) continue;
          seen[j] = i;
          piece.push(j);
        }
      }
    }
    if (piece.length < reach * 1.5) continue;
    counted[i] = 1;
    if (isStraightAndCrisp(piece, i, lab, w, h)) straight[i] = 1;
  }

  const region: number[] = [];
  const done = new Uint8Array(n);
  for (let start = 0; start < n; start += 1) {
    if (!cloud[start] || done[start]) continue;
    region.length = 0;
    region.push(start);
    done[start] = 1;
    let touching = 0, along = 0, whole = 0;
    for (let at = 0; at < region.length; at += 1) {
      const i = region[at]!, x = i % w;
      touching += edge[i]!;
      along += straight[i]!;
      whole += counted[i]!;
      for (const j of [x > 0 ? i - 1 : -1, x + 1 < w ? i + 1 : -1, i - w, i + w < n ? i + w : -1]) {
        if (j < 0 || !cloud[j] || done[j]) continue;
        done[j] = 1;
        region.push(j);
      }
    }
    if (touching < 4 || (whole >= reach * 2 && along > whole * 0.6)) for (const i of region) cloud[i] = 0;
  }
}

/** Whether a piece of an edge hardly bends around `center`, and the color changes at once there. */
function isStraightAndCrisp(piece: readonly number[], center: number, lab: Float32Array, w: number, h: number): boolean {
  let meanX = 0, meanY = 0;
  for (const i of piece) { meanX += i % w / piece.length; meanY += Math.floor(i / w) / piece.length; }
  let xx = 0, yy = 0, xy = 0;
  for (const i of piece) {
    const dx = i % w - meanX, dy = Math.floor(i / w) - meanY;
    xx += dx * dx / piece.length;
    yy += dy * dy / piece.length;
    xy += dx * dy / piece.length;
  }
  const spread = Math.hypot((xx - yy) / 2, xy);
  if ((xx + yy) / 2 - spread > 0.36) return false;
  // The direction across the edge.
  const angle = Math.atan2(2 * xy, xx - yy) / 2 + Math.PI / 2;
  const at = (distance: number): number => {
    const x = Math.max(0, Math.min(w - 1, Math.round(center % w + Math.cos(angle) * distance)));
    const y = Math.max(0, Math.min(h - 1, Math.round(Math.floor(center / w) + Math.sin(angle) * distance)));
    return y * w + x;
  };
  const far = oklabDist(lab, at(-4), at(4));
  return far > 0.03 && oklabDist(lab, at(-1.6), at(1.6)) > far * 0.6;
}

/** What the sky or the upper edge of the photo reaches over `wayOn`, on ways at least three pixels wide. */
function reachedBySky(wayOn: Uint8Array, sky: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h;
  const shut = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) if (!wayOn[i]) shut[i] = 1;
  const narrow = widen(shut, w, h, 1);
  const seen = new Uint8Array(n);
  const queue = new Int32Array(n);
  let head = 0, tail = 0;
  const visit = (i: number): void => {
    if (seen[i] || narrow[i]) return;
    seen[i] = 1;
    queue[tail] = i;
    tail += 1;
  };
  for (let i = 0; i < n; i += 1) if (sky[i] || i < w) visit(i);
  while (head < tail) {
    const i = queue[head]!, x = i % w;
    head += 1;
    if (x > 0) visit(i - 1);
    if (x + 1 < w) visit(i + 1);
    if (i >= w) visit(i - w);
    if (i + w < n) visit(i + w);
  }
  return seen;
}

/** Every pixel within `reach` of a marked one, in a square. */
function widen(marked: Uint8Array, w: number, h: number, reach: number): Uint8Array {
  const wide = new Uint8Array(w * h);
  for (let y = 0; y < h; y += 1) {
    let last = -Infinity;
    for (let x = 0; x < w + reach; x += 1) {
      if (x < w && marked[y * w + x]) last = x;
      const at = x - reach;
      if (at >= 0 && last >= at - reach) wide[y * w + at] = 1;
    }
  }
  const out = new Uint8Array(w * h);
  for (let x = 0; x < w; x += 1) {
    let last = -Infinity;
    for (let y = 0; y < h + reach; y += 1) {
      if (y < h && wide[y * w + x]) last = y;
      const at = y - reach;
      if (at >= 0 && last >= at - reach) out[at * w + x] = 1;
    }
  }
  return out;
}
