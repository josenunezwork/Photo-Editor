import { useCallback, useEffect } from 'react';

import { thingToFindV1 } from '@/lib/automation/agent/creativePartner/tapWish';
import { hasFinderByName, knowsFinderByName } from '@/lib/segmentation/finderByName';

export { wordsAtPlaceV1 } from '@/lib/automation/agent/creativePartner/tapWish';

/** Whether words name a thing this computer can look for: it is found first, and the wish is then drafted at its place. */
export function useLooksForThing(): (text: string) => boolean {
  useEffect(() => { void hasFinderByName(); }, []);
  return useCallback(text => knowsFinderByName() && thingToFindV1(text) !== '', []);
}
