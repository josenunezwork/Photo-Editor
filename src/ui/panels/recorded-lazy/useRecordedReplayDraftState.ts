import { useCallback, useEffect, useRef, useState } from 'react';

import type { RecordedAutomationV1 } from '@/lib/automation/recorded/recordedAutomationTypes';
import {
  RECORDED_REPLAY_DRAFT_MAX_PHOTOS,
  recordedReplayDraftPhotoV1,
  type RecordedReplayDraftInputV1,
  type RecordedReplayDraftPhotoV1,
} from '@/lib/automation/recorded/useRecordedReplayDraft';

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
    void Promise.all(inputs.slice(0, RECORDED_REPLAY_DRAFT_MAX_PHOTOS).map((input) => recordedReplayDraftPhotoV1(automation, input)))
      .then((photos) => { if (generation.current === mine) setState({ status: 'done', photos }); })
      .catch(() => { if (generation.current === mine) setState({ status: 'idle' }); });
  }, [automation]);
  return { state, tryOn };
}
