import { content, type Feature, type Point, type Region, type Row } from './contract';
import type { Box, Marker } from './design';

export interface Transform { scale: number; translateX: number; translateY: number }
/** Pixel squares extend half a pixel beyond their centres; touching a guard is refused. */
export const CLEARANCE = { halo: 4, pixelGuard: 0.5, candidates: 12, pairs: 144, maxDistanceInBadgeSides: 4 } as const;
export function project(r: Region, t: Transform): Region {
  return { left: r.left * t.scale + t.translateX, top: r.top * t.scale + t.translateY,
    right: r.right * t.scale + t.translateX, bottom: r.bottom * t.scale + t.translateY };
}
export function boxRegion(b: Box): Region { return { left: b.x, top: b.y, right: b.x + b.width, bottom: b.y + b.height }; }
export function badgeBox(m: Marker): Box {
  return { x: Math.round(m.centre.x - m.radius), y: Math.round(m.centre.y - m.radius), width: m.radius * 2, height: m.radius * 2 };
}
const expand = (r: Region, n: number): Region => ({ left: r.left - n, top: r.top - n, right: r.right + n, bottom: r.bottom + n });
export function touches(a: Region, b: Region): boolean {
  return a.left <= b.right && b.left <= a.right && a.top <= b.bottom && b.top <= a.bottom;
}
function inside(p: Point, r: Region): boolean { return p.x >= r.left && p.x <= r.right && p.y >= r.top && p.y <= r.bottom; }
function pointDistance(p: Point, a: Point, b: Point): number {
  const x = b.x - a.x, y = b.y - a.y, n = x * x + y * y;
  const t = n ? Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / n)) : 0;
  return Math.hypot(p.x - a.x - t * x, p.y - a.y - t * y);
}
export function segmentDistance(a: Point, b: Point, c: Point, d: Point): number {
  const cross = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const bounds = (p: Point, q: Point): Region => ({ left: Math.min(p.x, q.x), top: Math.min(p.y, q.y), right: Math.max(p.x, q.x), bottom: Math.max(p.y, q.y) });
  if (touches(bounds(a, b), bounds(c, d)) && cross(a, b, c) * cross(a, b, d) <= 0 && cross(c, d, a) * cross(c, d, b) <= 0) return 0;
  return Math.min(pointDistance(a, c, d), pointDistance(b, c, d), pointDistance(c, a, b), pointDistance(d, a, b));
}
export function leaderTouches(leader: [Point, Point], r: Region, radius = CLEARANCE.halo + CLEARANCE.pixelGuard): boolean {
  const [a, b] = leader;
  if (inside(a, r) || inside(b, r)) return true;
  const corners = [{ x: r.left, y: r.top }, { x: r.right, y: r.top }, { x: r.right, y: r.bottom }, { x: r.left, y: r.bottom }];
  return corners.some((p, i) => segmentDistance(a, b, p, corners[(i + 1) % 4]!) <= radius);
}
export function markerTouches(m: Marker, r: Region): boolean {
  return touches(expand(boxRegion(badgeBox(m)), CLEARANCE.pixelGuard), r) || leaderTouches(m.leader, r);
}
export function pairClear(a: Marker, b: Marker): boolean {
  const ar = boxRegion(badgeBox(a)), br = boxRegion(badgeBox(b));
  return !touches(expand(ar, 12), br) && !leaderTouches(a.leader, br) && !leaderTouches(b.leader, ar)
    && segmentDistance(...a.leader, ...b.leader) > 2 * (CLEARANCE.halo + CLEARANCE.pixelGuard);
}
function candidates(f: Feature, t: Transform, side: number, well: Box, protectedRegions: Region[], other: Region): Marker[] {
  const a = { x: f.anchor.x * t.scale + t.translateX, y: f.anchor.y * t.scale + t.translateY }, r = project(f.region, t), radius = side / 2;
  const gap = radius + 10;
  const centres: Point[] = [{ x: r.right + gap, y: r.top - gap }, { x: r.left - gap, y: r.top - gap },
    { x: r.right + gap, y: r.bottom + gap }, { x: r.left - gap, y: r.bottom + gap }];
  for (const extra of [0, side]) centres.push({ x: r.right + gap + extra, y: a.y }, { x: r.left - gap - extra, y: a.y },
    { x: a.x, y: r.top - gap - extra }, { x: a.x, y: r.bottom + gap + extra });
  const result: Marker[] = [], canvas = boxRegion(well);
  for (const c of centres) {
    const distance = Math.hypot(c.x - a.x, c.y - a.y);
    if (distance <= radius || distance > side * CLEARANCE.maxDistanceInBadgeSides) continue;
    const end = { x: c.x + (a.x - c.x) * radius / distance, y: c.y + (a.y - c.y) * radius / distance };
    const m: Marker = { anchor: a, centre: c, radius, leader: [a, end] }, b = expand(boxRegion(badgeBox(m)), CLEARANCE.pixelGuard);
    // Both the real integer badge and the complete rounded leader stroke must stay in the hero.
    if (b.left < canvas.left || b.top < canvas.top || b.right > canvas.right || b.bottom > canvas.bottom
      || ![a, end].every(p => inside(p, expand(canvas, -(CLEARANCE.halo + CLEARANCE.pixelGuard))))) continue;
    if (touches(b, r) || markerTouches(m, other) || protectedRegions.some(p => markerTouches(m, p))) continue;
    result.push(m);
  }
  return result;
}
/** Pair search is bounded and preserves both evidence anchors, including after an approved frame. */
export function protectedMarkers(row: Row, t: Transform, side: number, well: Box): [Marker, Marker] {
  const regions = row.heroKeepClear!.regions.map(r => project(r.bounds, t));
  const a = candidates(row.features[0], t, side, well, regions, project(row.features[1].region, t));
  const b = candidates(row.features[1], t, side, well, regions, project(row.features[0].region, t));
  for (const first of a) for (const second of b) if (pairClear(first, second)) return [first, second];
  content(false, 'no local marker pair clears approved hero regions and feature evidence');
}
export function assertInkClear(ink: Box, regions: Region[]): void {
  content(regions.every(r => !touches(expand(boxRegion(ink), CLEARANCE.pixelGuard), r)), 'text ink enters approved hero keep-clear region');
}
/** Check every protected output pixel against the pristine placed hero, before intentional overlays. */
export function preservation(out: Buffer, width: number, hero: Uint8Array, well: Box, row: Row, t: Transform) {
  return row.heroKeepClear!.regions.map(({ id, bounds }) => {
    const projected = project(bounds, t);
    const pixels = { left: Math.ceil(projected.left - 0.5), top: Math.ceil(projected.top - 0.5),
      right: Math.ceil(projected.right - 0.5), bottom: Math.ceil(projected.bottom - 0.5) };
    content(pixels.left >= well.x && pixels.top >= well.y && pixels.right <= well.x + well.width
      && pixels.bottom <= well.y + well.height, 'projected keep-clear pixels leave hero');
    let checkedPixels = 0;
    for (let y = pixels.top; y < pixels.bottom; y++) for (let x = pixels.left; x < pixels.right; x++) {
      const p = (y * width + x) * 4, q = ((y - well.y) * well.width + x - well.x) * 4;
      for (let c = 0; c < 4; c++) content(out[p + c] === hero[q + c], 'overlay changes a protected hero pixel');
      checkedPixels++;
    }
    content(checkedPixels > 0, 'keep-clear region projects below one pixel');
    return { id, bounds, projected, pixels, checkedPixels, changedPixels: 0, check: 'exact-pristine-hero-rgba' as const };
  });
}
