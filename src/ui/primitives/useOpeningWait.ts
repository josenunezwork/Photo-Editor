import { useSyncExternalStore } from 'react';

import { getOpeningWait, subscribeOpeningWait, type OpeningWaitView } from '@/lib/platform/openingWait';

/** What `OpeningWaitCard` shows now, or null; other waiting lines for the same opening step aside while it does. */
export function useOpeningWait(): OpeningWaitView | null {
  return useSyncExternalStore(subscribeOpeningWait, getOpeningWait, getOpeningWait);
}
