import { boxBlurSeparable } from '@/lib/pixelOps/scalarFieldFilter';

import type { CurvePt } from './coloringPageCurves';

/**
 * The closed fields of a coloring page. A line belongs where the two sides of it differ as a whole, not where a
 * brightness jumps: every place is asked, in eight directions, how far the mean color on one side lies from the mean on
 * the other, measured against how restless each side is. Wicker, knit, grass and hair cancel out that way, the rim of the
 * basket does not. Fields grow in the quiet places until they meet on the strongest line between them, and then the
 * weakest borders go, one after the other, until only those are left that the page is asked to show.
 */

/** Lightness and the two tints, tints already weighed so that a step in any of them looks the same. */
export type LabPlanes = readonly [Float32Array, Float32Array, Float32Array];

export interface LineEvidence { readonly strength: Float32Array; readonly turn: Uint8Array }

export const TURNS = 8;
/** How much a restless side takes away from a difference. */
const RESTLESS = 1.5;
/** From this far apart on, the mean colors of two fields say that they are two things. */
const OTHER_STUFF = 0.12;

/** How surely a line runs through each pixel, about 0 to 0.6, and its direction (0 to 7, in eighths of a half turn). */
export function lineEvidence(lab: LabPlanes, w: number, h: number, reach: number): LineEvidence {
  const n = w * h;
  const blur = Math.max(1, Math.round(reach * 0.45));
  const square = new Float32Array(n);
  for (let i = 0; i < n; i += 1) square[i] = lab[0][i]! ** 2 + lab[1][i]! ** 2 + lab[2][i]! ** 2;
  const [l, a, b, q] = [...lab, square].map((plane) => boxBlurSeparable(plane, w, h, blur)) as [Float32Array, Float32Array, Float32Array, Float32Array];
  const strength = new Float32Array(n); const turn = new Uint8Array(n);
  const steps = Array.from({ length: TURNS }, (_, k) => {
    const angle = (k * Math.PI) / TURNS; const tx = Math.cos(angle); const ty = Math.sin(angle);
    return [-1, 0, 1].map((along) => [
      Math.round(-ty * reach * 0.75 + tx * along * reach), Math.round(tx * reach * 0.75 + ty * along * reach),
      Math.round(ty * reach * 0.75 + tx * along * reach), Math.round(-tx * reach * 0.75 + ty * along * reach),
    ] as const);
  });
  const clampX = (x: number) => (x < 0 ? 0 : x >= w ? w - 1 : x); const clampY = (y: number) => (y < 0 ? 0 : y >= h ? h - 1 : y);
  const rim = Math.ceil(reach * 1.8);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const i = y * w + x; const free = x >= rim && y >= rim && x < w - rim && y < h - rim;
    let best = 0; let bestTurn = 0;
    for (let k = 0; k < TURNS; k += 1) {
      let l1 = 0; let a1 = 0; let b1 = 0; let q1 = 0; let l2 = 0; let a2 = 0; let b2 = 0; let q2 = 0;
      for (const [x1, y1, x2, y2] of steps[k]!) {
        const p = free ? i + y1 * w + x1 : clampY(y + y1) * w + clampX(x + x1); const r = free ? i + y2 * w + x2 : clampY(y + y2) * w + clampX(x + x2);
        l1 += l[p]!; a1 += a[p]!; b1 += b[p]!; q1 += q[p]!; l2 += l[r]!; a2 += a[r]!; b2 += b[r]!; q2 += q[r]!;
      }
      const apart = Math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2) / 3;
      if (apart <= best) continue;
      const restless = Math.sqrt(Math.max(0, (q1 + q2) / 6 - (l1 * l1 + a1 * a1 + b1 * b1 + l2 * l2 + a2 * a2 + b2 * b2) / 18));
      const sure = (apart * apart) / (apart + RESTLESS * restless + 1e-6);
      if (sure > best) { best = sure; bestTurn = k; }
    }
    strength[i] = best; turn[i] = bestTurn;
  }
  return { strength, turn };
}

/** Grows fields from every quiet place, lowest evidence first, until each pixel has one. */
function floodFields(evidence: Float32Array, w: number, h: number): { fields: Int32Array<ArrayBuffer>; count: number } {
  const n = w * h; const LEVELS = 512;
  const level = new Uint16Array(n);
  for (let i = 0; i < n; i += 1) level[i] = Math.min(LEVELS - 1, Math.floor(Math.sqrt(evidence[i]! / 0.6) * LEVELS));
  const fields = new Int32Array(n).fill(-1);
  const first = new Int32Array(LEVELS).fill(-1); const last = new Int32Array(LEVELS).fill(-1); const next = new Int32Array(n).fill(-1);
  const put = (p: number, at: number) => { if (last[at]! < 0) first[at] = p; else next[last[at]!] = p; last[at] = p; next[p] = -1; };
  const around = (p: number, visit: (q: number) => void) => { const x = p % w; if (x > 0) visit(p - 1); if (x < w - 1) visit(p + 1); if (p >= w) visit(p - w); if (p < n - w) visit(p + w); };
  // A field starts at each flat floor that no lower ground touches.
  const seen = new Uint8Array(n); const stack = new Int32Array(n); let count = 0;
  for (let s = 0; s < n; s += 1) if (!seen[s]) {
    let size = 1; let floor = true; stack[0] = s; seen[s] = 1; const lv = level[s]!;
    for (let k = 0; k < size; k += 1) around(stack[k]!, (q) => { if (level[q]! < lv) floor = false; else if (level[q] === lv && !seen[q]) { seen[q] = 1; stack[size++] = q; } });
    if (floor) { for (let k = 0; k < size; k += 1) { fields[stack[k]!] = count; put(stack[k]!, lv); } count += 1; }
  }
  for (let at = 0; at < LEVELS; at += 1) for (let p = first[at]!; p >= 0; p = first[at]!) {
    first[at] = next[p]!; if (first[at]! < 0) last[at] = -1;
    around(p, (q) => { if (fields[q]! < 0) { fields[q] = fields[p]!; put(q, Math.max(at, level[q]!)); } });
  }
  return { fields, count };
}

interface Shared { sum: number; length: number }
export interface MeltOptions {
  /** Borders whose mean evidence stays below this go. */
  readonly keep: number;
  /** Fields smaller than this many pixels count for less the smaller they are. */
  readonly calmArea: number;
  /** ...and so do fields narrower than this: the welt of a cushion is one line, not two. */
  readonly calmWidth: number;
}

/** The photo as closed fields, numbered from 0. */
export function closedFields({ strength: evidence, turn }: LineEvidence, lab: LabPlanes, w: number, h: number, { keep, calmArea, calmWidth }: MeltOptions): Int32Array<ArrayBuffer> {
  const { fields, count } = floodFields(evidence, w, h);
  const area = new Float64Array(count); const edge = new Float64Array(count); const color = lab.map(() => new Float64Array(count)); const borders = Array.from({ length: count }, () => new Map<number, Shared>());
  const touch = (p: number, q: number) => {
    const a = fields[p]!; const b = fields[q]!; if (a === b) return;
    let border = borders[a]!.get(b); if (!border) { border = { sum: 0, length: 0 }; borders[a]!.set(b, border); borders[b]!.set(a, border); }
    const at = evidence[p]! >= evidence[q]! ? p : q;
    border.sum += evidence[at]! * along(at, a, b); border.length += 1; edge[a]! += 1; edge[b]! += 1;
  };
  // A border that runs across the line under it, a rung between two rails, owes its strength to the rails.
  const along = (p: number, a: number, b: number): number => {
    const px = p % w; const py = (p - px) / w; let ax = 0; let ay = 0; let an = 0; let bx = 0; let by = 0; let bn = 0;
    for (let y = Math.max(0, py - 3); y <= Math.min(h - 1, py + 3); y += 1) for (let x = Math.max(0, px - 3); x <= Math.min(w - 1, px + 3); x += 1) {
      const f = fields[y * w + x]!; if (f === a) { ax += x; ay += y; an += 1; } else if (f === b) { bx += x; by += y; bn += 1; }
    }
    const nx = bx / bn - ax / an; const ny = by / bn - ay / an; const size = Math.hypot(nx, ny); if (!(size > 0)) return 0;
    const angle = (turn[p]! * Math.PI) / TURNS; const facing = Math.abs(-Math.sin(angle) * nx + Math.cos(angle) * ny) / size;
    return facing * facing;
  };
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const p = y * w + x; const f = fields[p]!; area[f]! += 1; lab.forEach((plane, c) => { color[c]![f]! += plane[p]!; }); if (x < w - 1) touch(p, p + 1); if (y < h - 1) touch(p, p + w); }
  const home = Int32Array.from({ length: count }, (_, i) => i);
  // Two rows of a weave are the same stuff, however dark the gap between them.
  const alike = (a: number, b: number) => 0.45 + 0.55 * Math.min(1, Math.hypot(...color.map((sum) => sum[a]! / area[a]! - sum[b]! / area[b]!)) / OTHER_STUFF);
  const weight = (a: number, b: number, border: Shared) => (border.sum / border.length) * alike(a, b) * Math.min(1, (Math.min(area[a]!, area[b]!) / calmArea) ** 0.6)
    * Math.min(1, (2 * Math.min(area[a]! / edge[a]!, area[b]! / edge[b]!)) / calmWidth) ** 1.5;
  // A heap of [weight, a, b]; an entry whose border has changed since is met again with its new weight.
  const heap: (readonly [number, number, number])[] = [];
  const push = (entry: readonly [number, number, number]) => { let i = heap.length; heap.push(entry); while (i > 0) { const up = (i - 1) >> 1; if (heap[up]![0] <= entry[0]) break; heap[i] = heap[up]!; i = up; } heap[i] = entry; };
  const pop = () => { const top = heap[0]!; const end = heap.pop()!; const m = heap.length; if (m) { let i = 0; for (;;) { let c = i * 2 + 1; if (c >= m) break; if (c + 1 < m && heap[c + 1]![0] < heap[c]![0]) c += 1; if (heap[c]![0] >= end[0]) break; heap[i] = heap[c]!; i = c; } heap[i] = end; } return top; };
  borders.forEach((map, a) => map.forEach((border, b) => { if (a < b) push([weight(a, b, border), a, b]); }));
  while (heap.length) {
    const [was, a, b] = pop(); if (was >= keep) break;
    if (home[a] !== a || home[b] !== b) continue;
    const border = borders[a]!.get(b); if (!border) continue;
    if (Math.abs(weight(a, b, border) - was) > 1e-9) continue;
    const [into, gone] = area[a]! >= area[b]! ? [a, b] : [b, a];
    home[gone] = into; area[into]! += area[gone]!; for (const sum of color) sum[into]! += sum[gone]!; edge[into]! += edge[gone]! - 2 * border.length; borders[into]!.delete(gone);
    borders[gone]!.forEach((other, c) => {
      if (c === into) return;
      borders[c]!.delete(gone);
      const mine = borders[into]!.get(c);
      if (mine) { mine.sum += other.sum; mine.length += other.length; } else { borders[into]!.set(c, other); borders[c]!.set(into, other); }
    });
    borders[gone]!.clear();
    borders[into]!.forEach((other, c) => push([weight(into, c, other), into, c]));
  }
  const root = (i: number): number => { let r = i; while (home[r] !== r) r = home[r]!; return r; };
  const name = new Int32Array(count).fill(-1); let names = 0;
  for (let i = 0; i < w * h; i += 1) { const r = root(fields[i]!); if (name[r]! < 0) name[r] = names++; fields[i] = name[r]!; }
  return fields;
}

export interface Border { readonly closed: boolean; readonly isFrame: boolean; readonly left: number; readonly right: number; readonly strength: number; readonly points: CurvePt[] }

/** The borders between fields (-1 is outside of all), from crossing to crossing. */
export function traceBorders(regionMap: Int32Array, grad: Float32Array, w: number, h: number): Border[] {
  const sv = w + 1; const nv = sv * (h + 1);
  const at = (x: number, y: number) => (x < 0 || x >= w || y < 0 || y >= h ? -2 : regionMap[y * w + x]!);
  const edges: Array<[number, number, number, number, number, number]> = []; const deg = new Uint8Array(nv);
  const push = (u: number, v: number, l: number, r: number, g: number, f: number) => { edges.push([u, v, l, r, g, f]); deg[u]! += 1; deg[v]! += 1; };
  for (let y = 0; y <= h; y += 1) for (let x = 0; x < w; x += 1) { const l = at(x, y - 1); const r = at(x, y); if (l !== r && (l >= 0 || r >= 0)) push(y * sv + x, y * sv + x + 1, l, r, Math.max(y > 0 ? grad[(y - 1) * w + x]! : 0, y < h ? grad[y * w + x]! : 0), y === 0 || y === h ? 1 : 0); }
  for (let y = 0; y < h; y += 1) for (let x = 0; x <= w; x += 1) { const l = at(x, y); const r = at(x - 1, y); if (l !== r && (l >= 0 || r >= 0)) push(y * sv + x, (y + 1) * sv + x, l, r, Math.max(x < w ? grad[y * w + x]! : 0, x > 0 ? grad[y * w + x - 1]! : 0), x === 0 || x === w ? 1 : 0); }
  const nc = edges.length; const off = new Int32Array(nv + 1); for (let v = 0; v < nv; v += 1) off[v + 1] = off[v]! + deg[v]!;
  const cur = new Int32Array(off); const adj = new Int32Array(nc * 2);
  for (let e = 0; e < nc; e += 1) { adj[cur[edges[e]![0]]++] = e * 2; adj[cur[edges[e]![1]]++] = e * 2 + 1; }
  const nextH = new Int32Array(nc * 2).fill(-1); const junc = new Uint8Array(nv);
  for (let v = 0; v < nv; v += 1) if (deg[v]) {
    const vx = v % sv; const vy = (v - vx) / sv;
    if (deg[v] === 2 && !((vx === 0 || vx === w) && (vy === 0 || vy === h)) && edges[adj[off[v]!]! >> 1]![5] === edges[adj[off[v]! + 1]! >> 1]![5]) { const h0 = adj[off[v]!]!; const h1 = adj[off[v]! + 1]!; nextH[h0 ^ 1] = h1; nextH[h1 ^ 1] = h0; } else junc[v] = 1;
  }
  const vis = new Uint8Array(nc); const chains: Border[] = [];
  const emit = (halfs: number[], closed: boolean) => {
    const [, , l, r] = edges[halfs[0]! >> 1]!; let gSum = 0; let isFrame = true;
    const points = halfs.map((hk) => { const ed = edges[hk >> 1]!; gSum += ed[4]; if (!ed[5]) isFrame = false; const u = ed[hk & 1]!; return { x: u % sv, y: (u - (u % sv)) / sv }; });
    if (!closed) { const u = edges[halfs.at(-1)! >> 1]![(halfs.at(-1)! & 1) ^ 1]!; points.push({ x: u % sv, y: (u - (u % sv)) / sv }); }
    chains.push({ closed, isFrame, left: l, right: r, strength: gSum / Math.max(1, halfs.length), points });
  };
  for (let v = 0; v < nv; v += 1) if (junc[v]) for (let k = off[v]!; k < off[v + 1]!; k += 1) if (!vis[adj[k]! >> 1]) { const list: number[] = []; let hk = adj[k]!; while (hk >= 0) { vis[hk >> 1] = 1; list.push(hk); if (junc[edges[hk >> 1]![(hk & 1) ^ 1]!]) break; hk = nextH[hk]!; } emit(list, false); }
  for (let e = 0; e < nc; e += 1) if (!vis[e]) { const list: number[] = []; let hk = e * 2; do { vis[hk >> 1] = 1; list.push(hk); hk = nextH[hk]!; } while (hk >= 0 && hk !== e * 2); emit(list, true); }
  return chains;
}
