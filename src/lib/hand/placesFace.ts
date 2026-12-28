import type { OfferedPlace } from './placesStain';
import type { HandPhoto } from './snapPath';
import { ovalOf, settleShade, USUAL_STOPS, type Patch } from './softLight';

interface FoundFace { readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }; readonly mask: { readonly width: number; readonly height: number; readonly alpha: Uint8Array }; readonly score: number }

/** The finder stops short of the hairline, the ears and the jaw; a shade on a face does not. */
const GROWN = [0.94, 1] as const;

/** The oval of each face that the app's own finder told, moved and stretched to where the light in it goes down, and how many stops it lacks there. */
export function facePlaces(photo: HandPhoto, found: readonly FoundFace[]): OfferedPlace[] {
  return found.map(({ rect, mask: { width, height, alpha }, score }) => {
    const kx = rect.w / width, ky = rect.h / height;
    let n = 0, mx = 0, my = 0, xx = 0, yy = 0;
    for (const again of [false, true]) for (let i = 0; i < alpha.length; i += 1) {
      if (!alpha[i]) continue;
      const x = (i % width + 0.5) * kx, y = (Math.floor(i / width) + 0.5) * ky;
      if (!again) { n += 1; mx += x; my += y; } else { xx += (x - mx / n) ** 2; yy += (y - my / n) ** 2; }
    }
    const first: Patch = [rect.x + mx / n, rect.y + my / n, GROWN[0] * 2 * Math.sqrt(xx / n), GROWN[1] * 2 * Math.sqrt(yy / n), 0.35], { patch, stops } = settleShade(photo, first, USUAL_STOPS);
    return { outline: ovalOf(patch), soft: patch[4] * Math.sqrt(patch[2] * patch[3]), score: score * Math.sqrt(patch[2] * patch[3]), stops };
  });
}
