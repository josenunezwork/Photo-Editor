import { applyHomography, homographyFromUnitSquare, type QuadCorners } from '@/lib/homography';
import type { OldPhoto, RestoreFault } from '@/lib/restoreOldPhoto/restoreTypes';
import type { Point } from '@/model/types';

/** A ring is never smaller than this on screen, or one round a fine speck could not be seen; and how far an outline keeps from a line. */
const LEAST_RING = 6;
const BESIDE = 7;

const pathOf = (points: readonly Point[]): string => `M${points.map(({ x, y }) => `${x.toFixed(1)} ${y.toFixed(1)}`).join('L')}Z`;
const ring = ({ x, y }: Point, radius: number): string => `M${(x - radius).toFixed(1)} ${y.toFixed(1)}a${radius.toFixed(1)} ${radius.toFixed(1)} 0 1 0 ${(2 * radius).toFixed(1)} 0a${radius.toFixed(1)} ${radius.toFixed(1)} 0 1 0 ${(-2 * radius).toFixed(1)} 0`;

/** Once round a line: up one side of it and down the other. */
function round(points: readonly Point[]): string {
  const side = (way: 1 | -1) => points.map((p, i) => {
    const from = points[Math.max(0, i - 1)]!, to = points[Math.min(points.length - 1, i + 1)]!, long = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    return { x: p.x - ((to.y - from.y) / long) * BESIDE * way, y: p.y + ((to.x - from.x) / long) * BESIDE * way };
  });
  return pathOf([...side(1), ...side(-1).reverse()]);
}

/** Where on the photo a repair works: white with a fine dark edge, so it reads on light and on dark. */
export function RestoreMarksOverlay({ fault, old, isStraight, width, height }: Readonly<{ fault: RestoreFault; old: OldPhoto; isStraight: boolean; width: number; height: number }>) {
  const leaning = old.corners && !isStraight
    ? homographyFromUnitSquare(old.corners.map(({ x, y }) => ({ x: x / old.photo.width, y: y / old.photo.height })) as unknown as QuadCorners) : null;
  const place = (at: Point): Point => {
    const { x, y } = leaning ? applyHomography(leaning, at) ?? at : at;
    return { x: x * width, y: y * height };
  };
  const { marks } = fault, page = leaning || !marks ? [{ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 1, y: 1 }, { x: 0, y: 1 }].map(place) : [];
  const inset = (at: Point): Point => ({ x: Math.max(1.5, Math.min(width - 1.5, at.x)), y: Math.max(1.5, Math.min(height - 1.5, at.y)) });
  const path = marks
    ? [...marks.spots.map((spot) => ring(place(spot), Math.max(LEAST_RING, spot.radius * width))), ...marks.lines.map((line) => round(line.map(place))), ...(marks.areas ?? []).map((area) => pathOf(area.map(place)))].join('') : pathOf(page.map(inset));
  return <svg aria-hidden="true" className="pointer-events-none absolute inset-0" data-restore-marks={fault.id} fill="none" height={height} strokeLinejoin="round" width={width}>
    <path d={path} stroke="rgba(0,0,0,0.6)" strokeWidth={3.5} />
    <path d={path} stroke="#fff" strokeWidth={1.5} />
  </svg>;
}
