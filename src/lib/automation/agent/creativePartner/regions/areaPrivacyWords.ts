/**
 * “Hide the face”, “censor the plate”, “pixelate this”, “make the name unreadable”: inside a marked area these ask
 * for the area to stop being recognisable. Ask has no pixelate operation, so the on-device interpreter reads them as
 * the strongest blur of the area (the interpreter marks the rewritten request as a privacy blur: the 24 px ceiling)
 * and the reply names the blur it made. The object is dropped: the mark already says what to hide, and
 * most nouns (“the name”, “this person”) are not words the blur reader knows. Only for a marked
 * area, and never for things a person wants gone (a logo, sticker, watermark, dust): those stay with the removal
 * readers and their refusals.
 */
const REMOVAL_OBJECT = /\b(?:logos?|watermarks?|stickers?|stamps?|labels?|badges?|emblems?|dust|specks?|scratch(?:es)?|smudges?|stains?|spots?|blemish(?:es)?|crumbs?|hairs?|lint|dirt|background|backdrop)\b/iu;
const PRIVACY_VERB = /^(?:please\s+)?(?:hide|censor|obscure|redact|anonymi[sz]e|pixel(?:l)?ate|pixeli[sz]e|mosaic|scramble)\s+(?<object>.+?)[.!]?$/iu;
const UNRECOGNISABLE = /^(?:please\s+)?make\s+(?<object>.+?)\s+(?:unrecogni[sz]able|unreadable|illegible|anonymous|impossible to (?:read|recogni[sz]e))[.!]?$/iu;

/** The request as a blur the interpreter already reads, or null when the words are not a privacy request. */
export function readCreativeAssignmentAreaPrivacyWordsV1(text: string): string | null {
  const match = PRIVACY_VERB.exec(text.trim()) ?? UNRECOGNISABLE.exec(text.trim());
  const object = match?.groups?.object?.trim();
  if (!object || REMOVAL_OBJECT.test(object) || /\b(?:and|then|but)\b|,/iu.test(object) || object.split(/\s+/u).length > 4) return null;
  return 'blur this a lot';
}
