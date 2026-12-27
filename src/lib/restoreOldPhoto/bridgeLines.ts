import type { FoundLine } from './findLines';
import type { RestoreImage } from './restoreTypes';

/** How far past the edge of a line its ground is read, in pixels of the picture looked at. */
const BESIDE = 3;
/** A deep scratch has a dark rim beside it, and so has one this wide: bits of the rim are no specks, and cleaned as such they spoil the mending of the scratch. */
const RIM = 3;
const WIDE = 2;

/**
 * The picture with its lines bridged from side to side, only to look for smaller marks: a speck that touches a scratch does not
 * stand alone on its ground and would be missed. Nothing of it is ever shown.
 */
export function bridgeLines({ width, height, data }: RestoreImage, lines: readonly FoundLine[]): RestoreImage {
  const bridged = new Uint8Array(data), at = (x: number, y: number): number => (Math.max(0, Math.min(height - 1, Math.round(y))) * width + Math.max(0, Math.min(width - 1, Math.round(x)))) * 4;
  // The widest first, and each from what is bridged already: where two cross, one would bring the other back.
  for (const { points, halfWidth, isDeep } of [...lines].sort((a, b) => b.halfWidth - a.halfWidth)) points.forEach((p, i) => {
    const q = points[i + 1];
    if (!q) return;
    const long = Math.hypot(q.x - p.x, q.y - p.y), nx = -(q.y - p.y) / (long || 1), ny = (q.x - p.x) / (long || 1), reach = isDeep || halfWidth > WIDE ? 2 * halfWidth + RIM : halfWidth + 1, far = reach + BESIDE;
    for (let along = 0; along <= long; along += 0.5) {
      const x = p.x + ((q.x - p.x) * along) / (long || 1), y = p.y + ((q.y - p.y) * along) / (long || 1), left = at(x - nx * far, y - ny * far), right = at(x + nx * far, y + ny * far);
      for (let off = -reach; off <= reach; off += 0.5) {
        const to = at(x + nx * off, y + ny * off), share = (off + far) / (2 * far);
        for (let c = 0; c < 3; c += 1) bridged[to + c] = bridged[left + c]! * (1 - share) + bridged[right + c]! * share;
      }
    }
  });
  return { width, height, data: bridged };
}
