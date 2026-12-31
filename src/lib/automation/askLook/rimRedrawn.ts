/**
 * The rim of a new color drawn once more from the photo. The photo knows for each pixel there how much of it is the thing and how much is
 * what lies beside it; so much of it gets the new color, and the rest stays as it was. That takes away a line of the old color as well as a
 * color that ran over, and the soft edge of the photo comes back. What is of neither, a strap or a print, is left alone.
 */
import { within, wider } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';

import { offShade, rimDrift } from './rimDrift';

/** So far outside of the rim, in pixels, it is drawn. */
const OUT = 7;
/** So near, of 255, a pixel is of a material, and so near to the line between both it is a mix of them. */
const OF = 10, MIXED = 26;

/** The picture with the rim in `box` redrawn, or null where nothing can be told there. `deep`: so far into what has its new color already. */
export function rimRedrawn(was: Pixels, now: Pixels, cover: Uint8Array, box: Box, deep: number): Pixels | null {
  const place = within(wider(box, OUT), now), points = rimDrift(was, now, cover, now, { left: 0, top: 0 }).flat().filter(({ tint, x, y }) => tint && x >= place.left - OUT && x <= place.right + OUT && y >= place.top - OUT && y <= place.bottom + OUT);
  if (points.length < 8) return null;
  const data = now.data.slice(), { width } = now;
  for (let y = place.top; y < place.bottom; y += 1) for (let x = place.left; x < place.right; x += 1) {
    let near = Infinity, tint = points[0]!.tint!;
    for (const point of points) { const off = (point.x - x - 0.5) ** 2 + (point.y - y - 0.5) ** 2; if (off < near) { near = off; tint = point.tint!; } }
    const p = y * width + x, at = p * 4, reach = cover[p] ? deep : OUT;
    if (near > reach * reach) continue;
    const { fresh, old, stays } = tint, r = was.data[at]!, g = was.data[at + 1]!, b = was.data[at + 2]!, offOld = offShade(r, g, b, old), offStays = offShade(r, g, b, stays);
    let along = 0, long = 0;
    for (let c = 0; c < 3; c += 1) { const by = old[c]! - stays[c]!; along += (was.data[at + c]! - stays[c]!) * by; long += by * by; }
    const mix = Math.min(1, Math.max(0, along / Math.max(1, long))), share = offStays < OF && offOld >= OF ? 0 : offOld < OF && offStays >= OF ? 1 : mix;
    if (share === mix && Math.min(offOld, offStays) >= OF && Math.hypot(r - stays[0] - mix * (old[0] - stays[0]), g - stays[1] - mix * (old[1] - stays[1]), b - stays[2] - mix * (old[2] - stays[2])) > MIXED) continue;
    for (let c = 0; c < 3; c += 1) { const own = was.data[at + c]!; data[at + c] = share === 1 ? own * (fresh[c]! + 4) / (old[c]! + 4) : own + share * (fresh[c]! - old[c]!); }
  }
  return { width: now.width, height: now.height, data };
}
