import { useEffect, useMemo, useRef, useState } from 'react';
import type { ProjectMethodExecutionPorts } from '@/lib/automation/project/jobs/projectMethodExecutor';
import { objectModelRefusals, wasAnsweredWithoutModel } from '@/lib/segmentation/objectModelChoice';
import { currentObjectModelDownload } from '@/lib/segmentation/objectModelDownload';
import { objectModelDownloadPressed } from './objectModelAsk';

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
  /** The latest try's signal, for work that would save something when it ends; `leave` aborts it. */
  signal(): AbortSignal;
  /** The person left the screen (also run on unmount): ends a try that is waiting for the model's download, and no other. */
  leave(): void;
  clear(): void;
  setSkipped(skipped: boolean): void;
}

interface Attempt {
  readonly token: number;
  photos: number;
  /** Photos whose evidence is being read now. */
  pending: number;
  readonly controller: AbortController;
}

const NONE = { photos: 0, skipped: false, round: 0 } as const;

export function useObjectModelNeed(): ObjectModelNeed {
  const [state, setState] = useState<{ readonly photos: number; readonly skipped: boolean; readonly round: number }>(NONE);
  const attempt = useRef(null as Attempt | null);
  const calls = useMemo(() => ({
    watch<T extends SubjectEvidence | undefined>(evidence: T): T {
      if (!evidence) return evidence;
      const watched: SubjectEvidence = async (...args) => {
        // Of the try this photo belongs to: one that ends after a newer try began must not count in it.
        const mine = attempt.current;
        const before = objectModelRefusals();
        if (mine) mine.pending += 1;
        try {
          const answer = await evidence(...args);
          // The refusal says the download was not allowed (not that a load failed); the reason, that nothing else answered.
          if (mine && objectModelRefusals() !== before && answer?.refusalReason
            && (wasAnsweredWithoutModel(answer) || answer.refusalReason.includes('local-object-model-unavailable'))) mine.photos += 1;
          return answer;
        } finally { if (mine) mine.pending -= 1; }
      };
      return watched as T;
    },
    start() {
      attempt.current = { token: (attempt.current?.token ?? 0) + 1, photos: 0, pending: 0, controller: new AbortController() };
      return attempt.current.token;
    },
    finish(token: number) {
      if (attempt.current?.token !== token) return;
      const { photos } = attempt.current;
      setState(now => now.photos === photos ? now : { ...now, photos });
    },
    signal: () => (attempt.current ?? { controller: new AbortController() }).controller.signal,
    leave() {
      if (attempt.current?.pending && (objectModelDownloadPressed() || currentObjectModelDownload())) attempt.current.controller.abort();
    },
    clear() { setState(now => now.photos === 0 && !now.skipped ? now : { photos: 0, skipped: false, round: now.round + 1 }); },
    setSkipped(skipped: boolean) { setState(now => ({ ...now, skipped })); },
  }), []);
  useEffect(() => calls.leave, [calls]);
  return useMemo(() => ({ ...state, ...calls }), [state, calls]);
}
