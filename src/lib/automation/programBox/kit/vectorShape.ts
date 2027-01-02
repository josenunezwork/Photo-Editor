/**
 * Rasterizes a Photoshop solid-color vector shape from its Bezier paths with 4x4 supersampling,
 * so scaled shapes stay both live vector paths and sharp in their stored pixels.
 */
import type { BezierPath, Color, Layer as PsdLayer } from 'ag-psd';

import { blankPicture, type Picture } from './pictures';

interface Edge { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number; readonly dir: 1 | -1 }
interface FlatPath { readonly edges: readonly Edge[]; readonly operation: BezierPath['operation']; readonly fillRule: BezierPath['fillRule'] }

const SUB = 4;
const MOST_PIXELS = 30_000 * 30_000;

function rgbOf(color: Color | undefined): readonly [number, number, number] | null {
  if (!color) return null;
  if ('r' in color) return [Math.round(color.r), Math.round(color.g), Math.round(color.b)];
  if ('fr' in color) return [Math.round(color.fr * 255), Math.round(color.fg * 255), Math.round(color.fb * 255)];
  return null;
}

/** Adaptive cubic Bezier flattening into line segments within ~0.15 px flatness. */
function flattenCubic(
  x0: number, y0: number, x1: number, y1: number, x2: number, y2: number, x3: number, y3: number,
  out: [number, number][], depth = 0,
): void {
  const dx = x3 - x0, dy = y3 - y0;
  const d1 = Math.abs((x1 - x3) * dy - (y1 - y3) * dx);
  const d2 = Math.abs((x2 - x3) * dy - (y2 - y3) * dx);
  const flat = (d1 + d2) * (d1 + d2) <= 0.04 * (dx * dx + dy * dy);
  if (depth >= 8 || flat || (Math.abs(x1 - x0) + Math.abs(y1 - y0) < 0.01 && Math.abs(x2 - x3) + Math.abs(y2 - y3) < 0.01)) {
    out.push([x3, y3]);
    return;
  }
  const x01 = (x0 + x1) / 2, y01 = (y0 + y1) / 2;
  const x12 = (x1 + x2) / 2, y12 = (y1 + y2) / 2;
  const x23 = (x2 + x3) / 2, y23 = (y2 + y3) / 2;
  const x012 = (x01 + x12) / 2, y012 = (y01 + y12) / 2;
  const x123 = (x12 + x23) / 2, y123 = (y12 + y23) / 2;
  const x0123 = (x012 + x123) / 2, y0123 = (y012 + y123) / 2;
  flattenCubic(x0, y0, x01, y01, x012, y012, x0123, y0123, out, depth + 1);
  flattenCubic(x0123, y0123, x123, y123, x23, y23, x3, y3, out, depth + 1);
}

function flattenPath(path: BezierPath): FlatPath | null {
  const { knots, open } = path;
  if (open || knots.length < 2) return null;
  const points: [number, number][] = [];
  for (let i = 0; i < knots.length; i += 1) {
    const a = knots[i]!.points, b = knots[(i + 1) % knots.length]!.points;
    if (i === 0) points.push([a[2]!, a[3]!]);
    flattenCubic(a[2]!, a[3]!, a[4]!, a[5]!, b[0]!, b[1]!, b[2]!, b[3]!, points);
  }
  const edges: Edge[] = [];
  for (let i = 0; i < points.length - 1; i += 1) {
    const [ax, ay] = points[i]!, [bx, by] = points[i + 1]!;
    if (ay === by) continue;
    if (ay < by) edges.push({ x0: ax, y0: ay, x1: bx, y1: by, dir: 1 });
    else edges.push({ x0: bx, y0: by, x1: ax, y1: ay, dir: -1 });
  }
  return edges.length ? { edges, operation: path.operation ?? 'combine', fillRule: path.fillRule ?? 'non-zero' } : null;
}

/** Fills a 1-bit row coverage array (length = width * SUB) for one subpath at scanline y. */
function scanPath(path: FlatPath, y: number, left: number, subWidth: number, row: Uint8Array): void {
  row.fill(0);
  const xs: { x: number; dir: 1 | -1 }[] = [];
  for (const { dir, x0, x1, y0, y1 } of path.edges) {
    if (y < y0 || y >= y1) continue;
    xs.push({ x: x0 + (y - y0) * (x1 - x0) / (y1 - y0), dir });
  }
  if (xs.length < 2) return;
  xs.sort((a, b) => a.x - b.x);
  const isEvenOdd = path.fillRule === 'even-odd';
  let winding = 0;
  for (let i = 0; i < xs.length - 1; i += 1) {
    winding += xs[i]!.dir;
    const inside = isEvenOdd ? (winding & 1) !== 0 : winding !== 0;
    if (!inside) continue;
    const from = Math.max(0, Math.ceil((xs[i]!.x - left) * SUB - 0.5));
    const to = Math.min(subWidth, Math.ceil((xs[i + 1]!.x - left) * SUB - 0.5));
    for (let sx = from; sx < to; sx += 1) row[sx] = 1;
  }
}

export function rasterizeVectorShape(facts: PsdLayer): Picture | null {
  const { vectorFill, vectorMask, vectorStroke } = facts;
  if (!vectorMask || vectorMask.disable || vectorMask.invert) return null;
  if (vectorFill?.type !== 'color' || vectorStroke?.strokeEnabled) return null;
  const rgb = rgbOf(vectorFill.color);
  if (!rgb) return null;
  const paths = (vectorMask.paths ?? []).map(flattenPath).filter((one): one is FlatPath => one !== null);
  if (!paths.length || paths[0]!.operation === 'subtract') return null;

  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { edges } of paths) for (const { x0, x1, y0, y1 } of edges) {
    if (x0 < minX) minX = x0;
    if (x1 < minX) minX = x1;
    if (x0 > maxX) maxX = x0;
    if (x1 > maxX) maxX = x1;
    if (y0 < minY) minY = y0;
    if (y1 < minY) minY = y1;
    if (y0 > maxY) maxY = y0;
    if (y1 > maxY) maxY = y1;
  }
  const left = Math.floor(minX), top = Math.floor(minY), right = Math.ceil(maxX), bottom = Math.ceil(maxY);
  const width = right - left, height = bottom - top;
  if (width < 1 || height < 1 || width > 30_000 || height > 30_000 || width * height > MOST_PIXELS) return null;

  const subWidth = width * SUB;
  const acc = new Uint8Array(subWidth), cur = new Uint8Array(subWidth), counts = new Uint8Array(width);
  const out = blankPicture(width, height, left, top);
  const [r, g, b] = rgb;
  let inkLeft = width, inkTop = height, inkRight = 0, inkBottom = 0;

  for (let y = 0; y < height; y += 1) {
    counts.fill(0);
    for (let sy = 0; sy < SUB; sy += 1) {
      const scanY = top + y + (sy + 0.5) / SUB;
      acc.fill(0);
      for (const path of paths) {
        scanPath(path, scanY, left, subWidth, cur);
        const op = path.operation;
        if (op === 'subtract') { for (let i = 0; i < subWidth; i += 1) if (cur[i]) acc[i] = 0; }
        else if (op === 'intersect') { for (let i = 0; i < subWidth; i += 1) acc[i] = acc[i]! & cur[i]!; }
        else if (op === 'exclude') { for (let i = 0; i < subWidth; i += 1) acc[i] = acc[i]! ^ cur[i]!; }
        else { for (let i = 0; i < subWidth; i += 1) if (cur[i]) acc[i] = 1; }
      }
      for (let x = 0, sx = 0; x < width; x += 1, sx += SUB) {
        counts[x] = counts[x]! + acc[sx]! + acc[sx + 1]! + acc[sx + 2]! + acc[sx + 3]!;
      }
    }
    const rowAt = y * width * 4;
    for (let x = 0; x < width; x += 1) {
      const c = counts[x]!;
      if (!c) continue;
      const at = rowAt + x * 4;
      out.data[at] = r; out.data[at + 1] = g; out.data[at + 2] = b; out.data[at + 3] = Math.round(c * 255 / (SUB * SUB));
      if (x < inkLeft) inkLeft = x;
      if (x + 1 > inkRight) inkRight = x + 1;
      if (y < inkTop) inkTop = y;
      if (y + 1 > inkBottom) inkBottom = y + 1;
    }
  }
  if (inkRight <= inkLeft || inkBottom <= inkTop) return null;
  if (inkLeft === 0 && inkTop === 0 && inkRight === width && inkBottom === height) return out;
  const trimmed = blankPicture(inkRight - inkLeft, inkBottom - inkTop, left + inkLeft, top + inkTop);
  for (let y = inkTop; y < inkBottom; y += 1) {
    const from = (y * width + inkLeft) * 4;
    trimmed.data.set(out.data.subarray(from, from + trimmed.width * 4), (y - inkTop) * trimmed.width * 4);
  }
  return trimmed;
}
