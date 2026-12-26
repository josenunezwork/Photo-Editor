import type { GeneralImageActiveRequest, GeneralImageActivityEvent } from '@/lib/automation/generalImage/types';

/**
 * The sentence under the running step, in a person's words. Request kinds missing here (retire, publish) fall through
 * to the step's own stage sentence; never fill a gap with the activity log's ledger terms.
 */
export const GENERAL_IMAGE_LIVE_LINE_COPY = Object.freeze({
  request: Object.freeze({
    capture: 'Opening your photo',
    'worker-status': 'Waking the engine',
    region: 'Finding the part you mean',
    planner: 'Working out the steps',
    experiment: 'Editing on this device',
    compose: 'Putting the layers together',
    'image-edit': 'Waiting for the image service',
    'image-variants-select': 'Comparing it with your request',
    critic: 'Comparing it with your request',
    'image-variants-finish': 'Finishing the chosen version',
  } satisfies Partial<Record<GeneralImageActiveRequest['kind'], string>>),
  onePicture: 'Making the picture',
  /** The planner's first call, before it has named any part: the rail still says Reading, so the sentence reads too. */
  readingRequest: 'Looking at your photo and your words',
  /** The planner after a check has come back: it is revising, not starting. */
  replanning: 'Rethinking the steps',
  event: Object.freeze({
    verdict: 'Check finished',
    'no-change': 'That try changed nothing, trying another way',
    repeat: 'Same result again, trying another way',
    'direction-delivered': 'Using your new direction',
    inspect: 'Looking closer',
  } satisfies Partial<Record<GeneralImageActivityEvent, string>>),
  draftOnPhoto: (draft: number) => `Draft ${String(draft)} is on the photo`,
});
