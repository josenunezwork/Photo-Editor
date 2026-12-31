/** The one main thing of a photo, for a step of front 4 that needs a thing where the line names none (photoChain.ts). Several are told by name, and none of them is guessed. */
import { Mask } from './maskOf';
import { colorName, type Box, type Picture } from './pictures';
import { evenThings } from './things';

/** So much of a part lies in the thing it belongs to; and so much of a thing its parts cover when they are all of it. */
const IS_IN = 0.95, IS_ALL = 0.9;
const both = ({ data }: Mask, { data: other }: Mask): number => { let sum = 0; for (let p = 0; p < data.length; p += 1) sum += Math.min(data[p]!, other[p]!); return sum / 255; };
const isAround = (box: Box, { bottom, left, right, top }: Box, room: number): boolean => left >= box.left - room && top >= box.top - room && right <= box.right + room && bottom <= box.bottom + room;
/** What stands alone on an even ground; none in a scene. */
const looseIn = (photo: Picture): readonly Box[] => { try { return evenThings(photo).map(({ bottom, left, right, top }) => ({ bottom, left, right, top })); } catch { return []; } };

export type Main = { readonly mask: Mask } | { readonly box: Box } | { readonly several: readonly string[] } | null;
/** `found`: what has a number and lies in this very picture; `told`: a place in the words of the line. A mask that is there, or the box to cut it by. */
export function mainThing(photo: Picture, found: readonly { readonly n: number; readonly mask: Mask }[], told: (place: Box) => string): Main {
  const [first] = found, room = Math.max(photo.width, photo.height) * 0.02, namedAs = (box: Box, color: string, called: string): string => `${called} (${color}, at ${told(box)})`;
  if (found.length === 1) return { mask: first!.mask };
  const loose = looseIn(photo), [only] = loose;
  if (!first) return loose.length === 1 ? { box: only! } : loose.length ? { several: loose.map((box) => told(box)) } : null;
  const sizes = found.map(({ mask }) => mask.size), largest = found[sizes.indexOf(Math.max(...sizes))]!;
  // The others are parts of it, a lid or a label.
  if (found.every((one, n) => one === largest || both(one.mask, largest.mask) >= IS_IN * sizes[n]!)) return { mask: largest.mask };
  if (loose.length === 1 && found.every(({ mask }) => isAround(only!, mask.box, room))) {
    const parts = found.map(({ mask }) => mask).reduce((all, one) => all.join(one)), { bottom, left, right, top } = parts.box;
    return (right - left) * (bottom - top) >= IS_ALL * (only!.right - only!.left) * (only!.bottom - only!.top) ? { mask: parts } : { box: only! };
  }
  return { several: found.map(({ mask, n }) => namedAs(mask.box, colorName([...meanOf(photo, mask)]), `found[${n.toString()}]`)) };
}
function meanOf({ data }: Picture, mask: Mask): readonly [number, number, number] {
  const sums = [0, 0, 0], step = Math.max(1, Math.floor(mask.data.length / 60_000));
  let all = 0;
  for (let p = 0; p < mask.data.length; p += step) if (mask.data[p]! > 127) { all += 1; for (let c = 0; c < 3; c += 1) sums[c]! += data[p * 4 + c]!; }
  return sums.map((one) => one / Math.max(1, all)) as [number, number, number];
}
