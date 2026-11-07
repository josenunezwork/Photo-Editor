import type { Box } from '../campaignEditions/layouts/policy';
import { content, type Feature, type Point, type Region, type Target } from './contract';
export type { Box };
const box = (x: number, y: number, width: number, height: number): Box => ({ x, y, width, height });
export function design(target: Target) {
  return target === 'landscape'
    ? { hero: box(48, 170, 990, 982), title: box(48, 20, 1504, 116),
      details: [box(1100, 176, 452, 300), box(1100, 706, 452, 300)],
      labels: [box(1186, 494, 366, 180), box(1186, 1014, 366, 180)], font: 56, titleFont: 72, marker: 78 }
    : { hero: box(42, 144, 1116, 650), title: box(42, 22, 1116, 104),
      details: [box(42, 838, 538, 250), box(620, 838, 538, 250)],
      labels: [box(106, 1104, 474, 82), box(684, 1104, 474, 82)], font: 42, titleFont: 64, marker: 56 };
}
export interface Crop { bounds: Region; scale: number; output: Box; originalToOutput: { scale: number; translateX: number; translateY: number } }
/** The evidence remains whole; a modest context margin prevents isolated, meaningless patches. */
export function cropFor(f: Feature, width: number, height: number, well: Box): Crop {
  const r = f.region, rw = r.right - r.left, rh = r.bottom - r.top;
  // No crop pixel is enlarged. Two-times evidence context is bounded below by the output grid.
  let cw = Math.max(well.width, Math.ceil(rw * 1.65)), ch = Math.max(well.height, Math.ceil(rh * 1.65));
  const aspect = well.width / well.height;
  if (cw / ch < aspect) cw = Math.ceil(ch * aspect); else ch = Math.ceil(cw / aspect);
  content(cw <= width && ch <= height && cw * ch <= width * height * 0.35, 'insufficient source pixels or distinct detail context');
  const left = Math.min(width - cw, Math.max(0, Math.round((r.left + r.right - cw) / 2)));
  const top = Math.min(height - ch, Math.max(0, Math.round((r.top + r.bottom - ch) / 2)));
  const bounds = { left, top, right: left + cw, bottom: top + ch };
  content(left <= r.left && top <= r.top && bounds.right >= r.right && bounds.bottom >= r.bottom, 'crop excludes evidence');
  const scale = Math.min(well.width / cw, well.height / ch);
  const x = well.x + Math.floor((well.width - cw * scale) / 2), y = well.y + Math.floor((well.height - ch * scale) / 2);
  return { bounds, scale, output: box(x, y, cw * scale, ch * scale),
    originalToOutput: { scale, translateX: x - left * scale, translateY: y - top * scale } };
}
export interface Marker { anchor: Point; centre: Point; radius: number; leader: [Point, Point] }
export function markerFor(f: Feature, transform: { scale: number; translateX: number; translateY: number }, radius: number,
  canvas: Box, other?: Marker, protectedFeature?: Feature): Marker {
  const t = transform, a = { x: f.anchor.x * t.scale + t.translateX, y: f.anchor.y * t.scale + t.translateY };
  const r = f.region, l = r.left * t.scale + t.translateX, right = r.right * t.scale + t.translateX;
  const top = r.top * t.scale + t.translateY, bottom = r.bottom * t.scale + t.translateY;
  const candidates = [{ x: right + radius + 10, y: top - radius - 10 }, { x: l - radius - 10, y: top - radius - 10 },
    { x: right + radius + 10, y: bottom + radius + 10 }, { x: l - radius - 10, y: bottom + radius + 10 }];
  for (const c of candidates) {
    if (c.x - radius < canvas.x || c.y - radius < canvas.y || c.x + radius >= canvas.x + canvas.width || c.y + radius >= canvas.y + canvas.height) continue;
    if (other && (Math.hypot(c.x - other.centre.x, c.y - other.centre.y) < radius * 2 + 12
      || crosses(a, c, other.leader[0], other.leader[1]))) continue;
    if (protectedFeature) {
      const p = protectedFeature.region, x0 = p.left * t.scale + t.translateX, x1 = p.right * t.scale + t.translateX;
      const y0 = p.top * t.scale + t.translateY, y1 = p.bottom * t.scale + t.translateY;
      if (c.x + radius > x0 && c.x - radius < x1 && c.y + radius > y0 && c.y - radius < y1) continue;
      const corners = [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
      if (corners.some((p, j) => crosses(a, c, p, corners[(j + 1) % 4]!))) continue;
    }
    const d = Math.hypot(c.x - a.x, c.y - a.y), end = { x: c.x + (a.x - c.x) * radius / d, y: c.y + (a.y - c.y) * radius / d };
    return { anchor: a, centre: c, radius, leader: [a, end] };
  }
  throw new Error('marker-placement-hold');
}
export function crosses(a: Point, b: Point, c: Point, d: Point): boolean {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0;
}
