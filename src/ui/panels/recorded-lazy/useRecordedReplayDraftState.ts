import { useCallback, useEffect, useRef, useState } from 'react';

import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  RECORDED_REPLAY_DRAFT_MAX_PHOTOS,
  recordedReplayDraftPhotoV1,
  type RecordedPeopleCheckerV1,
  type RecordedReplayDraftInputV1,
  type RecordedReplayDraftPhotoV1,
} from '@/lib/automation/recorded/useRecordedReplayDraft';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';

let peopleRuntime = null as LocalSegmentationRuntime | null;

/**
 * Try on's people check, the project run's own (`detectProjectPhotoPeople`), on the picked photo's thumbnail. Runs only
 * for an automation with "Skip photos with a person"; the model loads on first use. A check that cannot run throws,
 * and Try on holds the photo as "Couldn't check for people on this device" (rec-people).
 */
const checkPeople: RecordedPeopleCheckerV1 = async (pixels) => {
  const [{ detectProjectPhotoPeople, localProjectPhotoPeopleModel }, { LocalSegmentationRuntime: Runtime }] = await Promise.all([
    import('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer'),
    import('@/ui/canvas/segmentation-lazy/localSegmentationRuntime'),
  ]);
  peopleRuntime ??= new Runtime();
  const rgba = new Uint8Array(pixels.data.buffer, pixels.data.byteOffset, pixels.data.byteLength);
  return await detectProjectPhotoPeople({ width: pixels.width, height: pixels.height, rgba }, localProjectPhotoPeopleModel(peopleRuntime)) === 'detected'
    ? 'detected' : 'none';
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
