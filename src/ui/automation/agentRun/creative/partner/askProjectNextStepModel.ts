/**
 * What comes next after a person Keeps an Ask edit on a project photo a run held: how many more photos in that run
 * are held for the same reason, and the run to go back to. Pure: the caller reads the notes and the settled ordinals.
 * A suggestion only; nothing here applies or changes anything.
 */
import type { ContextHoldReason, ContextNoteV1 } from '@/lib/automation/project/context/contextTypes';
import { ASK_PROJECT_NEXT_STEP_COPY, askProjectHoldPhrase } from './askProjectNextStepCopy';
import type { AskProjectHeldPhoto } from './askProjectRepeatFix';

export interface AskProjectNextStepInput {
  readonly kept: boolean;
  readonly undone: boolean;
  /** The project photo this document was opened from; null for any other photo. */
  readonly link: { readonly projectId: string; readonly refId: string } | null;
  /** The newest run that took this photo; null when none did. */
  readonly jobId: string | null;
  /** This photo's ordinal in that run; null when the run did not take it. */
  readonly heldOrdinal: number | null;
  /** That run's notes, one per held photo. */
  readonly notes: readonly ContextNoteV1[];
  /** Ordinals in that run the person already settled (a Review decision or a fix). */
  readonly settledOrdinals: ReadonlySet<number>;
}

export interface AskProjectNextStep {
  readonly label: string;
  readonly jobId: string;
  /** Other photos still held for the same reason; null when the run could not say why this one was held. */
  readonly remaining: number | null;
  readonly reason: ContextHoldReason;
}

/** The run's other held photos the person has not settled, whatever the reason: the one rule for "still held". */
function stillHeldNotes(notes: readonly ContextNoteV1[], jobId: string, heldOrdinal: number, settledOrdinals: ReadonlySet<number>): ContextNoteV1[] {
  return notes.filter(note => note.jobId === jobId && note.ordinal !== heldOrdinal && !settledOrdinals.has(note.ordinal));
}

/**
 * The run's other photos still held, by ref, for the repeat offer. `refIdAt` maps a run ordinal to its photo; an
 * ordinal the run no longer names is left out rather than guessed.
 */
export function askProjectStillHeld(input: {
  readonly notes: readonly ContextNoteV1[];
  readonly jobId: string;
  readonly heldOrdinal: number;
  readonly settledOrdinals: ReadonlySet<number>;
  readonly refIdAt: (ordinal: number) => string | undefined;
}): AskProjectHeldPhoto[] {
  const held: AskProjectHeldPhoto[] = [];
  for (const note of stillHeldNotes(input.notes, input.jobId, input.heldOrdinal, input.settledOrdinals)) {
    const refId = input.refIdAt(note.ordinal);
    if (refId !== undefined) held.push({ refId, reason: note.holdReason });
  }
  return held;
}

export function askProjectNextStep(input: AskProjectNextStepInput): AskProjectNextStep | null {
  const { kept, undone, link, jobId, heldOrdinal, notes, settledOrdinals } = input;
  if (!kept || undone || !link || jobId === null || heldOrdinal === null) return null;
  const own = notes.find(note => note.jobId === jobId && note.ordinal === heldOrdinal);
  if (!own) return null;
  const reason = own.holdReason;
  if (reason === 'unknown') return { label: ASK_PROJECT_NEXT_STEP_COPY.unknown, jobId, remaining: null, reason };
  const others = new Set<number>();
  for (const note of stillHeldNotes(notes, jobId, heldOrdinal, settledOrdinals)) if (note.holdReason === reason) others.add(note.ordinal);
  const remaining = others.size;
  const phrase = askProjectHoldPhrase(reason);
  return {
    label: remaining > 0 ? ASK_PROJECT_NEXT_STEP_COPY.more(remaining, phrase) : ASK_PROJECT_NEXT_STEP_COPY.last(phrase),
    jobId, remaining, reason,
  };
}
