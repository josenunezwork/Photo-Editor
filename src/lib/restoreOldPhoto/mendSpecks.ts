import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import { cleanSpeckPatch } from '@/lib/specks/cleanSpecks';
import type { SpeckFind } from '@/lib/specks/findSpecks';
import { planSpeckPatches } from '@/lib/specks/speckPatches';

import { cutOut, layPatches, patchesWhereChanged, type Patch } from './patches';
import type { RestoreImage } from './restoreTypes';

/** Cleans specks as Find Specks does. `photo` is changed in place; what changed comes back as patches. */
export function mendSpecks(photo: RestoreImage, specks: readonly SpeckFind[], native: TextureFillNative | null, onProgress?: (share: number) => void): Patch[] {
  const plans = planSpeckPatches(specks, photo.width, photo.height);
  return plans.flatMap((plan, index) => {
    const { surround, rect: { x, y, w: width, h: height } } = plan;
    const around = cutOut(photo, { x: surround.x, y: surround.y, width: surround.w, height: surround.h });
    const cleaned = cleanSpeckPatch(plan, around.data, specks, native);
    if (index % 4 === 0) onProgress?.(index / plans.length);
    if (!cleaned) return [];
    const patches = patchesWhereChanged(cutOut(photo, { x, y, width, height }), { width, height, data: cleaned }, x, y);
    layPatches(photo, patches);
    return patches;
  });
}
