/**
 * One frame of a History Brush stroke whose earlier pixels are see-through. Clone lays its copy over what is there, so
 * it could never take paint away again; here the pixels under the stroke fade into the earlier ones, alpha included.
 */
import { linearToSrgb, srgbToLinear } from '@/lib/color/color';
import { readStrokeCoverageRegion, type StrokeDirtyRect } from '@/tools/paint/brush';
import type { CloneSession } from '@/ui/canvas/hooks/interactionTypes';
import { createCloneSourceTileCache, type CloneSourceTileCache } from '@/ui/canvas/pixelOps/cloneSourceTileCache';

const LINEAR = Float64Array.from({ length: 256 }, (_, code) => srgbToLinear(code / 255));

/** Finished colors for `rect`, to be written in place of what is there. A session without a source had no pixel then. */
export function fadedStrokePixels(session: CloneSession, from: CloneSourceTileCache, rect: StrokeDirtyRect, opacity: number): Uint8Array {
  const count = rect.w * rect.h;
  const pixels = from.readRegion(rect)?.data;
  if (session.sourceSnapshot) session.sourceTileCache ??= createCloneSourceTileCache(session.sourceSnapshot);
  const earlier = session.sourceTileCache?.readRegion(rect)?.data;
  if (!pixels || (session.sourceSnapshot && !earlier)) throw new Error('Could not read the pixels under the History Brush.');
  if (!session.coverageBuffer || session.coverageBuffer.length < count) session.coverageBuffer = new Float32Array(count);
  const coverage = readStrokeCoverageRegion(session.stroke, rect, session.coverageBuffer);
  for (let index = 0, at = 0; index < count; index += 1, at += 4) {
    const amount = coverage[index]! * opacity;
    if (amount <= 0) continue;
    const under = pixels[at + 3]! * (1 - amount);
    const over = earlier ? earlier[at + 3]! * amount : 0;
    for (let channel = at; over > 0 && channel < at + 3; channel += 1) {
      const now = pixels[channel]!;
      const then = earlier![channel]!;
      if (now === then) continue;
      pixels[channel] = under > 0 ? Math.round(255 * linearToSrgb((LINEAR[now]! * under + LINEAR[then]! * over) / (under + over))) : then;
    }
    pixels[at + 3] = Math.round(under + over);
  }
  return pixels;
}
