const LEAD = '(?:(?:please|just|now|but|and|ok(?:ay)?|no|hmm|make it|make that|do it|do|i want it|i want|can (?:you|it) (?:be|do|make it)|could (?:you|it) (?:be|do|make it)|it should be|it is|it\'s|that is|that\'s|this is) )*';
const BIT = '(?:(?:a|an?other|one)? ?(?:tiny |little |wee )?(?:bit|little|touch|tad|notch)|slightly|somewhat|much|a lot|way|far|even|still|quite)';
const MEASURE = [
  '(?:less|more)(?: (?:strong|subtle|intense|of (?:it|that|this)))?', 'stronger|weaker|softer|gentler|subtler|milder|bolder|harder', '(?:too|so|not so|not that|not as|not) (?:much|strong|weak|little|subtle|heavy)', 'not (?:strong )?enough',
  '(?:only |just |about )?half(?: (?:of )?(?:that|it|this|the (?:strength|amount|effect))| as (?:much|strong))?', '(?:twice|double)(?: (?:that|it|this|the (?:strength|amount|effect)|as (?:much|strong)))?', '(?:tone|dial|turn|bring) (?:it|that|this) (?:down|back|up)', 'further|once more',
].join('|');
const ABOUT_IT = new RegExp(`^${LEAD}(?:${BIT} )*(?:${MEASURE})(?: (?:than (?:that|this|now|before)|please|now|then))*$`, 'u');

/** "A bit less", "stronger", "half of that": they name nothing in the photo, and mean how strong the edit before came out. */
export function isAboutTheEditBefore(sentence: string): boolean {
  return ABOUT_IT.test(sentence.toLowerCase().replace(/[’‘]/gu, "'").replace(/[,.!?…]+/gu, ' ').replace(/\s+/gu, ' ').trim());
}

/** What the new Ask's Keep was asked for, by its step in History: gone with the step, and never written down anywhere. */
const kept = new WeakMap<object, string>();
export const rememberKeptWish = (step: object | undefined, words: string): void => { if (step) kept.set(step, words); };
export const wishKeptIn = (step: object | undefined): string | null => (step && kept.get(step)) ?? null;

/** The person's words for the one who makes it: with the wish they are measured against, when that stands right before them in the photo. */
export function withTheEditBefore(words: string, step: object | undefined): string {
  const before = isAboutTheEditBefore(words) ? wishKeptIn(step) : null;
  return before === null ? words : `${words}\n(They mean the edit made just before. It is in the photo now, as its newest part, and was asked for with: “${before}”. Change how strong that is, and nothing else.)`;
}
