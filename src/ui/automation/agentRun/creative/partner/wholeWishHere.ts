import { readCreativeAssignmentCompoundStepsV1 } from '@/lib/automation/agent/creativePartner/compoundSteps';
import { isCableRemovalRequest } from '@/lib/command/cableRemovalRequest';
import { isSpotHealRequest } from '@/lib/command/spotHealRequest';

import { askCutoutServedOnDevice } from './host/askCutoutRoute';

/** `all`: this Mac does every part of the wish and sends nothing. `part`: some of it, and the rest would be left over. */
export type WishHere = 'all' | 'part' | 'none';

/** These tools take a whole sentence. Beside another wish they are left to the person. */
const isOnlyAlone = (step: string): boolean => isSpotHealRequest(step) || isCableRemovalRequest(step);

/** `serves`: whether the panel answers these words on this Mac. It also says yes to a wish it can only begin, so each part is asked about alone. */
export function readWishHere(text: string, serves: (words: string) => boolean, size?: { readonly width: number; readonly height: number }): WishHere {
  // Read as one job: “white background, square, 10% margin”.
  if (askCutoutServedOnDevice(text)) return 'all';
  const { steps, unboundProtection } = readCreativeAssignmentCompoundStepsV1(text, size);
  const served = steps.length > 1 ? steps.filter(step => !isOnlyAlone(step) && serves(step)).length : Number(serves(text)), parts = Math.max(1, steps.length);
  if (served === 0) return 'none';
  // Something must stay as it is, and nobody here can tell what: then only a question would come of it.
  return served === parts && unboundProtection === null ? 'all' : 'part';
}
