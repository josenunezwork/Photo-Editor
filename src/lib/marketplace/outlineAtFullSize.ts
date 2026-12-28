interface Photo { readonly width: number; readonly height: number; readonly rgba: Uint8Array | Uint8ClampedArray }

/** The grid outlines are found on: one of its cells is the size of the steps an enlarged outline has. */
const FOUND_ON = 768;
/** Points of an outline lie this many pixels apart, and places across it are read this far apart. */
const APART = 2, FINE = 0.5;
/** An outline this much smaller than the largest, or an opening, is not walked. */
const SMALL_PART = 0.02, SMALL_OPENING = 0.0008;
/** Share of the photo's rim that is white (every channel at least 245) on a white ground, where outlines are found by color at full size. */
const WHITE = 245, WHITE_RIM = 0.85;
/** What one half pixel to the side costs from point to point, against a clear edge's 1. */
const BEND = 0.3;
/** Difference in Lab over three pixels from which the photo has an edge of its own. */
const CLEAR = 7;

/** A closed walk round one part or opening: x, y, x, y, along the sides of the pixels. `area` is negative for an opening. */
interface Ring { readonly points: Int32Array; readonly area: number }

/** Every ring round pixels of at least 128, with the inside on the right hand. */
function ringsOf(mask: Uint8Array, w: number, h: number): Ring[] {
  const inside = (x: number, y: number) => x >= 0 && y >= 0 && x < w && y < h && mask[y * w + x]! >= 128;
  const seen = new Uint8Array(w * h), rings: Ring[] = [];
  for (let sy = 0; sy < h; sy++) for (let sx = 0; sx < w; sx++) {
    // Each ring has a topmost side that runs to the right along the upper side of an inside pixel, or to the left under a pixel above an opening.
    if (mask[sy * w + sx]! < 128 || seen[sy * w + sx] || inside(sx, sy - 1)) continue;
    const points: number[] = [];
    let x = sx, y = sy, d = 0, twice = 0;
    do {
      if (d === 0) seen[y * w + x] = 1;
      points.push(x, y);
      const nx = x + (d === 0 ? 1 : d === 2 ? -1 : 0), ny = y + (d === 1 ? 1 : d === 3 ? -1 : 0);
      twice += x * ny - nx * y; x = nx; y = ny;
      // The two pixels ahead, left and right of the way.
      const left = d === 0 ? inside(x, y - 1) : d === 1 ? inside(x, y) : d === 2 ? inside(x - 1, y) : inside(x - 1, y - 1);
      const right = d === 0 ? inside(x, y) : d === 1 ? inside(x - 1, y) : d === 2 ? inside(x - 1, y - 1) : inside(x, y - 1);
      if (!right) d = (d + 1) % 4; else if (left) d = (d + 3) % 4;
    } while (x !== sx || y !== sy || d !== 0);
    rings.push({ points: Int32Array.from(points), area: twice / 2 });
  }
  return rings;
}

function smoothed(values: Float32Array, sigma: number): Float32Array {
  const n = values.length, r = Math.min(Math.ceil(sigma * 3), n - 1), out = new Float32Array(n), weight = Array.from({ length: r + 1 }, (_, k) => Math.exp(-k * k / (2 * sigma * sigma)));
  const all = weight.reduce((sum, v, k) => sum + (k ? 2 * v : v), 0);
  for (let i = 0; i < n; i++) {
    let sum = weight[0]! * values[i]!;
    for (let k = 1; k <= r; k++) sum += weight[k]! * (values[(i + k) % n]! + values[(i - k + n) % n]!);
    out[i] = sum / all;
  }
  return out;
}

const LINEAR = Float32Array.from({ length: 256 }, (_, v) => v <= 10 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4);
const root = (t: number) => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;

/** Lab of the photo between its pixels. */
function readLab({ width: w, height: h, rgba }: Photo, x: number, y: number, out: Float32Array, at: number): void {
  const u = Math.max(0, Math.min(w - 1.001, x - 0.5)), v = Math.max(0, Math.min(h - 1.001, y - 0.5)), x0 = Math.floor(u), y0 = Math.floor(v), fx = u - x0, fy = v - y0;
  const p = (y0 * w + x0) * 4, q = p + w * 4;
  let r = 0, g = 0, b = 0;
  for (const [i, part] of [[p, (1 - fx) * (1 - fy)], [p + 4, fx * (1 - fy)], [q, (1 - fx) * fy], [q + 4, fx * fy]] as const) {
    r += LINEAR[rgba[i]!]! * part; g += LINEAR[rgba[i + 1]!]! * part; b += LINEAR[rgba[i + 2]!]! * part;
  }
  const X = root((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.9505), Y = root(0.2126 * r + 0.7152 * g + 0.0722 * b), Z = root((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.089);
  out[at] = 116 * Y - 16; out[at + 1] = 500 * (X - Y); out[at + 2] = 200 * (Y - Z);
}

interface Line { readonly x: Float32Array; readonly y: Float32Array; /** 1 where the photo has an edge of its own. */ readonly clear: Float32Array }

/** The ring moved onto the photo's edge: each point at most `reach` along its normal, by the smoothest path along the strongest step of color. */
function onEdge(photo: Photo, ring: Ring, reach: number, cell: number): Line {
  const { points } = ring, steps = points.length / 2, n = Math.max(24, Math.round(steps / APART)), px = new Float32Array(n), py = new Float32Array(n);
  for (let i = 0; i < n; i++) { const k = Math.floor(i * steps / n) * 2; px[i] = points[k]!; py[i] = points[k + 1]!; }
  // The steps of the coarse grid go; a corner this rounds is found again across the outline.
  const sigma = Math.min(n / 12, Math.max(3, cell * 1.6)), x = smoothed(px, sigma), y = smoothed(py, sigma);
  const nx = new Float32Array(n), ny = new Float32Array(n), m = Math.round(reach / FINE) * 2 + 1, mid = (m - 1) / 2;
  for (let i = 0; i < n; i++) {
    const a = (i + 3) % n, b = (i - 3 + n) % n, gx = x[a]! - x[b]!, gy = y[a]! - y[b]!, l = Math.hypot(gx, gy) || 1;
    nx[i] = gy / l; ny[i] = -gx / l;
  }
  const lab = new Float32Array(n * m * 3);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) readLab(photo, x[i]! + nx[i]! * (j - mid) * FINE, y[i]! + ny[i]! * (j - mid) * FINE, lab, (i * m + j) * 3);
  // The step of color over three pixels across, evened out with the two neighbors along the way.
  const step = new Float32Array(n * m), span = 3, most = new Float32Array(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < m; j++) {
    const lo = Math.max(0, j - span), hi = Math.min(m - 1, j + span);
    let sum = 0;
    for (let c = 0; c < 3; c++) {
      let v = 0;
      for (const [k, part] of [[(i - 1 + n) % n, 0.25], [i, 0.5], [(i + 1) % n, 0.25]] as const) {
        const a = (k * m + lo) * 3 + c, b = (k * m + hi) * 3 + c, a1 = (k * m + Math.min(mid, lo + 1)) * 3 + c, b1 = (k * m + Math.max(mid, hi - 1)) * 3 + c;
        v += part * (lab[b]! + lab[b1]! - lab[a]! - lab[a1]!) / 2;
      }
      sum += v * v;
    }
    step[i * m + j] = Math.sqrt(sum);
    most[i] = Math.max(most[i]!, step[i * m + j]!);
  }
  const usual = Math.max(CLEAR, most.slice().sort()[Math.floor(n * 0.6)]!);
  const cost = (i: number, j: number) => -Math.min(1.5, step[i * m + j]! / usual) + 0.1 * ((j - mid) / mid) ** 2;
  // Walked twice round, so that the end meets the beginning.
  const came = new Int8Array(2 * n * m);
  let before = new Float32Array(m), now = new Float32Array(m);
  for (let j = 0; j < m; j++) before[j] = cost(0, j);
  for (let i = 1; i < 2 * n; i++) {
    for (let j = 0; j < m; j++) {
      let least = Infinity, from = 0;
      for (let k = -2; k <= 2; k++) { if (j + k < 0 || j + k >= m) continue; const v = before[j + k]! + BEND * Math.abs(k); if (v < least) { least = v; from = k; } }
      now[j] = least + cost(i % n, j); came[i * m + j] = from;
    }
    [before, now] = [now, before];
  }
  let j = before.indexOf(before.reduce((a, b) => Math.min(a, b)));
  const off = new Float32Array(n), clear = new Float32Array(n), half = Math.floor(n / 2);
  for (let i = 2 * n - 1; i > 0; i--) {
    if (i >= half && i < half + n) { off[i % n] = (j - mid) * FINE; clear[i % n] = step[(i % n) * m + j]! >= CLEAR ? 1 : 0; }
    j += came[i * m + j]!;
  }
  const even = smoothed(off, 1.5);
  for (let i = 0; i < n; i++) { x[i] = x[i]! + nx[i]! * even[i]!; y[i] = y[i]! + ny[i]! * even[i]!; }
  return { x, y, clear: smoothed(clear, 3) };
}

/** How much of each pixel lies inside the lines (0 to 255), openings taken out. */
function filled(lines: readonly { readonly x: Float32Array; readonly y: Float32Array }[], w: number, h: number): Uint8Array {
  const ROWS = 4, crossings: { at: number; way: number }[][] = Array.from({ length: h * ROWS }, () => []);
  for (const { x, y } of lines) for (let i = 0; i < x.length; i++) {
    const k = (i + 1) % x.length, down = y[k]! > y[i]!, [ax, ay, bx, by] = down ? [x[i]!, y[i]!, x[k]!, y[k]!] : [x[k]!, y[k]!, x[i]!, y[i]!];
    for (let r = Math.max(0, Math.ceil(ay * ROWS - 0.5)); r < h * ROWS && (r + 0.5) / ROWS < by; r++) crossings[r]!.push({ at: ax + (bx - ax) * ((r + 0.5) / ROWS - ay) / (by - ay), way: down ? 1 : -1 });
  }
  const out = new Uint8Array(w * h), row = new Float32Array(w);
  for (let y = 0; y < h; y++) {
    row.fill(0);
    for (let r = y * ROWS; r < (y + 1) * ROWS; r++) {
      const line = crossings[r]!.sort((a, b) => a.at - b.at);
      let turns = 0;
      for (let i = 0; i + 1 < line.length; i++) {
        turns += line[i]!.way;
        if (!turns) continue;
        const a = Math.max(0, line[i]!.at), b = Math.min(w, line[i + 1]!.at);
        for (let x = Math.floor(a); x < b; x++) row[x] = row[x]! + Math.min(b, x + 1) - Math.max(a, x);
      }
    }
    for (let x = 0; x < w; x++) out[y * w + x] = Math.min(255, Math.round(row[x]! / ROWS * 255));
  }
  return out;
}

export function isOnWhite({ width: w, height: h, rgba }: Photo): boolean {
  const rim = Math.max(3, Math.round(Math.min(w, h) * 0.03));
  let all = 0, white = 0;
  for (let y = 0; y < h; y += 2) for (let x = 0; x < w; x += 2) {
    if (y >= rim && y < h - rim && x >= rim && x < w - rim) continue;
    const p = (y * w + x) * 4;
    all++; if (Math.min(rgba[p]!, rgba[p + 1]!, rgba[p + 2]!) >= WHITE) white++;
  }
  return white >= all * WHITE_RIM;
}

/**
 * The same outline drawn on the photo's own edge at full size, or null on a white ground. Outlines are found on a small
 * grid, and enlarged they have steps, crumbs and bites. Which parts belong to the product does not change, and where the
 * photo shows no edge of its own the outline stays as it was.
 */
export function outlineAtFullSize(photo: Photo, mask: Uint8Array): Uint8Array | null {
  const { width: w, height: h } = photo;
  if (isOnWhite(photo)) return null;
  const cell = Math.max(w, h) / FOUND_ON, reach = Math.round(Math.max(5, Math.min(18, cell * 2.2 + 2))), rings = ringsOf(mask, w, h);
  const largest = rings.reduce((most, { area }) => Math.max(most, area), 0);
  const lines = rings.filter(({ area }) => area > 0 ? area >= largest * SMALL_PART : -area >= largest * SMALL_OPENING).map(ring => onEdge(photo, ring, reach, cell));
  if (!lines.length) return null;
  const drawn = filled(lines, w, h), trust = new Uint8Array(w * h), near = reach + Math.ceil(cell);
  for (const { x, y, clear } of lines) for (let i = 0; i < x.length; i++) {
    const value = 1 + Math.round(clear[i]! * 254);
    for (let v = Math.max(0, Math.floor(y[i]! - near)); v <= Math.min(h - 1, y[i]! + near); v++) for (let u = Math.max(0, Math.floor(x[i]! - near)); u <= Math.min(w - 1, x[i]! + near); u++) {
      if ((u + 0.5 - x[i]!) ** 2 + (v + 0.5 - y[i]!) ** 2 <= near * near && trust[v * w + u]! < value) trust[v * w + u] = value;
    }
  }
  const out = mask.slice();
  for (let i = 0; i < out.length; i++) if (trust[i]! >= 128) out[i] = drawn[i]!;
  return out;
}
