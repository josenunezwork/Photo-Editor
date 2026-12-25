/**
 * Finds dust, lint and short thin scratches: small marks that differ from a smooth neighbourhood.
 *
 * Missing one is cheap, taking a stitch, a letter or a rivet is not. So a mark is kept only when everything around it is
 * calm, nothing like it repeats beside it, and it does not look made. Each find carries a `score`; the slider picks how
 * low a score still counts, so moving it never searches again.
 */

export interface SpeckImage {
  readonly width: number;
  readonly height: number;
  /** Straight-alpha sRGB bytes. Pixels that are not opaque are never searched. */
  readonly data: Uint8Array | Uint8ClampedArray;
}

export interface SpeckFind {
  readonly kind: 'speck' | 'scratch';
  /** Middle of the mark in image pixels. */
  readonly x: number;
  readonly y: number;
  /** Half length and half width of the ring drawn round it, and the turn of its length in radians. */
  readonly halfLength: number;
  readonly halfWidth: number;
  readonly angle: number;
  /** 0 (hardly a mark) to 1 (plainly one). */
  readonly score: number;
  /** Which pixels to clean: 1 inside `mask`, laid over the image at `left`, `top`. Never reaches outside the ring. */
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly mask: Uint8Array;
}

/** A box in the photo's own pixels. */
export interface SpeckArea { readonly left: number; readonly top: number; readonly width: number; readonly height: number }

export interface SpeckSearch {
  readonly finds: SpeckFind[];
  /** Places so full of marks that they are texture or print, left out whole. */
  readonly busyAreas: readonly SpeckArea[];
}

/** The most marks one search returns; the plainest are kept. */
export const MAX_SPECKS = 400;

/** Searching works on at most about this many pixels: a 24-megapixel photo is halved, which also calms its grain. */
const WORKING_PIXELS = 12_500_000;
/** Brightness is held in sixteenths of a level. */
const LEVEL = 16;
/** The faintest edge of a mark, in levels, before the grain of the place raises it. */
const FAINTEST = 3.5;
const SEED_OVER_GRAIN = 4.5;
const GROW_OVER_GRAIN = 2.3;
/** How many marks make a place texture: in a cell this many of the largest mark across, and in a wide one. */
const PLACES = [{ across: 8, marks: 12, least: 2 }, { across: 24, marks: 45, least: 1 }] as const;

interface Mark {
  /** Pixel positions in the working image. */
  readonly pixels: Int32Array;
  readonly x0: number;
  readonly y0: number;
  readonly x1: number;
  readonly y1: number;
  readonly x: number;
  readonly y: number;
  readonly dark: boolean;
  /** Mean difference from the surround, in levels. */
  contrast: number;
  readonly peak: number;
  readonly angle: number;
  readonly halfLength: number;
  readonly halfWidth: number;
  /** Mean thickness, in working pixels. */
  readonly thickness: number;
  readonly long: boolean;
  /** 1 for a perfect filled ellipse, less for anything ragged. */
  readonly roundness: number;
  /** Small enough to be dust. The others only show that a small one has company. */
  fits: boolean;
}

const ramp = (value: number, from: number, to: number) => Math.max(0, Math.min(1, (value - from) / (to - from)));

function shrinkFor(width: number, height: number): number {
  return Math.max(1, Math.ceil(Math.sqrt((width * height) / WORKING_PIXELS)));
}

/** Largest mark looked for, across, in image pixels. */
function largestMark(width: number, height: number): number {
  return Math.max(12, Math.min(60, Math.max(width, height) * 0.01));
}

/** Brightness of the working image in sixteenths of a level, or -1 where a pixel is not opaque. */
function brightness(image: SpeckImage, shrink: number, w: number, h: number): Int16Array {
  const { data, width } = image;
  const out = new Int16Array(w * h);
  if (shrink === 1) {
    for (let p = 0, q = 0; p < out.length; p += 1, q += 4) {
      out[p] = data[q + 3]! < 250 ? -1 : (data[q]! * 77 + data[q + 1]! * 150 + data[q + 2]! * 29) >> 4;
    }
    return out;
  }
  if (shrink === 2) {
    for (let y = 0; y < h; y += 1) {
      let a = y * 2 * width * 4, b = a + width * 4;
      for (let x = 0, p = y * w; x < w; x += 1, p += 1, a += 8, b += 8) {
        out[p] = data[a + 3]! + data[a + 7]! + data[b + 3]! + data[b + 7]! < 1000 ? -1
          : ((data[a]! + data[a + 4]! + data[b]! + data[b + 4]!) * 77
            + (data[a + 1]! + data[a + 5]! + data[b + 1]! + data[b + 5]!) * 150
            + (data[a + 2]! + data[a + 6]! + data[b + 2]! + data[b + 6]!) * 29) >> 6;
      }
    }
    return out;
  }
  const count = shrink * shrink;
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    let sum = 0, opaque = true;
    for (let j = 0; j < shrink; j += 1) for (let i = 0; i < shrink; i += 1) {
      const q = ((y * shrink + j) * width + x * shrink + i) * 4;
      sum += data[q]! * 77 + data[q + 1]! * 150 + data[q + 2]! * 29;
      if (data[q + 3]! < 250) opaque = false;
    }
    out[y * w + x] = opaque ? (sum / count) >> 4 : -1;
  }
  return out;
}

/** The middle value of each block's 5 by 5 neighbours; a mark covers too few of them to move it. */
function medianOfBlocks(values: Float32Array, bw: number, bh: number): Float32Array {
  const out = new Float32Array(values.length);
  const near = new Float32Array(25);
  for (let y = 0; y < bh; y += 1) for (let x = 0; x < bw; x += 1) {
    let n = 0;
    for (let v = Math.max(0, y - 2); v <= Math.min(bh - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(bw - 1, x + 2); u += 1) {
      const value = values[v * bw + u]!;
      if (value < 0) continue;
      let k = n;
      while (k > 0 && near[k - 1]! > value) { near[k] = near[k - 1]!; k -= 1; }
      near[k] = value;
      n += 1;
    }
    out[y * bw + x] = n === 0 ? -1 : near[n >> 1]!;
  }
  return out;
}

/** How far each pixel lies from its smooth surround. Pixels with none read 0. */
function differences(luma: Int16Array, w: number, h: number, block: number, bw: number, bh: number): Int16Array {
  const means = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
    let sum = 0, n = 0;
    const y1 = Math.min(h, (by + 1) * block), x1 = Math.min(w, (bx + 1) * block);
    for (let y = by * block; y < y1; y += 1) for (let x = bx * block, p = y * w + x; x < x1; x += 1, p += 1) {
      const value = luma[p]!;
      if (value >= 0) { sum += value; n += 1; }
    }
    means[by * bw + bx] = n * 2 < block * block ? -1 : sum / n;
  }
  const smooth = medianOfBlocks(means, bw, bh);
  const out = new Int16Array(w * h);
  // Each row's surround, stretched between block middles.
  const row = new Float32Array(bw);
  for (let y = 0; y < h; y += 1) {
    const gy = Math.max(0, Math.min(bh - 1, (y + 0.5) / block - 0.5));
    const top = Math.floor(gy), low = Math.min(bh - 1, top + 1), fy = gy - top;
    for (let bx = 0; bx < bw; bx += 1) {
      const a = smooth[top * bw + bx]!, b = smooth[low * bw + bx]!;
      row[bx] = a < 0 || b < 0 ? -1e6 : a + (b - a) * fy;
    }
    let p = y * w;
    for (let bx = -1; bx < bw; bx += 1) {
      const from = Math.max(0, Math.round((bx + 0.5) * block)), to = Math.min(w, Math.round((bx + 1.5) * block));
      if (from >= to) continue;
      const a = row[Math.max(0, bx)]!, b = row[Math.min(bw - 1, bx + 1)]!;
      if (a < 0 || b < 0) { p += to - from; continue; }
      const step = (b - a) / block;
      let value = a + (from + 0.5 - (bx + 0.5) * block) * step;
      for (let x = from; x < to; x += 1, p += 1, value += step) {
        const here = luma[p]!;
        out[p] = here < 0 ? 0 : here - value;
      }
    }
  }
  return out;
}

/** The grain of each block, in sixteenths of a level: its neighbours' middle spread, so one mark cannot raise it. */
function grainOfBlocks(diff: Int16Array, w: number, h: number, block: number, bw: number, bh: number): Float32Array {
  const spread = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by += 1) for (let bx = 0; bx < bw; bx += 1) {
    let sum = 0, n = 0;
    const y1 = Math.min(h, (by + 1) * block), x1 = Math.min(w, (bx + 1) * block);
    for (let y = by * block; y < y1; y += 1) for (let x = bx * block, p = y * w + x; x < x1; x += 1, p += 1) {
      const value = diff[p]!;
      sum += value < 0 ? -value : value; n += 1;
    }
    spread[by * bw + bx] = (1.2533 * sum) / n;
  }
  return medianOfBlocks(spread, bw, bh);
}

/** Size, turn and strength of a mark. */
function describeMark(pixels: Int32Array, w: number, diff: Int16Array, seen: Uint8Array, id: number): Mark {
  let sx = 0, sy = 0, x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1, strength = 0, peak = 0, sides = 0;
  for (const p of pixels) {
    const x = p % w, y = (p - x) / w;
    sx += x; sy += y;
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
    const d = Math.abs(diff[p]!);
    strength += d;
    if (d > peak) peak = d;
    sides += (seen[p - 1] === id ? 0 : 1) + (seen[p + 1] === id ? 0 : 1) + (seen[p - w] === id ? 0 : 1) + (seen[p + w] === id ? 0 : 1);
  }
  const n = pixels.length, cx = sx / n, cy = sy / n;
  let xx = 0, xy = 0, yy = 0;
  for (const p of pixels) {
    const x = p % w, y = (p - x) / w;
    xx += (x - cx) ** 2; xy += (x - cx) * (y - cy); yy += (y - cy) ** 2;
  }
  // A pixel is a square, not a point.
  xx = xx / n + 1 / 12; yy = yy / n + 1 / 12; xy /= n;
  const angle = Math.atan2(2 * xy, xx - yy) / 2;
  const cos = Math.cos(angle), sin = Math.sin(angle);
  let a0 = Infinity, a1 = -Infinity, b0 = Infinity, b1 = -Infinity;
  for (const p of pixels) {
    const x = p % w, y = (p - x) / w;
    const a = x * cos + y * sin, b = y * cos - x * sin;
    if (a < a0) a0 = a;
    if (a > a1) a1 = a;
    if (b < b0) b0 = b;
    if (b > b1) b1 = b;
  }
  const midA = (a0 + a1) / 2, midB = (b0 + b1) / 2;
  // Counted pixel sides overstate a slanted outline.
  const outline = sides * 0.8;
  // For a line, half the outline is its length even where it curls.
  const length = Math.max(a1 - a0 + 1, outline / 2 - 1);
  const halfLength = (a1 - a0 + 1) / 2, halfWidth = (b1 - b0 + 1) / 2;
  // Grain frays the outline of a plain blob, so a long outline alone does not make a line: it must also be slim or hollow.
  const slim = halfLength >= 2.2 * halfWidth || n < 0.5 * Math.PI * halfLength * halfWidth;
  return {
    pixels, x0, y0, x1, y1,
    x: midA * cos - midB * sin, y: midA * sin + midB * cos,
    dark: diff[pixels[0]!]! < 0,
    contrast: strength / n / LEVEL, peak: peak / LEVEL, angle,
    halfLength, halfWidth,
    thickness: n / length,
    long: slim && length >= 9 && length >= 4 * (n / length),
    roundness: n / (4 * Math.PI * Math.sqrt(Math.max(1e-6, xx * yy - xy * xy))),
    fits: false,
  };
}

/** Whether what lies round a mark is calm, 0 to 1, and how strongly the mark stands out from it. */
function judgeSurround(mark: Mark, luma: Int16Array, w: number, h: number, grain: number): number {
  const across = mark.long ? 2 * mark.halfWidth : 2 * mark.halfLength;
  const gap = 2 + Math.round(Math.min(3, across * 0.12));
  const reach = gap + Math.max(5, Math.round(Math.min(14, (mark.long ? mark.thickness * 2 : across) * 0.8)));
  const left = mark.x0 - reach, top = mark.y0 - reach;
  const ww = mark.x1 - mark.x0 + 1 + 2 * reach, hh = mark.y1 - mark.y0 + 1 + 2 * reach;
  // A mark at the rim has nothing on one side to compare with or to clean from.
  if (left < 1 || top < 1 || left + ww >= w || top + hh >= h) return 0;
  // Distance to the mark, counted in steps to the side and diagonal ones of 1.4.
  const far = new Float32Array(ww * hh).fill(1e6);
  for (const p of mark.pixels) { const x = p % w; far[((p - x) / w - top) * ww + x - left] = 0; }
  for (let y = 0; y < hh; y += 1) for (let x = 0, k = y * ww; x < ww; x += 1, k += 1) {
    let d = far[k]!;
    if (x > 0) d = Math.min(d, far[k - 1]! + 1);
    if (y > 0) {
      d = Math.min(d, far[k - ww]! + 1);
      if (x > 0) d = Math.min(d, far[k - ww - 1]! + 1.4);
      if (x < ww - 1) d = Math.min(d, far[k - ww + 1]! + 1.4);
    }
    far[k] = d;
  }
  for (let y = hh - 1; y >= 0; y -= 1) for (let x = ww - 1, k = y * ww + x; x >= 0; x -= 1, k -= 1) {
    let d = far[k]!;
    if (x < ww - 1) d = Math.min(d, far[k + 1]! + 1);
    if (y < hh - 1) {
      d = Math.min(d, far[k + ww]! + 1);
      if (x < ww - 1) d = Math.min(d, far[k + ww + 1]! + 1.4);
      if (x > 0) d = Math.min(d, far[k + ww - 1]! + 1.4);
    }
    far[k] = d;
  }
  // A flat, possibly tilted, surface through the ring of pixels round the mark.
  const ring: number[] = [];
  const mx = ww / 2, my = hh / 2;
  let n = 0, sx = 0, sy = 0, sv = 0, sxx = 0, sxy = 0, syy = 0, sxv = 0, syv = 0;
  for (let y = 0; y < hh; y += 1) for (let x = 0, k = y * ww; x < ww; x += 1, k += 1) {
    if (far[k]! < gap || far[k]! > reach) continue;
    const value = luma[(top + y) * w + left + x]!;
    if (value < 0) return 0;
    const u = x - mx, v = y - my;
    n += 1; sx += u; sy += v; sv += value; sxx += u * u; sxy += u * v; syy += v * v; sxv += u * value; syv += v * value;
    ring.push(k);
  }
  if (n < 24) return 0;
  const axx = sxx - sx * sx / n, axy = sxy - sx * sy / n, ayy = syy - sy * sy / n;
  const axv = sxv - sx * sv / n, ayv = syv - sy * sv / n;
  const det = axx * ayy - axy * axy;
  const tiltX = det > 1e-6 ? (axv * ayy - ayv * axy) / det : 0, tiltY = det > 1e-6 ? (ayv * axx - axv * axy) / det : 0;
  const level = (sv - tiltX * sx - tiltY * sy) / n;
  let squares = 0, gxx = 0, gxy = 0, gyy = 0;
  // Twelve slices, so an edge or a glow that touches one side of the ring is not averaged away.
  const slices = new Float64Array(12), sliceCount = new Uint16Array(12);
  const rest = new Float32Array(ring.length);
  for (let i = 0; i < ring.length; i += 1) {
    const k = ring[i]!, x = k % ww, y = (k - x) / ww;
    const value = luma[(top + y) * w + left + x]! - (level + tiltX * (x - mx) + tiltY * (y - my));
    rest[i] = value;
    squares += value * value;
    const slice = Math.min(11, Math.floor(((Math.atan2(y - my, x - mx) / Math.PI + 1) / 2) * 12));
    slices[slice] = slices[slice]! + value; sliceCount[slice] = sliceCount[slice]! + 1;
    const p = (top + y) * w + left + x;
    const gx = luma[p + 1]! - luma[p - 1]!, gy = luma[p + w]! - luma[p - w]!;
    gxx += gx * gx; gxy += gx * gy; gyy += gy * gy;
  }
  const spread = Math.sqrt(squares / n) / LEVEL;
  let inside = 0;
  for (const p of mark.pixels) {
    const x = p % w, y = (p - x) / w;
    inside += luma[p]! - (level + tiltX * (x - left - mx) + tiltY * (y - top - my));
  }
  const contrast = Math.abs(inside) / mark.pixels.length / LEVEL;
  mark.contrast = contrast;
  if (contrast < FAINTEST || (inside < 0) !== mark.dark) return 0;
  const limit = Math.max(2.5 * spread, 2, contrast * 0.3) * LEVEL;
  let strays = 0;
  for (const value of rest) if (Math.abs(value) > limit) strays += 1;
  let uneven = 0;
  for (let i = 0; i < 12; i += 1) if (sliceCount[i]! > 3) uneven = Math.max(uneven, Math.abs(slices[i]! / sliceCount[i]!) / LEVEL);
  // Averaging a slice leaves some of the grain; only what is left over is shape.
  uneven = Math.max(0, uneven - (2.2 * spread) / Math.sqrt(n / 12));
  const calm = 1 - ramp(strays / n, 0.03, 0.09);
  const even = 1 - ramp(uneven, Math.max(1, contrast * 0.1), Math.max(2.5, contrast * 0.3));
  // Brushed metal and wood run one way: brightness changes far less along the grain than across it. A mark drawn out
  // along that grain is part of it; a round one, or a line across it, is not.
  const lean = Math.atan2(2 * gxy, gxx - gyy) / 2 + Math.PI / 2;
  const oneWay = Math.hypot(gxx - gyy, 2 * gxy) / Math.max(1, gxx + gyy);
  const drawnOut = ramp(mark.halfLength / Math.max(0.5, mark.halfWidth), 1.5, 2.2);
  const slant = Math.abs(Math.sin(mark.angle - lean));
  const free = 1 - ramp(oneWay, 0.25, 0.5) * drawnOut * (1 - ramp(slant, 0.4, 0.7));
  // Three pixels of grain can stand as far out as a mark does; many together cannot.
  const noise = Math.max(0.8, spread, grain / LEVEL);
  // Calm right beside the mark but not a little further out: the full stop after a line of print.
  if (grain / LEVEL > 3 + 3 * Math.max(1, spread)) return 0;
  const clear = Math.min(ramp((contrast / noise) * Math.sqrt(Math.min(40, mark.pixels.length)), 11, 24),
    // A crease in leather curls and forks; a mark that does so has to stand out further.
    ramp(contrast / noise, 2.2 + 1.5 * (1 - mark.roundness), 4.5 + 5 * (1 - mark.roundness)));
  const visible = ramp(contrast, FAINTEST, 15);
  return calm * even * free * Math.min(clear, 0.25 + 0.75 * visible);
}

const alike = (a: number, b: number, within: number) => a <= b * within && b <= a * within;

/** Four or more alike on one straight line, at any steps: the rivets down a door seam come in uneven pairs. Dust does not line up. */
function standsInLine(others: readonly { readonly x: number; readonly y: number }[]): boolean {
  return others.some((end) => {
    const length = Math.hypot(end.x, end.y), slack = Math.max(1.25, length * 0.008);
    // Only a line drawn to its far end is sure of its direction, so nothing beyond `end` counts.
    let on = 0;
    for (const { x, y } of others) {
      if (Math.abs(x * end.y - y * end.x) <= slack * length && Math.hypot(x, y) <= length * 1.02) on += 1;
    }
    return on >= 3;
  });
}

/**
 * Whether far more marks like this one than chance would put there stand exactly above and below it, or beside it, however
 * far off: the rivets of a cabinet photographed from the front. Dust scattered over a photo hardly ever does.
 */
function standsInColumnOrRow(mark: Mark, marks: readonly Mark[], w: number, h: number): boolean {
  const slack = Math.max(1, Math.max(w, h) * 0.0008);
  let all = 0, column = 0, row = 0;
  for (const other of marks) {
    if (other === mark || other.dark !== mark.dark || !alike(other.pixels.length, mark.pixels.length, 2) || !alike(other.peak, mark.peak, 1.6)) continue;
    all += 1;
    if (Math.abs(other.x - mark.x) <= slack) column += 1;
    if (Math.abs(other.y - mark.y) <= slack) row += 1;
  }
  const byChance = all * 2 * slack;
  return column >= Math.max(3, (4 * byChance) / w) || row >= Math.max(3, (4 * byChance) / h);
}

/**
 * Whether the mark's own tone comes back beyond its surround on nearly all sides: the paper seen through a letter's
 * closed bowl, or a gap in a drawing. Dust on a surface has nothing of its tone round it.
 */
function isHoleInPrint(mark: Mark, background: number, luma: Int16Array, w: number, h: number, grain: number): boolean {
  // Fainter than this, the grain alone would reach the mark's tone.
  if (mark.contrast < Math.max(18, (4 * grain) / LEVEL)) return false;
  const sign = mark.dark ? -1 : 1, tone = (background + sign * mark.contrast * 0.7) * LEVEL * sign;
  const from = Math.round(mark.halfLength + 2), to = Math.round(mark.halfLength * 8 + 4), rays = 16;
  let back = 0;
  for (let ray = 0; ray < rays; ray += 1) {
    const cos = Math.cos((ray * 2 * Math.PI) / rays), sin = Math.sin((ray * 2 * Math.PI) / rays);
    for (let step = from, run = 0; step <= to; step += 1) {
      const x = Math.round(mark.x + cos * step), y = Math.round(mark.y + sin * step);
      if (x < 0 || y < 0 || x >= w || y >= h) break;
      const value = luma[y * w + x]!;
      run = value >= 0 && value * sign >= tone ? run + 1 : 0;
      if (run === 3) { back += 1; break; }
    }
  }
  return back >= rays * 0.75;
}

/**
 * Whether a mark belongs to a row or a grid of the same thing: stitches, rivets, eyelets, polka dots, letters. Dust does
 * not come in equal sizes at equal steps. `strict` also asks for a close likeness, since three in a row may be chance.
 */
function belongsToPattern(mark: Mark, marks: readonly Mark[], cells: ReadonlyMap<number, readonly number[]>, cellSize: number, columns: number, self: number, largest: number): boolean {
  const reach = Math.max(10 * largest, 14 * mark.halfLength);
  let bigger = 0;
  const similar: { x: number; y: number; close: boolean }[] = [];
  const rings = Math.ceil(reach / cellSize);
  const cx = Math.floor(mark.x / cellSize), cy = Math.floor(mark.y / cellSize);
  for (let v = cy - rings; v <= cy + rings; v += 1) for (let u = cx - rings; u <= cx + rings; u += 1) {
    if (u < 0 || v < 0 || u >= columns) continue;
    for (const index of cells.get(v * columns + u) ?? []) {
      const other = marks[index]!;
      if (index === self || other.dark !== mark.dark) continue;
      const x = other.x - mark.x, y = other.y - mark.y;
      if (x * x + y * y > reach * reach) continue;
      // Larger marks of the same strength beside it: this is a scrap of print or of a crease, not a speck of its own.
      if (!other.fits && alike(other.peak, mark.peak, 1.6) && (bigger += 1) >= 3) return true;
      if (!alike(other.pixels.length, mark.pixels.length, 1.7) || !alike(other.peak, mark.peak, 1.5)
        || !alike(other.halfLength, mark.halfLength, 1.5)) continue;
      const turned = Math.abs(Math.sin(other.angle - mark.angle));
      const pointed = mark.halfLength > 1.6 * mark.halfWidth;
      if (pointed && turned > 0.35) continue;
      similar.push({ x, y, close: alike(other.pixels.length, mark.pixels.length, 1.25) && alike(other.peak, mark.peak, 1.18) });
    }
  }
  if (similar.length < 2) return false;
  if (similar.length > 40) return true;
  if (standsInLine(similar)) return true;
  const has = (x: number, y: number, step: number, close: boolean) => {
    const slack = Math.max(1.5, step * 0.09);
    return similar.some((other) => (other.close || !close) && Math.hypot(other.x - x, other.y - y) <= slack);
  };
  for (const a of similar) {
    const step = Math.hypot(a.x, a.y);
    // Four in a row, wherever this one stands in it.
    let run = 2;
    for (let k = 2; k <= 3 && has(a.x * k, a.y * k, step, false); k += 1) run += 1;
    for (let k = 1; k <= 2 && has(-a.x * k, -a.y * k, step, false); k += 1) run += 1;
    if (run >= 4) return true;
    if (!a.close) continue;
    if (has(-a.x, -a.y, step, true) || has(2 * a.x, 2 * a.y, step, true)) return true;
    // Four corners of a grid, such as the holes of a button.
    for (const b of similar) {
      if (!b.close || Math.abs(a.x * b.y - a.y * b.x) < 0.3 * step * Math.hypot(b.x, b.y)) continue;
      if (has(a.x + b.x, a.y + b.y, step, true)) return true;
    }
  }
  return false;
}

/** 1 for a mark that could be dust, less for one that looks made: a clean disc, a lamp's glint, a ruled line. */
function looksAccidental(mark: Mark, background: number, shrink: number): number {
  let chance = 1;
  const across = 2 * Math.sqrt(mark.pixels.length / Math.PI);
  if (!mark.long && across >= 6 && mark.roundness > 0.975 && mark.halfWidth > 0.86 * mark.halfLength) {
    chance *= 1 - 0.85 * ramp(mark.contrast, 26, 46);
  }
  if (!mark.dark && background + mark.peak >= 244 && background < 175) chance *= across * shrink >= 5 ? 0.2 : 0.7;
  // Strong and full of gaps or arms: a letter or a sign.
  if (mark.halfLength < 3 * mark.halfWidth && mark.roundness < 0.8) chance *= 1 - 0.8 * ramp(mark.contrast, 35, 65);
  // Bold and not tiny: a lock, a screw, a switch, a bit of print. Dust is seldom so far from what it lies on.
  chance *= 1 - 0.75 * ramp(mark.contrast, 60, 88) * ramp(across, 2.5, 4.5);
  if (mark.long) {
    const straight = mark.halfWidth * 2 <= mark.thickness + 1.2;
    const square = Math.min(Math.abs(Math.sin(mark.angle)), Math.abs(Math.cos(mark.angle))) < 0.03;
    if (straight && square) chance *= 0.3;
  }
  return chance;
}

/** What to clean and the ring round it, in image pixels. */
function publishFind(mark: Mark, score: number, shrink: number, w: number, image: SpeckImage): SpeckFind {
  const grow = shrink * 1.5 + Math.min(6, 2 * mark.halfWidth * shrink * 0.22);
  const halfLength = mark.halfLength * shrink + grow + 1.5, halfWidth = mark.halfWidth * shrink + grow + 1.5;
  const x = (mark.x + 0.5) * shrink, y = (mark.y + 0.5) * shrink;
  const pad = Math.ceil(grow);
  const left = Math.max(0, mark.x0 * shrink - pad), top = Math.max(0, mark.y0 * shrink - pad);
  const right = Math.min(image.width, (mark.x1 + 1) * shrink + pad), bottom = Math.min(image.height, (mark.y1 + 1) * shrink + pad);
  const width = right - left, height = bottom - top;
  const mask = new Uint8Array(width * height);
  const cos = Math.cos(mark.angle), sin = Math.sin(mark.angle), round = Math.min(halfLength, halfWidth);
  for (const p of mark.pixels) {
    const px = p % w, x0 = px * shrink - left, y0 = ((p - px) / w) * shrink - top;
    for (let v = Math.max(0, y0 - pad); v < Math.min(height, y0 + shrink + pad); v += 1) {
      const dy = v < y0 ? y0 - v : v >= y0 + shrink ? v - y0 - shrink + 1 : 0;
      for (let u = Math.max(0, x0 - pad); u < Math.min(width, x0 + shrink + pad); u += 1) {
        const dx = u < x0 ? x0 - u : u >= x0 + shrink ? u - x0 - shrink + 1 : 0;
        if (dx * dx + dy * dy <= grow * grow) mask[v * width + u] = 1;
      }
    }
  }
  // The ring is a promise: nothing outside it changes.
  for (let v = 0; v < height; v += 1) for (let u = 0; u < width; u += 1) {
    if (!mask[v * width + u]) continue;
    const ox = left + u + 0.5 - x, oy = top + v + 0.5 - y;
    const a = Math.max(0, Math.abs(ox * cos + oy * sin) - (halfLength - round)), b = Math.max(0, Math.abs(oy * cos - ox * sin) - (halfWidth - round));
    if (a * a + b * b > round * round) mask[v * width + u] = 0;
  }
  return { kind: mark.long ? 'scratch' : 'speck', x, y, halfLength, halfWidth, angle: mark.angle, score, left, top, width, height, mask };
}

/** Places too full of marks to be dusty. Half-stepped cells, so a crowd on a border is still a crowd. */
class BusyPlaces {
  private readonly step: number;
  private readonly columns: number;
  private readonly rows: number;
  private readonly busy: Uint8Array;
  private readonly largest: number;

  constructor(w: number, h: number, largest: number) {
    this.largest = largest;
    this.step = Math.max(16, Math.round((largest * PLACES[0].across) / 2));
    this.columns = Math.ceil(w / this.step);
    this.rows = Math.ceil(h / this.step);
    this.busy = new Uint8Array(this.columns * this.rows);
  }

  private at(mark: Mark): number {
    return Math.min(this.rows - 1, Math.max(0, Math.floor(mark.y / this.step))) * this.columns
      + Math.min(this.columns - 1, Math.max(0, Math.floor(mark.x / this.step)));
  }

  holds(mark: Mark): boolean { return this.busy[this.at(mark)] === 1; }

  count(marks: readonly Mark[]): void {
    const { columns, rows, busy, step } = this;
    const crowd = new Uint16Array(columns * rows);
    for (const mark of marks) if (mark.fits) { const cell = this.at(mark); crowd[cell] = crowd[cell]! + 1; }
    for (const { across, marks: limit, least } of PLACES) {
      const wide = Math.max(2, Math.round((across * this.largest) / step));
      const full: number[] = [];
      for (let y = 0; y < rows; y += 1) for (let x = 0; x < columns; x += 1) {
        const x1 = Math.min(columns, x + wide), y1 = Math.min(rows, y + wide);
        let sum = 0;
        for (let v = y; v < y1; v += 1) for (let u = x; u < x1; u += 1) if (!busy[v * columns + u]) sum += crowd[v * columns + u]!;
        if (sum < limit) continue;
        for (let v = y; v < y1; v += 1) for (let u = x; u < x1; u += 1) if (crowd[v * columns + u]! >= least) full.push(v * columns + u);
      }
      // Only now, so a crowd already set aside does not also condemn the calm paper round it.
      for (const cell of full) busy[cell] = 1;
    }
  }

  /** Touching busy cells are one place to a person. One row of them is a seam or a line, which nobody takes for dust. */
  areas(shrink: number): SpeckArea[] {
    const { columns, rows } = this, side = this.step * shrink;
    const left = Uint8Array.from(this.busy);
    const areas: SpeckArea[] = [];
    for (let i = 0; i < left.length; i += 1) {
      if (!left[i]) continue;
      const stack = [i];
      let x0 = columns, x1 = 0, y0 = rows, y1 = 0;
      left[i] = 0;
      while (stack.length > 0) {
        const at = stack.pop()!, x = at % columns, y = (at - x) / columns;
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        for (let v = Math.max(0, y - 1); v <= Math.min(rows - 1, y + 1); v += 1) for (let u = Math.max(0, x - 1); u <= Math.min(columns - 1, x + 1); u += 1) {
          const next = v * columns + u;
          if (left[next]) { left[next] = 0; stack.push(next); }
        }
      }
      if (x1 > x0 && y1 > y0) areas.push({ left: x0 * side, top: y0 * side, width: (x1 + 1 - x0) * side, height: (y1 + 1 - y0) * side });
    }
    return areas;
  }
}

export function findSpecks(image: SpeckImage): SpeckSearch {
  const shrink = shrinkFor(image.width, image.height);
  const w = Math.floor(image.width / shrink), h = Math.floor(image.height / shrink);
  const largest = largestMark(image.width, image.height) / shrink;
  const longest = Math.max(image.width, image.height) * 0.06 / shrink;
  const block = Math.max(5, Math.ceil(largest / 2.4));
  if (w < block * 5 || h < block * 5) return { finds: [], busyAreas: [] };
  const bw = Math.ceil(w / block), bh = Math.ceil(h / block);
  const luma = brightness(image, shrink, w, h);
  const diff = differences(luma, w, h, block, bw, bh);
  const grain = grainOfBlocks(diff, w, h, block, bw, bh);

  // Every connected mark, by growing from its clearest pixels.
  const seen = new Uint8Array(w * h);
  const hot = new Uint16Array(bw * bh);
  const marks: Mark[] = [];
  const stack: number[] = [];
  const found: number[] = [];
  const areaLimit = Math.max(largest * largest, longest * 3);
  for (let by = 0; by < bh; by += 1) for (let y = by * block; y < Math.min(h, (by + 1) * block); y += 1) for (let bx = 0; bx < bw; bx += 1) {
    const b = by * bw + bx;
    const seed = Math.max(FAINTEST * LEVEL * 1.3, SEED_OVER_GRAIN * grain[b]!), floor = Math.max(FAINTEST * LEVEL * 0.6, GROW_OVER_GRAIN * grain[b]!);
    for (let x = bx * block, p = y * w + x, end = Math.min(w, (bx + 1) * block); x < end; x += 1, p += 1) {
      const d = diff[p]!;
      if (d < seed && d > -seed) continue;
      hot[b] = hot[b]! + 1;
      if (seen[p]) continue;
      const dark = d < 0;
      found.length = 0;
      stack.push(p);
      seen[p] = 2;
      let rim = false;
      while (stack.length > 0) {
        const q = stack.pop()!;
        found.push(q);
        const qx = q % w, qy = (q - qx) / w;
        if (qx === 0 || qy === 0 || qx === w - 1 || qy === h - 1) { rim = true; continue; }
        for (let j = -w; j <= w; j += w) for (let i = -1; i <= 1; i += 1) {
          const r = q + j + i;
          if (seen[r]) continue;
          const e = diff[r]!;
          if (dark ? e < -floor : e > floor) { seen[r] = 2; stack.push(r); }
        }
      }
      if (!rim && found.length >= 3 && found.length <= areaLimit) {
        const mark = describeMark(Int32Array.from(found), w, diff, seen, 2);
        // A line folded into a square is a letter far more often than it is lint.
        mark.fits = mark.long
          ? 2 * mark.halfLength <= longest && mark.thickness <= Math.max(3, largest * 0.22) && mark.halfLength >= 2 * mark.halfWidth
          : 2 * mark.halfLength <= largest;
        // Clumps of grain are not marks, and must not make a calm wall look crowded.
        if ((mark.contrast * LEVEL / Math.max(LEVEL, grain[b]!)) * Math.sqrt(found.length) > 11) marks.push(mark);
      }
      for (const q of found) seen[q] = 1;
    }
  }

  const cellSize = Math.max(16, Math.round(largest * 2)), cellColumns = Math.ceil(w / cellSize);
  const cells = new Map<number, number[]>();
  marks.forEach((mark, index) => {
    const cell = Math.floor(Math.max(0, mark.y) / cellSize) * cellColumns + Math.floor(Math.max(0, mark.x) / cellSize);
    const list = cells.get(cell);
    if (list) list.push(index); else cells.set(cell, [index]);
  });
  // Texture and print are judged as places, before any single mark in them is.
  const places = new BusyPlaces(w, h, largest);
  places.count(marks);

  const judged: { mark: Mark; score: number }[] = [];
  marks.forEach((mark, index) => {
    if (!mark.fits || places.holds(mark)) return;
    const bx = Math.floor(mark.x / block), by = Math.floor(mark.y / block);
    // Print, seams and edges nearby: clear pixels that are not this mark's own.
    const reach = Math.max(2, Math.ceil((mark.halfLength + largest * 0.6) / block));
    let clear = 0, blocks = 0;
    for (let v = Math.max(0, by - reach); v <= Math.min(bh - 1, by + reach); v += 1) for (let u = Math.max(0, bx - reach); u <= Math.min(bw - 1, bx + reach); u += 1) {
      clear += hot[v * bw + u]!; blocks += 1;
    }
    const alone = 1 - ramp((clear - mark.pixels.length) / (blocks * block * block), 0.006, 0.03);
    if (alone <= 0) return;
    const surround = judgeSurround(mark, luma, w, h, grain[Math.min(bh - 1, by) * bw + Math.min(bw - 1, bx)]!);
    if (surround <= 0) return;
    const background = luma[mark.pixels[0]!]! / LEVEL - diff[mark.pixels[0]!]! / LEVEL;
    const score = surround * alone * looksAccidental(mark, background, shrink);
    if (score < 0.06 || isHoleInPrint(mark, background, luma, w, h, grain[Math.min(bh - 1, by) * bw + Math.min(bw - 1, bx)]!) || belongsToPattern(mark, marks, cells, cellSize, cellColumns, index, largest) || standsInColumnOrRow(mark, marks, w, h)) return;
    judged.push({ mark, score });
  });

  const finds = judged
    .sort((a, b) => b.score - a.score).slice(0, MAX_SPECKS)
    .map(({ mark, score }) => publishFind(mark, score, shrink, w, image));
  return { finds, busyAreas: places.areas(shrink) };
}

