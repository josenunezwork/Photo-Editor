/** Who cuts out the photos of a set in the app: workers side by side, as many as this Mac has the cores and the memory for. */
import { knowCutAside } from '@/lib/automation/askSet/knowCutAside';
import type { SetHands } from '@/lib/automation/askSet/setPorts';
import type { SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { primeDeviceMemoryFromHost } from '@/lib/platform/deviceMemoryBudget';

import { atOnceHere } from './atOnceHere';

/** A cut is with its finder for about half of its time. */
const FINDER_SHARE = 2;
/** They all wait for the one stronger model: more of them side by side only hold their photos in memory. */
const STRONG_CUTS = 5;

/** `mark` goes to the name of each photo, so that a cut kept by one model is not taken for one of the other. */
export async function setCutters(sam: SamFinder | null): Promise<{ readonly atOnce: SideBySide; readonly know: SetHands['know']; readonly mark: string; readonly close: () => void }> {
  const [{ objectFinders }, strong] = await Promise.all([import('@/ui/canvas/segmentation-lazy/objectSegmentationFinders'), import('@/ui/canvas/segmentation-lazy/strongCutterClient').then(async (one) => (await one.isStrongHere() ? one : null)).catch(() => null), primeDeviceMemoryFromHost()]);
  const here = atOnceHere(), atOnce = strong ? { ...here, cuts: Math.min(here.cuts, STRONG_CUTS) } : here, finders = objectFinders(Math.ceil(atOnce.cuts / FINDER_SHARE));
  // The stronger model is one for all of them: it holds about 4 GB while it works, and a photo is with it for a third of a second.
  const know = knowCutAside({ most: atOnce.cuts, connect: (onFailure) => (strong && !strong.isStrongBroken() ? strong.connectStrong(onFailure) : finders.connect(onFailure)), sam });
  return {
    atOnce, close: finders.close, mark: strong ? ' strong' : '',
    know: strong ? async (ask, photo, signal) => { try { return await know(ask, photo, signal); } catch (error) { if (signal.aborted || !strong.isStrongBroken()) throw error; return know(ask, photo, signal); } } : know,
  };
}
