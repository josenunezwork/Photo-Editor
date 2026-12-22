import { useMemo, useRef, useState } from 'react';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { objectModelRefusals } from '@/lib/segmentation/objectModelChoice';

type SubjectEvidence = NonNullable<ProjectMethodExecutionPorts['subjectEvidence']>;

/**
 * Whether what a screen just tried had photos that only the look model can answer, on a device without the model and
 * without the person's yes. Plain photos never ask for the model, so the question (`ObjectModelNeedLine`) appears only
 * after a photo did. Wrap the subject evidence with `watch`, and bracket each try with `start` and `finish`.
 */
export interface ObjectModelNeed {
  /** Photos of the last finished try that needed the model. */
  readonly photos: number;
  /** The person pressed Not Now for this need. */
  readonly skipped: boolean;
  /** Grows each time the need is cleared, so a preview that stopped for the model can be drawn again. */
  readonly round: number;
  watch<T extends SubjectEvidence | undefined>(evidence: T): T;
  start(): number;
  /** Ignored unless `token` is the latest `start`. */
  finish(token: number): void;
  clear(): void;
  setSkipped(skipped: boolean): void;
}

const NONE = { photos: 0, skipped: false, round: 0 } as const;

export function useObjectModelNeed(): ObjectModelNeed {
  const [state, setState] = useState<{ readonly photos: number; readonly skipped: boolean; readonly round: number }>(NONE);
  const attempt = useRef({ token: 0, photos: 0 });
  const calls = useMemo(() => ({
    watch<T extends SubjectEvidence | undefined>(evidence: T): T {
      if (!evidence) return evidence;
      const watched: SubjectEvidence = async (...args) => {
        const before = objectModelRefusals();
        const answer = await evidence(...args);
        // The refusal says the download was not allowed (not that a load failed); the reason, that nothing else answered.
        if (objectModelRefusals() !== before && answer?.refusalReason?.includes('local-object-model-unavailable')) attempt.current.photos += 1;
        return answer;
      };
      return watched as T;
    },
    start() {
      attempt.current = { token: attempt.current.token + 1, photos: 0 };
      return attempt.current.token;
    },
    finish(token: number) {
      const { photos } = attempt.current;
      if (token !== attempt.current.token) return;
      setState(now => now.photos === photos ? now : { ...now, photos });
    },
    clear() { setState(now => now.photos === 0 && !now.skipped ? now : { photos: 0, skipped: false, round: now.round + 1 }); },
    setSkipped(skipped: boolean) { setState(now => ({ ...now, skipped })); },
  }), []);
  return useMemo(() => ({ ...state, ...calls }), [state, calls]);
}
