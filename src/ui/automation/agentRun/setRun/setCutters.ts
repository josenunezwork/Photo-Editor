/** Who cuts out the photos of a set in the app: workers side by side, as many as this Mac has the cores and the memory for. */
import { knowCutAside } from '@/lib/automation/askSet/knowCutAside';
import type { SetHands } from '@/lib/automation/askSet/setPorts';
import { sideBySide, type SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { primeDeviceMemoryFromHost, readDeviceMemoryGb } from '@/lib/platform/deviceMemoryBudget';

const GB = 1024 ** 3, SMALL_MAC = 8;
/** A cut is with its finder for about half of its time. */
const FINDER_SHARE = 2;

export async function setCutters(sam: SamFinder | null): Promise<{ readonly atOnce: SideBySide; readonly know: SetHands['know']; readonly close: () => void }> {
  const [{ objectFinders }] = await Promise.all([import('@/ui/canvas/segmentation-lazy/objectSegmentationFinders'), primeDeviceMemoryFromHost()]);
  const atOnce = sideBySide(navigator.hardwareConcurrency || 1, (readDeviceMemoryGb() ?? SMALL_MAC) * GB), finders = objectFinders(Math.ceil(atOnce.cuts / FINDER_SHARE));
  return { atOnce, know: knowCutAside({ most: atOnce.cuts, connect: finders.connect, sam }), close: finders.close };
}
