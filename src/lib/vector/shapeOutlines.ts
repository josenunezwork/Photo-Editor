import type { Point } from '@/model/types';
import type { VectorAnchor, VectorSubpath } from '@/model/VectorContent';

/** Cubic handle length of a quarter circle, as a share of its radius. */
export const KAPPA = 0.5522847498307936;

export function closedPolygon(points: readonly Point[]): VectorSubpath {
  return { closed: true, anchors: points.map(({ x, y }) => ({ x, y })) };
}

/** A polygon whose corners are rounded by `radius`, each no further than half its shorter side allows. */
export function roundedPolygon(points: readonly Point[], radius: number): VectorSubpath {
  if (radius <= 0) return closedPolygon(points);
  return {
    closed: true,
    anchors: points.flatMap((corner, index): VectorAnchor[] => {
      const toward = (other: Point) => {
        const length = Math.hypot(other.x - corner.x, other.y - corner.y) || 1;
        const reach = Math.min(radius, length / 2) / length;
        const along = (share: number) => ({
          x: corner.x + (other.x - corner.x) * reach * share,
          y: corner.y + (other.y - corner.y) * reach * share,
        });
        return { cut: along(1), handle: along(1 - KAPPA) };
      };
      const before = toward(points[(index + points.length - 1) % points.length]!);
      const after = toward(points[(index + 1) % points.length]!);
      return [{ ...before.cut, hOut: before.handle }, { ...after.cut, hIn: after.handle }];
    }),
  };
}

export function ellipseSubpath(cx: number, cy: number, rx: number, ry: number): VectorSubpath {
  const kx = rx * KAPPA;
  const ky = ry * KAPPA;
  return {
    closed: true,
    anchors: [
      { x: cx, y: cy - ry, hIn: { x: cx - kx, y: cy - ry }, hOut: { x: cx + kx, y: cy - ry } },
      { x: cx + rx, y: cy, hIn: { x: cx + rx, y: cy - ky }, hOut: { x: cx + rx, y: cy + ky } },
      { x: cx, y: cy + ry, hIn: { x: cx + kx, y: cy + ry }, hOut: { x: cx - kx, y: cy + ry } },
      { x: cx - rx, y: cy, hIn: { x: cx - rx, y: cy + ky }, hOut: { x: cx - rx, y: cy - ky } },
    ],
  };
}

/** Reverses a closed subpath's winding so the nonzero fill rule cuts it out as a hole inside an outer outline. */
export function reversedSubpath(subpath: VectorSubpath): VectorSubpath {
  return {
    closed: subpath.closed,
    anchors: [...subpath.anchors].reverse().map(({ x, y, hIn, hOut }) => ({
      x, y,
      ...(hOut ? { hIn: hOut } : {}),
      ...(hIn ? { hOut: hIn } : {}),
    })),
  };
}

function windingArea({ anchors }: VectorSubpath): number {
  return anchors.reduce((sum, a, index) => {
    const b = anchors[(index + 1) % anchors.length]!;
    return sum + a.x * b.y - b.x * a.y;
  }, 0);
}

/** `hole` wound opposite `outer`, so the nonzero fill cuts it empty: a tag's, pin's or film strip's holes. */
export function holeIn(outer: VectorSubpath, hole: VectorSubpath): VectorSubpath {
  return Math.sign(windingArea(outer)) === Math.sign(windingArea(hole)) ? reversedSubpath(hole) : hole;
}

/** Alternating outer and inner points round `center`, starting straight up. */
export function starRingPoints(center: Point, count: number, outerRadius: number, innerRadius: number): Point[] {
  const n = Math.max(3, Math.round(count));
  return Array.from({ length: n * 2 }, (_, index) => {
    const reach = index % 2 === 0 ? outerRadius : innerRadius;
    const angle = -Math.PI / 2 + (index * Math.PI) / n;
    return { x: center.x + Math.cos(angle) * reach, y: center.y + Math.sin(angle) * reach };
  });
}

/** Round lobes meeting in crisp valleys, peaking at `radius` from `center`: a wax seal or rosette. */
export function scallopRing(center: Point, radius: number, lobes: number, valleyShare = 0.9): VectorSubpath {
  const n = Math.max(4, Math.round(lobes));
  const half = Math.PI / n;
  const valley = radius * valleyShare;
  const lift = ((4 * radius) / (valley * Math.cos(half)) - 1) / 3;
  return {
    closed: true,
    anchors: Array.from({ length: n }, (_, index) => {
      const turn = 2 * half * index - Math.PI / 2 - half;
      const at = (reach: number) => ({ x: center.x + Math.cos(turn) * reach, y: center.y + Math.sin(turn) * reach });
      return { ...at(valley), hIn: at(valley * lift), hOut: at(valley * lift) };
    }),
  };
}
