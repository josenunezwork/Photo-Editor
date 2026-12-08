/**
 * “Hide the face”, “censor the plate”, “pixelate this”, “make the name unreadable”: inside a marked area these ask
 * for the area to stop being recognisable. The on-device interpreter reads them as a pixelation of the area (square
 * mosaic blocks sized to the mark, `areaPixelateBlockPixelsV1`), and the reply names it. The object is dropped: the
 * mark already says what to hide, and most nouns (“the name”, “this person”) are not words the interpreter knows.
 * Only for a marked area, and never for things a person wants gone (a logo, sticker, watermark, dust): those stay
 * with the removal readers and their refusals. “Blur the face” is still a blur.
 */
const REMOVAL_OBJECT = /\b(?:logos?|watermarks?|stickers?|stamps?|labels?|badges?|emblems?|dust|specks?|scratch(?:es)?|smudges?|stains?|spots?|blemish(?:es)?|crumbs?|hairs?|lint|dirt|background|backdrop)\b/iu;
const PRIVACY_VERB = /^(?:please\s+)?(?:hide|censor|obscure|redact|anonymi[sz]e|pixel(?:l)?ate|pixeli[sz]e|mosaic|scramble)\s+(?<object>.+?)[.!]?$/iu;
const UNRECOGNISABLE = /^(?:please\s+)?make\s+(?<object>.+?)\s+(?:unrecogni[sz]able|unreadable|illegible|anonymous|impossible to (?:read|recogni[sz]e))[.!]?$/iu;

/** The request as the pixelation the interpreter reads, or null when the words are not a privacy request. */
export function readCreativeAssignmentAreaPrivacyWordsV1(text: string): string | null {
  const match = PRIVACY_VERB.exec(text.trim()) ?? UNRECOGNISABLE.exec(text.trim());
  const object = match?.groups?.object?.trim();
  if (!object || REMOVAL_OBJECT.test(object) || /\b(?:and|then|but)\b|,/iu.test(object) || object.split(/\s+/u).length > 4) return null;
  return 'pixelate';
}
