import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { isFollowupGoal, newestPersonWords } from '@/lib/automation/generalImage/followupGoal';
import { GENERAL_IMAGE_LIMITS, type GeneralImageTaskController } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_FEASIBILITY_COPY } from '@/lib/automation/generalImage/feasibilityCopy';

/** How the task controller records an answer to a question, or a marked area. Neither is a request, so it replaces none. */
const isAnswer = (line: string) => line === PIXEL_LOCK_COPY.markedAreaAnswer || /^Regarding “[^]*”, the user answered “[^]*”\.$/u.test(line);

/**
 * The newest words that may ask for a paid picture, read at the start of each run of a task, before the run takes the
 * session's direction. Null when they cannot be read for certain; the caller then refuses.
 *
 * In a follow-up chain the last correction, queued direction or line typed with Continue replaces the goal's words, also
 * when a run brings no direction of its own (Continue without words, an answer, a repair). A first goal that is not a
 * follow-up still speaks for itself: see draft-er-engine-paidwords.
 *
 * `said`: what the task was told after the goal. `lastTyped`: what the person last typed after the goal, from the
 * follow-up session. When they differ, words were lost on the way (Stop dropped a queued direction, or a retry runs an
 * older goal), and what the task holds is not the newest request.
 */
export function readNewestRequest(goal: string, steer: string | null, said: readonly string[], lastTyped: string | null): string | null {
  if (!isFollowupGoal(goal)) return steer ?? newestPersonWords(goal);
  const request = steer ?? said.filter(line => !isAnswer(line)).at(-1);
  // A full list of answers may have pushed an earlier request out.
  const newest = request ?? (said.length >= GENERAL_IMAGE_LIMITS.maxHistory ? null : newestPersonWords(goal));
  return lastTyped === null || lastTyped === newest ? newest : null;
}

/**
 * What the person last typed after a pass's goal, for `readNewestRequest`. The follow-up session records it before the
 * words go to the task, so it also knows a direction the task never read. Null: nothing since the goal.
 */
export function createTypedRequests() {
  let last: string | null = null;
  let beforeQueue: string | null = null;
  const type = (text: string) => {
    // The feasibility choice's own label carries on with the same request.
    if (text.trim() !== GENERAL_IMAGE_FEASIBILITY_COPY.override) last = text.trim();
  };
  return {
    last: () => last,
    type,
    /** A new pass whose goal holds the newest words. */
    startPass() { last = null; },
    /**
     * A retry runs a step's goal again. Words typed after that goal (`typed`, kept with the step) or in the pass that is
     * ending still count as newer; when both exist and differ, no goal can match.
     */
    retryPass(typed: string | null) { last = typed === null || typed === last ? last : last === null ? typed : ''; },
    steer(text: string, send: (text: string) => ReturnType<GeneralImageTaskController['steer']>) {
      const before = last;
      type(text);
      const outcome = send(text);
      if (outcome === 'refused') last = before;
      if (outcome === 'queued') beforeQueue = before;
      return outcome;
    },
    /** The person took back the direction that was still waiting. */
    withdraw() { last = beforeQueue; },
  };
}
