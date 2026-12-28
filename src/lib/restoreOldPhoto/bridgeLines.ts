import type { FoundLine } from './findLines';
import type { RestoreImage } from './restoreTypes';

/** How far past the edge of a line its ground is read, in pixels of the picture looked at. */
const BESIDE = 3;
/** A deep scratch has a dark rim beside it, and so has one this wide: bits of the rim are no specks, and cleaned as such they spoil the mending of the scratch. */
const RIM = 3;
const WIDE = 2;
/** The ground beside a line is that of a short way along it: where one place differs from it by more levels, a speck lies there, and the other side is taken. */
const WAY = 12;
const SPECK = 30;

/**
 * The picture with its lines bridged from side to side, only to look for smaller marks: a speck that touches a scratch does not
 * stand alone on its ground and would be missed. Nothing of it is ever shown.
 */
export function bridgeLines({ width, height, data }: RestoreImage, lines: readonly FoundLine[]): RestoreImage {
  const bridged = new Uint8Array(data), at = (x: number, y: number): number => (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))) * 4;
  // The widest first, and each from what is bridged already: where two cross, one would bring the other back.
  for (const { points, halfWidth, isDeep } of [...lines].sort((a, b) => b.halfWidth - a.halfWidth)) {
    const reach = isDeep || halfWidth > WIDE ? 2 * halfWidth + RIM : halfWidth + 1, far = reach + BESIDE;
    const way = points.flatMap((p, i) => {
      const q = points[i + 1], long = q ? Math.hypot(q.x - p.x, q.y - p.y) : 0;
      return q && long ? Array.from({ length: Math.floor(long * 2) + 1 }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / long / 2, y: p.y + ((q.y - p.y) * k) / long / 2, nx: -(q.y - p.y) / long, ny: (q.x - p.x) / long })) : [];
    });
    const sides = [-far, far].map((off) => way.map(({ x, y, nx, ny }) => at(x + nx * off, y + ny * off))), lights = sides.map((side) => side.map((from) => (bridged[from]! + bridged[from + 1]! + bridged[from + 2]!) / 3));
    const isStrange = lights.map((light) => light.map((own, k) => { const near = light.slice(Math.max(0, k - WAY * 2), k + WAY * 2 + 1).sort((a, b) => a - b); return Math.abs(own - near[near.length >> 1]!) > SPECK; }));
    // Read first, then painted: the way of a line may turn back over itself.
    const ground = sides.map((side, s) => side.map((from, k) => { const own = isStrange[s]![k] && !isStrange[1 - s]![k] ? sides[1 - s]![k]! : from; return [bridged[own]!, bridged[own + 1]!, bridged[own + 2]!] as const; }));
    way.forEach(({ x, y, nx, ny }, k) => {
      for (let off = -reach; off <= reach; off += 0.5) {
        const to = at(x + nx * off, y + ny * off), share = (off + far) / (2 * far);
        for (let c = 0; c < 3; c += 1) bridged[to + c] = ground[0]![k]![c]! * (1 - share) + ground[1]![k]![c]! * share;
      }
    });
  }
  return { width, height, data: bridged };
}
