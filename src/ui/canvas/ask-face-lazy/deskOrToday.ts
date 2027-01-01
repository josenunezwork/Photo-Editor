/** Which road a wish takes on this Mac: the desk's where it is ready and the person loses nothing by it, and today's everywhere else. All such reasons stand here and nowhere else. */
import type { AskCannot, AskRoad } from '@/lib/automation/askFace/askFace';
import { primeDeviceMemoryFromHost } from '@/lib/platform/deviceMemoryBudget';

import type { DeskRoad } from './deskRoad';

/** Today's road was tried with less, the desk never: it holds 1 to 2 GB, and the app with it reached 5.6 at 12 megapixels. Goes once somebody has tried the desk on a smaller Mac. */
const LEAST_GB = 16;
async function isTooSmall(): Promise<boolean> {
  const bytes = await primeDeviceMemoryFromHost().catch(() => null);
  // Where the Mac does not say how much it has, nobody knows that it is enough.
  return bytes === null || bytes / 1024 ** 3 < LEAST_GB;
}

const isCannot = (sends: object | null): sends is AskCannot => sends !== null && 'cannot' in sends;

/** One road for the face. `begin` goes where the last look went. */
export function deskOrToday(atDesk: () => Promise<DeskRoad>, today: () => AskRoad): AskRoad {
  let taken: AskRoad | null = null, desk: DeskRoad | null = null, old: AskRoad | null = null;
  return {
    async sends(files, signal, added) {
      const take = async (road: AskRoad): ReturnType<AskRoad['sends']> => { const sends = await road.sends(files, signal, added); if (!signal.aborted) taken = road; return sends; };
      desk ??= await atDesk().catch(() => null);
      // What the desk still has of an earlier wish comes first, whichever road the next one takes.
      const left = await desk?.left() ?? null;
      if (signal.aborted) return null;
      if (left) return left;
      if (desk && !await isTooSmall()) {
        const sends = await take(desk);
        if (signal.aborted || !isCannot(sends)) return sends;
      }
      // Today's road does it, or says in its own words why not.
      return take(old ??= today());
    },
    begin(wish, send) { if (!taken) throw new Error('Nothing was looked at before this press.'); return taken.begin(wish, send); },
  };
}
