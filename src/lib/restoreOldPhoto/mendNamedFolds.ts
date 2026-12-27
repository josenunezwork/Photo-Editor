import type { TextureFillNative } from '@/lib/fill/textureFillWasm';
import type { HandRect } from '@/lib/hand/shape';
import { downsamplePixelBuffer } from '@/lib/image/downsamplePixelBuffer';

import { findLines, type FoundLine } from './findLines';
import { mendLines } from './mendLines';
import type { Patch } from './patches';
import { LINE, LOOK_EDGE } from './readOldPhoto';
import type { RestoreImage } from './restoreTypes';

/** The scratches and folds of which at least half lies in `box`, mended as Restore Old Photo does it. `photo` is changed in place. */
export function mendNamedFolds(photo: RestoreImage, box: HandRect, native: TextureFillNative | null): { readonly lines: readonly FoundLine[]; readonly patches: readonly Patch[] } {
  const look = downsamplePixelBuffer({ ...photo, data: photo.data as Uint8Array }, LOOK_EDGE), up = photo.width / look.width;
  // Whoever names a fold says that the print is damaged.
  const lines = findLines(look, LINE.besideDamage)
    .map((line): FoundLine => ({ ...line, halfWidth: line.halfWidth * up, points: line.points.map(({ x, y }) => ({ x: (x + 0.5) * up, y: (y + 0.5) * up })) }))
    .filter(({ points }) => points.filter(({ x, y }) => x >= box.x && y >= box.y && x < box.x + box.w && y < box.y + box.h).length * 2 >= points.length);
  return { lines, patches: lines.length ? mendLines(photo, lines, native) : [] };
}
