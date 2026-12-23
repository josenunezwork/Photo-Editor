/**
 * The goal of a follow-up turn: what was asked before, the person's newest words, and one fixed sentence saying which
 * photo the turn starts from. A later follow-up carries the earlier composed goal whole as its previous request, so
 * goals nest. The builder and the reader live together because the reader decides whether a paid picture may be sent.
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

/**
 * The person's newest words in a goal: all of the last reply, line breaks included, or the goal itself when it is not a
 * follow-up. Null when the goal starts like a follow-up but its parts do not pair up (the person's own words hold a
 * "Follow-up:" line, or a frame is cut short). The caller must then refuse whatever those words would allow: picking
 * one of the lines would let earlier words, or part of the newest ones, ask for a paid picture. One case cannot be told
 * apart: a first request typed as "Previous request: ..." and a reply that quotes a whole fixed sentence and then its own
 * "Follow-up:" line. The words read are then the end of that same newest reply, never older ones.
 */
export function newestPersonWords(goal: string): string | null {
  if (!isFollowupGoal(goal)) return goal;
  let depth = 0;
  while (goal.startsWith(REQUEST, depth * REQUEST.length)) depth += 1;
  const replies = goal.split(REPLY).slice(1);
  if (replies.length !== depth) return null;
  let newest: string | null = null;
  for (const reply of replies) {
    const tail = Object.values(TAILS).find(text => reply.endsWith(text));
    if (tail === undefined) return null;
    newest = reply.slice(0, -tail.length);
  }
  return newest;
}

/** Whether a goal was built as a follow-up to an earlier request. */
export const isFollowupGoal = (goal: string): boolean => goal.startsWith(REQUEST);

/**
 * The same words for checking that a plan covers the request, where a near guess beats none: the last "Follow-up:" line
 * when the goal does not pair up. Never for a decision to send or spend; those use newestPersonWords.
 */
export function likelyPersonWords(goal: string): string {
  return newestPersonWords(goal) ?? [...goal.matchAll(/^Follow-up: ([^\n]*)$/gmu)].at(-1)?.[1] ?? goal;
}
