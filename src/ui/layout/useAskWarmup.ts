import { useEffect } from 'react';

import { preloadAskOnProjectSelection, warmAskOnStart } from '@/lib/shell/askPhotoOpen';

/** Has Ask's code ready before it is needed: on a quiet Start screen, and when photos are selected in a project. */
export function useAskWarmup(loadPanel: () => Promise<unknown>, loadSetStarts: () => Promise<unknown>, hubOpen: boolean, skip: () => boolean): void {
  // Ask on a project selection also shows its set starting points, which load as their own small chunk.
  useEffect(() => (__AGENT_RUNS__ ? preloadAskOnProjectSelection(() => Promise.all([loadPanel(), loadSetStarts()])) : undefined), [loadPanel, loadSetStarts]);
  useEffect(() => (__AGENT_RUNS__ && hubOpen ? warmAskOnStart(loadPanel, skip) : undefined), [hubOpen, loadPanel, skip]);
}
