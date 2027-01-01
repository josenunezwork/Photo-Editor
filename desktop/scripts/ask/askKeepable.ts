/**
 * What `look` finds in a photo names other stuffs in a thing by their colors, to be kept in a recolor. A color that is only the thing's own in another
 * light is none that the step can tell apart, and it refuses it: so the step itself is asked (kit/keptParts.ts), and what it would refuse is not told.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import { findThings, type FoundThing, type FoundThings } from '@/lib/automation/askDesk/found';
import { keptParts } from '@/lib/automation/programBox/kit/keptParts';

export function canKeep({ data, width }: Pixels, { box: { bottom, left, right, top }, cover }: Pick<FoundThing, 'box' | 'cover'>, color: string): boolean {
  const wide = right - left, high = bottom - top, own = new Uint8ClampedArray(wide * high * 4);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) { const from = (y + top) * width + x + left, to = (y * wide + x) * 4; own.set(data.subarray(from * 4, from * 4 + 3), to); own[to + 3] = cover[from]!; }
  try { keptParts({ keep: color }, { width: wide, height: high, left, top, data: own }); return true; } catch { return false; }
}
/** As `foundFirst` finds them, without the colors that no line can keep. */
export const findKeepable = async (...[photo, ...more]: Parameters<typeof findThings>): Promise<FoundThings> => {
  const things = await findThings(photo, ...more), { lacksFinder } = things;
  return Object.assign(things.map((one) => ({ ...one, others: (one.others ?? []).filter((color) => canKeep(photo, one, color)) })), lacksFinder && { lacksFinder });
};
