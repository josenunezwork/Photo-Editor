/**
 * What an answer about photos of a run is checked against before it is saved. Pure: saved answers are read by
 * `src/ui/projects/photoAnswers.ts` and written only by `src/ui/projects/decide/`. A tool or a model may suggest an
 * answer; only a person's press becomes one.
 */
export type PersonAnswer = 'original' | 'left-out';

/** The run a person answered about, as it was on their screen. */
export interface AnswerRun {
  readonly jobId: string;
  /** Goes up each time the run is taken up again. */
  readonly fencingEpoch: number;
  readonly status: string;
}

export const answerRunOf = ({ id, fencingEpoch, status }: { readonly id: string } & Omit<AnswerRun, 'jobId'>): AnswerRun =>
  ({ jobId: id, fencingEpoch, status });

/**
 * Whether the run is still the one on the person's screen. Compared by value: the page reads its jobs again every few
 * seconds, so the same run is a new object each time, and comparing objects refuses presses at random. A run's plan
 * never changes, so its id says the plan is the same.
 */
export function sameAnswerRun(seen: AnswerRun, live: AnswerRun): boolean {
  return seen.jobId === live.jobId && seen.fencingEpoch === live.fencingEpoch && seen.status === live.status;
}

/** Whether a run has ended for good, so that a held photo's answer can be a delivery decision. */
export const answerRunEnded = ({ status }: Pick<AnswerRun, 'status'>): boolean =>
  status === 'succeeded' || status === 'failed' || status === 'cancelled';
