/**
 * Reads whether an edit request leaves its target unnamed ("Remove the thing.", "Get rid of it", "Delete that one").
 *
 * The planner reads the request against the photo; when the object of the edit verb is only a deictic or a placeholder,
 * more than one visible part could be meant and a guess often lands on the wrong one. The reader is deliberately narrow:
 * it fires only when the whole request is an edit verb followed by a bare deictic or placeholder object, with nothing
 * left that names a part, colour, position or count. Any other word ("the corner logo", "that red thing", "it on the
 * left", "both of them") means the person named something, and the reader stays false.
 */

const POLITE_PREFIX = /^(?:(?:please|pls|kindly|just|now|ok|okay|hey|can you|could you|would you|will you|i want you to|i'd like you to|i need you to|go ahead and)[\s,]+)+/u;

/** Edit verbs whose object must be a visible part of the photo. Whole-photo verbs (make, brighten, crop, fix) are not here. */
const TARGET_VERB = /^(?:remove|erase|delete|get rid of|take out|take away|take off|clean off|clean up|wipe out|wipe off|hide|blur out|blank out|paint out|edit out|clear away|clear out)\b/u;

/** A bare deictic or placeholder object, with no modifier. */
const PLACEHOLDER_OBJECT = /^(?:(?:the|this|that|those|these)\s+(?:thing|things|stuff|bit|bits|one|ones|object|objects|item|items)|(?:thing|things|stuff)|it|this|that|these|those|them)\b/u;

/** Trailing words that add nothing about which part is meant. */
const EMPTY_TAIL = /^(?:(?:please|for me|from (?:the |this )?(?:photo|picture|image|pic|shot)|in (?:the |this )?(?:photo|picture|image|pic|shot)|here|there|now|thanks|thank you|asap)[\s,]*)*$/u;

function normalise(text: string): string {
  return text
    .toLowerCase()
    .replace(/[‘’]/gu, '\'')
    .replace(/[.!?;:,"]+/gu, ' ')
    .replace(/\s+/gu, ' ')
    .trim();
}

/** True when one sentence of text is an edit verb whose object is only a deictic or placeholder. */
function isVagueTargetText(text: string): boolean {
  let rest = normalise(text).replace(POLITE_PREFIX, '');
  const verb = TARGET_VERB.exec(rest);
  if (!verb) return false;
  rest = rest.slice(verb[0].length).trimStart();
  const object = PLACEHOLDER_OBJECT.exec(rest);
  if (!object) return false;
  rest = rest.slice(object[0].length).trimStart();
  return EMPTY_TAIL.test(rest);
}

/**
 * True only when the goal's edit verb has a bare deictic or placeholder object and no user direction has since named
 * anything (a direction that is not itself such a request is read as the person naming the target).
 */
export function readVagueTargetRequest(goal: string, userDirections: readonly string[] = []): boolean {
  if (!isVagueTargetText(goal)) return false;
  return userDirections.every(direction => direction.trim() === '' || isVagueTargetText(direction));
}
