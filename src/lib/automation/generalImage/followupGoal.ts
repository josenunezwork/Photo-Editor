/**
 * The goal of a follow-up turn: what was asked before, the person's newest words, and one fixed sentence saying which
 * photo the turn starts from. A later follow-up carries the earlier composed goal whole as its previous request, so
 * goals nest and only the last "Follow-up:" line is the newest. The builder and the reader live together.
 */
const REQUEST = 'Previous request: ';
const REPLY = '\nFollow-up: ';
const TAILS = Object.freeze({
  result: '\nThe source is the previous result, now the working photo. Refine it rather than restarting. Preserve everything not requested, and keep the same permitted area.',
  original: '\nThe input is the original photo. Recreate the requested draft with the follow-up changes applied. Preserve previous requirements unless the follow-up changes them.',
});

/** `from`: the turn refines the previous `result`, or draws the draft again from the `original` photo. */
export function composeFollowupGoal(request: string, reply: string, from: keyof typeof TAILS): string {
  return `${REQUEST}${request}${REPLY}${reply}${TAILS[from]}`;
}

/** Whether a goal was built as a follow-up to an earlier request. */
export const isFollowupGoal = (goal: string): boolean => goal.startsWith(REQUEST);

/**
 * The newest words in a goal, line breaks included; null when a follow-up goal is cut short. People can type a
 * "Follow-up:" line themselves, and then this is only the end of what they typed. So it settles nothing alone:
 * `readNewestRequest` compares it with what the person typed before anything is bought.
 */
export function newestPersonWords(goal: string): string | null {
  if (!isFollowupGoal(goal)) return goal;
  const at = goal.lastIndexOf(REPLY);
  const tail = Object.values(TAILS).find(text => goal.endsWith(text));
  return at < 0 || tail === undefined ? null : goal.slice(at + REPLY.length, -tail.length);
}
