import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { isFollowupGoal, newestPersonWords } from '@/lib/automation/generalImage/followupGoal';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';
import { classifyGeneralImageFollowup } from './generalImageFollowup';
import { GENERAL_IMAGE_FOLLOWUP_COPY } from './generalImageFollowupCopy';

/** How the task controller records an answer to a question, or a marked area. Neither is a request, so it replaces none. */
const isAnswer = (line: string) => line === PIXEL_LOCK_COPY.markedAreaAnswer || /^Regarding “[^]*”, the user answered “[^]*”\.$/u.test(line);

/**
 * Whether these words only ask for the same thing once more, typed or by the result bar's Try Again. They are no request
 * of their own: they move no record, and the request they repeat stays the newest. "Undo" and strength words are not
 * among them, because a task that receives those takes them as a new direction.
 */
const asksAgain = (words: string) => words === GENERAL_IMAGE_FOLLOWUP_COPY.tryAgainWords || classifyGeneralImageFollowup(words).kind === 'retry';

/**
 * The words that may ask for a paid picture, read at the start of each run of a task, before the run takes the
 * session's direction. Null allows none.
 *
 * In a chat, the newest request the run holds must be the last one the person typed (`lastTyped`), from the chat's first
 * request on. When they differ, words were lost on the way or the run repeats an older goal, and nobody can say the
 * person still asks for a paid picture. `said`: what the task was told after the goal.
 *
 * Without `lastTyped` the task belongs to no chat and its goal speaks for itself (draft-er-engine-paidwords); a
 * follow-up goal that arrives without it allows nothing.
 */
export function readNewestRequest(goal: string, steer: string | null, said: readonly string[], lastTyped?: string): string | null {
  if (lastTyped === undefined) return isFollowupGoal(goal) ? null : steer ?? goal;
  const told = steer === null ? said : [...said, steer];
  const held = told.filter(line => !isAnswer(line) && !asksAgain(line)).at(-1) ?? newestPersonWords(goal);
  return held === lastTyped ? held : null;
}

/**
 * The last request the person typed in a chat, whatever became of it: queued, dropped by Stop, or in a pass that
 * failed, was undone or was corrected. Nothing that happens to a pass may change it; a case that seems to need that
 * would let older words buy a picture. It moves back only when the person takes waiting words back. `waiting`: the
 * direction the running plan has not read yet.
 */
export function createLastTyped(waiting: () => string | undefined) {
  let last = '';
  let beforeWaiting = '';
  const type = (text: string) => {
    const words = text.trim();
    // The labels of buttons arrive like corrections, but a label is not a request.
    if (words && words !== GENERAL_IMAGE_FEASIBILITY_COPY.override && !asksAgain(words)) last = words;
  };
  return {
    read: () => last,
    type,
    /** Words that may have to wait. Replacing words that still wait keeps what stood before those. */
    steer(text: string) {
      if (last !== waiting()) beforeWaiting = last;
      type(text);
    },
    /** Whatever was typed after the waiting words stays the newest. */
    withdraw() {
      if (last === waiting()) last = beforeWaiting;
    },
  };
}
