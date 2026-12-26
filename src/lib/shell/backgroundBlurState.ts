import { create } from 'zustand';

import { shopReadyPort } from '@/lib/shell/shopReadyState';

/** How often Filter ▸ Background Blur… was chosen: 0 until the first time, so its window and its math need not load. */
export const useBackgroundBlurRequests = create<{ readonly requests: number }>(() => ({ requests: 0 }));

export const openBackgroundBlur = (): void => {
  const port = shopReadyPort();
  if (port?.editIsActive()) port.notify('Finish the current edit first', 'refused');
  else useBackgroundBlurRequests.setState(({ requests }) => ({ requests: requests + 1 }));
};
