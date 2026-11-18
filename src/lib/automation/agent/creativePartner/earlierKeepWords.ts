/**
 * Words that point back at what was kept on this photo on an earlier visit: "than last time",
 * "same as before", "last time's look". Pure wording; the values they refer to come from the
 * photo's edit memory, which the interpreter receives as `conversation.earlierKeep`.
 */

const SAME_AS_EARLIER_RE = /^(?:(?:do |apply |use |give (?:it|me) )?(?:the )?same(?: look| edit| thing| again)? (?:as|like) (?:(?:the|my) )?(?:last time|before|earlier|previously|last (?:edit|look|visit))|(?:(?:do|apply|use) )?(?:the )?same (?:look|edit|thing) again|like last time)$/u;
// Only at the end of a clause: "warmer than before the crop" means something else, so it is left as it is.
const EARLIER_COMPARISON_RE = /\s*\b(?:than|from|like|compared (?:to|with)) (?:(?:the|my|your) )?(?:last time|before|earlier|previously|last (?:edit|look|visit))$/u;
const EARLIER_POSSESSIVE_RE = /\blast time'?s\b/gu;
const THIS_PHOTO_SUFFIX_RE = / (?:for|on) this (?:photo|image|one)$/u;

export type CreativeAssignmentEarlierReferenceV1 = Readonly<{
  /** The whole clause asks for the earlier kept look again. */
  same: boolean;
  /** The wording explicitly points to the current photo. */
  thisPhoto?: true;
  /** The clause with the backward reference removed: "a bit warmer than last time" reads "a bit warmer". */
  text: string;
}>;

const normalise = (wording: string): string => wording.toLowerCase().replace(/[’‘]/gu, "'").replace(/\s+/gu, ' ').trim().replace(/[.!?,]+$/u, '');

/** Null when the clause does not point back at an earlier visit. */
export function readCreativeAssignmentEarlierReferenceV1(wording: string): CreativeAssignmentEarlierReferenceV1 | null {
  const text = normalise(wording);
  if (SAME_AS_EARLIER_RE.test(text)) return Object.freeze({ same: true, text: '' });
  const own = text.replace(THIS_PHOTO_SUFFIX_RE, '');
  if (own !== text && SAME_AS_EARLIER_RE.test(own)) return Object.freeze({ same: true, text: '', thisPhoto: true });
  const stripped = text.replace(EARLIER_COMPARISON_RE, '').replace(EARLIER_POSSESSIVE_RE, 'the').replace(/\s+/gu, ' ').trim();
  return stripped === text ? null : Object.freeze({ same: false, text: stripped });
}

/** The clause without its backward reference, for readers that only need the remaining words. */
export function withoutCreativeAssignmentEarlierReferenceV1(wording: string): string {
  const reference = readCreativeAssignmentEarlierReferenceV1(wording);
  return reference && !reference.same ? reference.text : wording;
}
