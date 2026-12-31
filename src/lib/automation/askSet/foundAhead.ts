/** The finder takes seconds for each part of a photo and does one at a time. Where a set knows each photo's box before anybody has said what to do with it, the parts it will be asked about are found in the meantime. */
import { cut, cutCover } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';
import type { ToolPorts } from '@/lib/automation/askRoad/contract';
import { printOf } from '@/lib/automation/askRoad/passes';
import { partsAhead } from '@/lib/automation/cutTool/cutOut';
import { seen } from '@/lib/automation/programBox/kit/photoTools';

import { coverAt } from './coverAt';
import { places } from './sideBySide';

type Find = ToolPorts['cutout'];
/** Photos whose masks wait at once: each holds up to three of its own size. */
const WAITING = 6;
/**
 * The finder has seen all of the photo already, in `COVER_EDGE` pixels whatever its size. A part that is nearly all of it, or the look with more room
 * where it is most of it, would tell the same once more: it is taken out of that.
 */
const SAME_LOOK = 0.92, MORE_ROOM_THERE = 0.6;
export const COVER_EDGE = 1024;
export interface Cover { readonly width: number; readonly height: number; readonly alpha: Uint8Array }
export interface FoundAhead {
  /** Asks the finder, or hands over what it has said of the very same pixels. */
  readonly cutout: Find;
  /** `box`: as a line names it, in pixels of the small picture. */
  readonly begin: (name: string, load: () => Promise<Pixels | null>, box: readonly [number, number, number, number], whole: Cover | null, signal: AbortSignal) => void;
  /** This photo is made: its masks are let go. */
  readonly end: (name: string) => void;
}
export function foundAhead(find: Find, isCloseToo: () => Promise<boolean> = () => Promise.resolve(false)): FoundAhead {
  const known = new Map<string, Promise<Uint8Array>>(), prints = new Map<string, string[]>(), ends = new Map<string, () => void>(), inTurn = places(WAITING);
  /** Made already, before its turn came. */
  const over = new Set<string>();
  /** `name`: null where a cut asks, and not we ahead of it. */
  const asked = async (part: Pixels, signal: AbortSignal, name: string | null): Promise<Uint8Array> => {
    const print = await printOf(part), before = known.get(print);
    if (before || name === null) return before ?? find(part, signal);
    const mine = find(part, signal);
    known.set(print, mine); prints.set(name, [...prints.get(name) ?? [], print]);
    // What it could not find now it is asked again when it is needed.
    mine.catch(() => { known.delete(print); });
    return mine;
  };
  return {
    cutout: Object.assign((part: Pixels, signal: AbortSignal) => asked(part, signal, null), find.small ? { small: find.small } : {}),
    begin(name, load, box, whole, signal) {
      void inTurn(async () => {
        if (over.has(name) || signal.aborted) return;
        const done = new Promise<void>((resolve) => { ends.set(name, resolve); signal.addEventListener('abort', () => { resolve(); }, { once: true }); });
        const photo = await load();
        if (!photo) return;
        const [left, top, right, bottom] = seen({ ...photo, left: 0, top: 0 }, box) as [number, number, number, number];
        const parts = partsAhead({ left, top, right, bottom }, photo, await isCloseToo());
        for (const [n, part] of parts.entries()) {
          if (over.has(name) || signal.aborted) return;
          const pixels = cut(photo, part), share = Math.min(pixels.width / photo.width, pixels.height / photo.height);
          if (whole && share >= (n === parts.length - 1 ? MORE_ROOM_THERE : SAME_LOOK)) { const print = await printOf(pixels), all = cutCover(coverAt(whole, photo), photo.width, part); known.set(print, Promise.resolve(all)); prints.set(name, [...prints.get(name) ?? [], print]); } else await asked(pixels, signal, name);
        }
        await done;
      }).catch(() => undefined);
    },
    end(name) { over.add(name); for (const print of prints.get(name) ?? []) known.delete(print); prints.delete(name); ends.get(name)?.(); ends.delete(name); },
  };
}
