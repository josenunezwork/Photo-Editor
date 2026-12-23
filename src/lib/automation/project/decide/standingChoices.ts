import type { RecordEventV1 } from '@/lib/automation/project/record/recordEvents';

type ChoiceMade = Extract<RecordEventV1, { type: 'choice-made' }>;
export type StandingChoice = ChoiceMade & { readonly jobId: string };

/** One photo of one run in the project record. */
export const choicePhotoKey = (jobId: string, ordinal: number): string => `${jobId}\u0000${ordinal}`;

/**
 * The choice of the person that stands for each photo of each run: the newest one. Rows are only ever added, so taking
 * a choice back adds a row too, with the outcome 'undone', and a photo whose newest row is that one has no choice.
 * Rows of other actors are never a person's choice, so what the app repeats cannot count as the person choosing again.
 */
export function standingPersonChoices(events: readonly RecordEventV1[]): ReadonlyMap<string, StandingChoice> {
  const newest = new Map<string, StandingChoice>();
  for (const event of events) {
    if (event.type !== 'choice-made' || event.actor !== 'person' || event.jobId === null) continue;
    const key = choicePhotoKey(event.jobId, event.ordinal);
    const held = newest.get(key);
    if (!held || event.seq > held.seq) newest.set(key, event as StandingChoice);
  }
  for (const [key, choice] of newest) if (choice.outcome === 'undone') newest.delete(key);
  return newest;
}
