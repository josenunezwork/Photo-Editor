/** Who cuts out the photos of a set in the app: workers side by side, as many as this Mac has the cores and the memory for. */
import { knowCutAside } from '@/lib/automation/askSet/knowCutAside';
import type { SetHands } from '@/lib/automation/askSet/setPorts';
import type { SideBySide } from '@/lib/automation/askSet/sideBySide';
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { primeDeviceMemoryFromHost } from '@/lib/platform/deviceMemoryBudget';

import { atOnceHere } from './atOnceHere';

export async function setCutters(sam: SamFinder | null): Promise<{ readonly atOnce: SideBySide; readonly know: SetHands['know']; readonly close: () => void }> {
  const [{ restingFinder }] = await Promise.all([import('@/ui/canvas/segmentation-lazy/restingFinder'), primeDeviceMemoryFromHost()]);
  const atOnce = atOnceHere(), finder = restingFinder();
  return { atOnce, know: knowCutAside({ most: atOnce.cuts, connect: finder.connect, sam }), close: finder.close };
}
