import { runExact, type ExactAsk } from '@/lib/hand/exactRun';
import type { HandAnswer } from '@/lib/hand/play';
import { mendNamedFolds } from '@/lib/restoreOldPhoto/mendNamedFolds';
import { cleanSpeckPatch } from '@/lib/specks/cleanSpecks';
import { findSpecks } from '@/lib/specks/findSpecks';

/** The app's exact tools for a program without a window: the same finders and fills, run right here. */
export const exact = (ask: ExactAsk, signal: AbortSignal): Promise<HandAnswer> => runExact(ask, {
  findSpecks: async (photo) => findSpecks(photo).finds,
  fillSpecks: async (jobs, finds) => jobs.map(({ plan, surround }) => cleanSpeckPatch(plan, surround, finds)),
  mendFolds: async (photo, within) => mendNamedFolds({ ...photo, data: photo.data.slice() }, within, null),
  // The model that knows skin runs in the app only.
  findSkinSpots: async () => 'missing',
}, signal);
