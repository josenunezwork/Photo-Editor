import { useCallback, useEffect, useRef, useState } from 'react';

import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  RECORDED_REPLAY_DRAFT_MAX_PHOTOS,
  recordedReplayDraftPhotoV1,
  type RecordedPeopleCheckerV1,
  type RecordedPeopleCheckV1,
  type RecordedReplayDraftInputV1,
  type RecordedReplayDraftPhotoV1,
} from '@/lib/automation/recorded/useRecordedReplayDraft';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

let peopleRuntime = null as LocalSegmentationRuntime | null;
let peopleModules = null as Promise<[typeof import('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer'),
  typeof import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime')]> | null;
let peopleQueue = Promise.resolve() as Promise<void>;
/** A people check that has not answered by then counts as one that could not run: Try on never waits forever. */
export const RECORDED_TRY_PEOPLE_CHECK_MS = 30_000;

/**
 * Try on's people check, the project run's own (`detectProjectPhotoPeople`), on the picked photo's working-size copy. Runs only
 * for an automation with "Skip photos with a person"; the model loads on first use. A check that cannot run throws,
 * and Try on holds the photo as "Couldn't check for people on this device" (rec-people).
 */
const checkPeople: RecordedPeopleCheckerV1 = async (pixels) => {
  // One load shared by the up-to-three photos checked at once.
  peopleModules ??= Promise.all([
    import('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer'),
    import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'),
  ]);
  const [{ detectProjectPhotoPeople, localProjectPhotoPeopleModel }, { LocalSegmentationRuntime: Runtime }] = await peopleModules.catch((error: unknown) => {
    peopleModules = null;
    throw error;
  });
  const runtime = peopleRuntime ??= new Runtime();
  const rgba = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  // The shared runtime takes one run plus one queued and refuses a third as busy, which would hold a clear photo as
  // "Couldn't check". Checks run one at a time here (across tries too); the time bound starts when this one runs.
  const run = peopleQueue.then(async (): Promise<RecordedPeopleCheckV1> => {
    let timer = undefined as ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('people check timed out')), RECORDED_TRY_PEOPLE_CHECK_MS); });
    try {
      const found = await Promise.race([detectProjectPhotoPeople({ width: pixels.width, height: pixels.height, rgba }, localProjectPhotoPeopleModel(runtime)), late]);
      return found === 'detected' ? 'detected' : 'none';
    } finally {
      clearTimeout(timer);
    }
  });
  peopleQueue = run.then(() => undefined, () => undefined);
  return run;
};

export type RecordedReplayDraftStateV1 =
  | Readonly<{ status: 'idle' }>
  | Readonly<{ status: 'trying' }>
  | Readonly<{ status: 'done'; photos: readonly RecordedReplayDraftPhotoV1[] }>;

/**
 * The sheet's try: `tryOn(inputs)` runs the current automation on up to three photos. A newer try, or an edit to
 * the automation, drops an older result so ticks never describe steps that changed since.
 */
export function useRecordedReplayDraft(automation: RecordedAutomationV1): Readonly<{
  state: RecordedReplayDraftStateV1;
  tryOn: (inputs: readonly RecordedReplayDraftInputV1[]) => void;
}> {
  const [state, setState] = useState<RecordedReplayDraftStateV1>({ status: 'idle' });
  const generation = useRef(0);
  useEffect(() => {
    generation.current += 1;
    setState({ status: 'idle' });
  }, [automation]);
  const tryOn = useCallback((inputs: readonly RecordedReplayDraftInputV1[]) => {
    const mine = ++generation.current;
    setState({ status: 'trying' });
    void Promise.all(inputs.slice(0, RECORDED_REPLAY_DRAFT_MAX_PHOTOS).map((input) => recordedReplayDraftPhotoV1(automation, input, {}, checkPeople)))
      .then((photos) => { if (generation.current === mine) setState({ status: 'done', photos }); })
      .catch(() => { if (generation.current === mine) setState({ status: 'idle' }); });
  }, [automation]);
  return { state, tryOn };
}
