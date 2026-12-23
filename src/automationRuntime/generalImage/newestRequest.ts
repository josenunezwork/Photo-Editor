import { PIXEL_LOCK_COPY } from '@/lib/automation/generalImage/pixelLockCopy';
import { isFollowupGoal, newestPersonWords } from '@/lib/automation/generalImage/followupGoal';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

type SteeredSession = { readonly pendingSteerDirection: string | null };

/** How the task controller records an answer to a question, or a marked area. Neither is a request, so it replaces none. */
const isAnswer = (line: string) => line === PIXEL_LOCK_COPY.markedAreaAnswer || /^Regarding “[^]*”, the user answered “[^]*”\.$/u.test(line);

/**
 * Reads the newest words that may ask for a paid picture, once at the start of each run of a task, before the run takes
 * the session's direction. Null when they cannot be read for certain; the caller then refuses.
 *
 * In a follow-up chain the last correction, queued direction or line typed with Continue replaces the goal's words, also
 * when a run brings no direction of its own (Continue without words, an answer, a repair). A direction Stop dropped
 * before any plan read it allows nothing. A first goal that is not a follow-up still speaks for itself: see
 * draft-er-engine-paidwords.
 */
export function createNewestRequestReader() {
  let last: Readonly<{ session: SteeredSession; said: readonly string[] }> | null = null;
  const dropped = new WeakSet<SteeredSession>();
  /** `said`: the controller's list of what the person said after the goal. It is a new array after every line and every new request. */
  return (session: SteeredSession, goal: string, said: readonly string[]): string | null => {
    if (last && last.session !== session && last.said === said
      && (last.session.pendingSteerDirection !== null || dropped.has(last.session))) dropped.add(session);
    last = { session, said };
    if (session.pendingSteerDirection !== null) {
      dropped.delete(session);
      return session.pendingSteerDirection;
    }
    if (!isFollowupGoal(goal)) return newestPersonWords(goal);
    if (dropped.has(session)) return null;
    const request = said.filter(line => !isAnswer(line)).at(-1);
    if (request !== undefined) return request;
    // A full list may have pushed an earlier request out.
    return said.length >= GENERAL_IMAGE_LIMITS.maxHistory ? null : newestPersonWords(goal);
  };
}
