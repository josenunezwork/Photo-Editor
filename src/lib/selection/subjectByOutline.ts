// A product of nearly the backdrop's own colour: a white mug on a white table, paper on paper. Colour says nothing
// there, and a difference in brightness is as often shade. What is left is the outline: a product's is sharp, however
// faint, and a shadow's is soft. A place is product when nearly every way out of it meets such an edge.

import { squareMost, withoutPatternedWall } from './subjectAcrossSurfaces';

interface Photo { readonly width: number; readonly height: number; readonly data: Uint8Array | Uint8ClampedArray }

/** Longest side of the grid. */
const GRID = 360;
/** Half the length an edge is read along, and how far from it on either side: near, and far enough to tell a ramp from a step. */
const ALONG = 4, NEAR = 1, WIDE = 3;
/** A step changes no more over the wide distance than this many times the near one; a soft shadow does. */
const RAMP = 1.4;
/** Faintest edge, in levels and in noises of the photo's own border. */
const LEAST_EDGE = 0.7, OVER_NOISE = 4;
/** An edge this much fainter than one within so many cells is its echo. */
const ECHO = 0.35, ECHO_REACH = 6;
/** Ways out, of 16, that must meet an edge for product, and at most for backdrop. */
const CLOSED = 15, OPEN = 10;
const ROUNDS = 260;
/** Smallest and largest share of the photo, and of a second product beside it. */
const LEAST_AREA = 0.015, MOST_AREA = 0.7, SECOND_PIECE = 0.15;
/** Share of the outline that must lie on such an edge. */
const LEAST_ON_EDGE = 0.95;

/** An opening behind a handle: thickest handle and smallest opening as shares of the photo, largest as a share of the product, how much of its rim is handle, and how near its colour lies to the outside just across, in levels. */
const HANDLE = 0.08, LEAST_OPENING = 0.0006, MOST_OPENING = 0.2, HANDLE_RIM = 0.35, SAME_GROUND = 2.5;

const WAYS = [[1, 0], [2, 1], [1, 1], [1, 2], [0, 1], [-1, 2], [-1, 1], [-2, 1], [-1, 0], [-2, -1], [-1, -1], [-1, -2], [0, -1], [1, -2], [1, -1], [2, -1]] as const;

export interface SubjectByOutline { readonly width: number; readonly height: number; /** 255 inside the product, 0 outside. */ readonly seed: Uint8Array; readonly onEdge: number }

function sharpEdges(rgb: Float32Array, w: number, h: number): Uint8Array {
  const n = w * h, strength = new Float32Array(n), raw = new Float32Array(n), way = new Uint8Array(n), margin = WIDE + ALONG + 1;
  const lines = new Float32Array(n * 3);
  for (let d = 0; d < 8; d += 1) {
    const nx = Math.cos(d * Math.PI / 8), ny = Math.sin(d * Math.PI / 8), steps: number[] = [];
    for (let k = -ALONG; k <= ALONG; k += 1) steps.push((Math.round(nx * k) * w - Math.round(ny * k)) * 3);
    // First the mean along the edge at every place, then its change across.
    for (let y = ALONG; y < h - ALONG; y += 1) for (let i = (y * w + ALONG) * 3, last = (y * w + w - ALONG) * 3; i < last; i += 1) {
      let sum = 0;
      for (let k = 0; k < steps.length; k += 1) sum += rgb[i + steps[k]!]!;
      lines[i] = sum;
    }
    const near = (Math.round(ny * NEAR) * w + Math.round(nx * NEAR)) * 3, wide = (Math.round(ny * WIDE) * w + Math.round(nx * WIDE)) * 3, unit = Math.sqrt(3) * (ALONG * 2 + 1);
    for (let y = margin; y < h - margin; y += 1) for (let i = y * w + margin, last = y * w + w - margin; i < last; i += 1) {
      const p = i * 3, a = lines[p + near]! - lines[p - near]!, b = lines[p + near + 1]! - lines[p - near + 1]!, c = lines[p + near + 2]! - lines[p - near + 2]!, change = Math.sqrt(a * a + b * b + c * c) / unit;
      if (change > raw[i]!) raw[i] = change;
      if (change <= strength[i]!) continue;
      const e = lines[p + wide]! - lines[p - wide]!, f = lines[p + wide + 1]! - lines[p - wide + 1]!, g = lines[p + wide + 2]! - lines[p - wide + 2]!;
      if (Math.sqrt(e * e + f * f + g * g) / unit <= change * RAMP) { strength[i] = change; way[i] = d; }
    }
  }
  // The strongest change within reach, along rows and then columns.
  let most = raw;
  for (const [step, size] of [[1, w], [w, h]] as const) {
    const from = most;
    most = from.slice();
    for (let i = 0; i < n; i += 1) {
      const k = step === 1 ? i % w : Math.floor(i / w);
      for (let d = Math.max(-ECHO_REACH, -k); d <= Math.min(ECHO_REACH, size - 1 - k); d += 1) if (from[i + d * step]! > most[i]!) most[i] = from[i + d * step]!;
    }
  }
  const rim: number[] = [], edge = new Uint8Array(n), band = margin + Math.round(Math.max(w, h) * 0.04);
  for (let y = margin; y < h - margin; y += 2) for (let x = margin; x < w - margin; x += 2) if (x < band || y < band || x >= w - band || y >= h - band) rim.push(strength[y * w + x]!);
  rim.sort((a, b) => a - b);
  const least = Math.max(LEAST_EDGE, rim[rim.length >> 1]! * OVER_NOISE);
  for (let y = 2; y < h - 2; y += 1) for (let x = 2; x < w - 2; x += 1) {
    const i = y * w + x, s = strength[i]!;
    if (s < least || s < most[i]! * ECHO) continue;
    const dx = Math.round(Math.cos(way[i]! * Math.PI / 8)), dy = Math.round(Math.sin(way[i]! * Math.PI / 8)) * w;
    if (s >= strength[i + dx + dy]! && s >= strength[i - dx - dy]!) edge[i] = 1;
  }
  return edge;
}

/** How many of the 16 ways out of each cell meet an edge. */
function waysClosed(edge: Uint8Array, w: number, h: number): Uint8Array {
  const n = w * h, closed = new Uint8Array(n), met = new Uint8Array(n), wall = edge.slice();
  for (let i = w; i < n - w; i += 1) if (!edge[i] && (edge[i - 1]! + edge[i + 1]! + edge[i - w]! + edge[i + w]!) > 0) wall[i] = 1;
  for (const [dx, dy] of WAYS) {
    met.fill(0);
    const hx = Math.trunc(dx / 2), hy = Math.trunc(dy / 2);
    for (let row = 0; row < h; row += 1) {
      const y = dy > 0 ? h - 1 - row : row;
      for (let col = 0; col < w; col += 1) {
        const x = dx > 0 ? w - 1 - col : col, i = y * w + x, tx = x + dx, ty = y + dy;
        if (tx < 0 || ty < 0 || tx >= w || ty >= h) continue;
        const j = ty * w + tx;
        if (met[j] || wall[j] || wall[(y + hy) * w + x + hx] && (hx || hy)) { met[i] = 1; closed[i]! += 1; }
      }
    }
  }
  return closed;
}

/** The connected pieces of `on`, largest first. */
function pieces(on: (i: number) => boolean, n: number, w: number): number[][] {
  const seen = new Uint8Array(n), found: number[][] = [];
  for (let start = 0; start < n; start += 1) {
    if (seen[start] || !on(start)) continue;
    const cells = [start]; seen[start] = 1;
    for (let k = 0; k < cells.length; k += 1) for (const j of [cells[k]! - 1, cells[k]! + 1, cells[k]! - w, cells[k]! + w]) if (j >= 0 && j < n && !seen[j] && on(j)) { seen[j] = 1; cells.push(j); }
    found.push(cells);
  }
  return found.sort((a, b) => b.length - a.length);
}

/** Clears the ground seen between a product and its handle: held by edges, and the same as the outside just across the handle. */
function openHandles(seed: Uint8Array, edge: Uint8Array, rgb: Float32Array, w: number, n: number, area: number, reach: number): void {
  // Read one cell clear of every edge, so that a gap in one does not join the opening to the product.
  const clear = (i: number): boolean => seed[i]! > 0 && !(edge[i] || edge[i - 1] || edge[i + 1] || edge[i - w] || edge[i + w]);
  for (const cells of pieces(clear, n, w)) {
    if (cells.length > area * MOST_OPENING) continue;
    if (cells.length < n * LEAST_OPENING) break;
    const own = new Set(cells), apart: number[] = [];
    let rim = 0;
    for (const i of cells) for (const d of [-1, 1, -w, w]) {
      if (own.has(i + d)) continue;
      rim += 1;
      let k = 1, held = 0;
      for (; k <= reach && seed[i + d * k]; k += 1) held |= edge[i + d * k]!;
      const a = (i - d * 2) * 3, b = (i + d * (k + 2)) * 3;
      if (held && k <= reach && a >= 0 && a < n * 3 && b >= 0 && b < n * 3) apart.push(Math.max(Math.abs(rgb[a]! - rgb[b]!), Math.abs(rgb[a + 1]! - rgb[b + 1]!), Math.abs(rgb[a + 2]! - rgb[b + 2]!)));
    }
    apart.sort((a, b) => a - b);
    if (apart.length < rim * HANDLE_RIM || apart[apart.length >> 1]! > SAME_GROUND) continue;
    for (const i of cells) for (const j of [i, i - 1, i + 1, i - w, i + w]) seed[j] = 0;
  }
}

/** The one product a photo shows by its outline alone, or null. */
export function findSubjectByOutline(photo: Photo): SubjectByOutline | null {
  const { width, height, data } = photo, scale = Math.min(1, GRID / Math.max(width, height)), w = Math.round(width * scale), h = Math.round(height * scale), n = w * h;
  if (w < 64 || h < 64) return null;
  const rgb = new Float32Array(n * 3), count = new Uint32Array(n);
  for (let y = 0, p = 0; y < height; y += 1) {
    const row = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w;
    for (let x = 0; x < width; x += 1, p += 4) {
      const g = row + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
      rgb[g * 3]! += data[p]!; rgb[g * 3 + 1]! += data[p + 1]!; rgb[g * 3 + 2]! += data[p + 2]!; count[g]! += 1;
    }
  }
  for (let i = 0; i < n * 3; i += 1) rgb[i]! /= Math.max(1, count[Math.floor(i / 3)]!);
  const found = outlined(rgb, rgb, w, h), plain = found ? null : withoutPatternedWall(rgb, w, h);
  return found ?? (plain && outlined(plain, rgb, w, h));
}

/** `lines` is what edges are looked for in: the photo itself, or what is left of it once wall and table are taken away. */
function outlined(lines: Float32Array, rgb: Float32Array, w: number, h: number): SubjectByOutline | null {
  const n = w * h;
  const edge = sharpEdges(lines, w, h), closed = waysClosed(edge, w, h), value = new Float32Array(n), word = new Float32Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i % w, y = (i - x) / w;
    if (x < 2 || y < 2 || x >= w - 2 || y >= h - 2) word[i] = 1;
    else if (closed[i]! >= CLOSED) { word[i] = 0.05; value[i] = 1; }
    else if (closed[i]! <= OPEN) word[i] = 0.05;
  }
  const product = value.slice();
  for (let round = 0; round < ROUNDS; round += 1) for (let half = 0; half < 2; half += 1) for (let y = 1; y < h - 1; y += 1) for (let x = 1 + ((y + half) & 1); x < w - 1; x += 2) {
    const i = y * w + x, here = edge[i] ? 0.01 : 1, l = edge[i - 1] ? 0.01 : here, r = edge[i + 1] ? 0.01 : here, u = edge[i - w] ? 0.01 : here, d = edge[i + w] ? 0.01 : here, own = word[i]!;
    const next = (l * value[i - 1]! + r * value[i + 1]! + u * value[i - w]! + d * value[i + w]! + own * product[i]!) / (l + r + u + d + own);
    value[i] = value[i]! + 1.8 * (next - value[i]!);
  }
  const [largest, second] = pieces(i => value[i]! >= 0.5, n, w);
  if (!largest || largest.length < n * LEAST_AREA || largest.length > n * MOST_AREA || (second && second.length > largest.length * SECOND_PIECE)) return null;
  const seed = new Uint8Array(n);
  for (const i of largest) seed[i] = 255;
  let outline = 0, held = 0;
  for (const i of largest) {
    if (seed[i - 1] && seed[i + 1] && seed[i - w] && seed[i + w]) continue;
    outline += 1;
    let near = 0;
    for (let dy = -2; dy <= 2; dy += 1) for (let dx = -2; dx <= 2; dx += 1) near |= edge[i + dy * w + dx] ?? 0;
    held += near;
  }
  const onEdge = held / Math.max(1, outline);
  if (onEdge < LEAST_ON_EDGE) return null;
  openHandles(seed, edge, rgb, w, n, largest.length, Math.round(Math.max(w, h) * HANDLE));
  return { width: w, height: h, seed, onEdge };
}

/** Thinnest piece that is taken over from an outline, as a share of the photo: a thinner one is the two edges lying apart. */
const LEAST_THICK = 0.012;
/** Share of the product that the old answer may have beside it, print that sticks out say; with more it holds shade, and the outline alone is better. */
const MOST_BESIDE = 0.025;
/** Side the pieces are looked for at. */
const JOIN_SIDE = 750;

/**
 * An answer whose edge is sharp but that lacks whole pieces of the product, together with those pieces from `outlined`.
 * Loose bits of `mask` outside the product, a mark in a corner say, go. All are 0 to 255 at the photo's size.
 */
export function joinOutlined(mask: Uint8Array, outlined: Uint8Array, width: number, height: number): Uint8Array {
  const scale = Math.min(1, JOIN_SIDE / Math.max(width, height)), w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale)), n = w * h;
  const old = new Uint8Array(n), whole = new Uint8Array(n);
  for (let i = 0; i < n; i += 1) {
    const x = i % w, from = Math.floor(((i - x) / w + 0.5) * height / h) * width + Math.floor((x + 0.5) * width / w);
    old[i] = Number(mask[from]! >= 128); whole[i] = Number(outlined[from]! >= 128);
  }
  const thick = Math.max(2, Math.round(Math.max(w, h) * LEAST_THICK / 2)), lacks = whole.map((v, i) => Number(v && !old[i]));
  // Grown a little further than it was shrunk, so that no seam is left between a piece and the old edge.
  const added = squareMost(squareMost(lacks, w, h, thick, 0), w, h, thick + 2, 1), kept = new Uint8Array(n);
  let beside = 0;
  for (const cells of pieces(i => old[i]! > 0, n, w)) {
    let inside = 0;
    for (const i of cells) inside += whole[i]!;
    if (inside * 2 >= cells.length) { beside += cells.length - inside; for (const i of cells) kept[i] = 1; }
  }
  if (beside > whole.reduce((sum, v) => sum + v, 0) * MOST_BESIDE) return outlined;
  // Slivers shut in between a piece and the old edge.
  for (const cells of pieces(i => !kept[i] && !added[i], n, w)) if (cells.every(i => whole[i])) for (const i of cells) added[i] = 1;
  const near = squareMost(kept, w, h, 2, 1), grown = squareMost(added, w, h, 1, 1), out = new Uint8Array(mask.length);
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const i = y * width + x, at = Math.min(h - 1, Math.floor((y + 0.5) * h / height)) * w + Math.min(w - 1, Math.floor((x + 0.5) * w / width));
    out[i] = Math.max(near[at] ? mask[i]! : 0, grown[at] ? outlined[i]! : 0);
  }
  return out;
}
