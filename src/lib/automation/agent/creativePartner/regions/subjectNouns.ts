/**
 * Everyday names for the one subject a photo shows: the product of a shop photo, a person, a dish or a pet.
 * The subject reader edits them through the subject matte, and the whole-photo scene fallback leaves them alone,
 * so "darken the locker" never greys a white studio backdrop. A standalone module: the subject reader and the
 * intent compiler import each other, and a constant shared across that cycle could be read before it is set.
 */
export const SUBJECT_PRODUCT_NOUN_SOURCE = 'products?|items?|shoes?|sneakers?|boots?|bottles?|watch(?:es)?|bags?|handbags?|backpacks?|lockers?|mailbox(?:es)?|cabinets?|mugs?|cups?|jars?|vases?|candles?|lamps?|box(?:es)?|tubes?|teapots?|kettles?';
export const SUBJECT_PERSON_NOUN_SOURCE = 'subject|person|people|portrait';
export const SUBJECT_SCENE_NOUN_SOURCE = 'dish|plate|food|meal|dog|puppy|cat|kitten|pet|animal';

/** One word that names the whole subject. */
export const SUBJECT_NOUN_RE = new RegExp(
  `^(?:${SUBJECT_PERSON_NOUN_SOURCE}|${SUBJECT_PRODUCT_NOUN_SOURCE}|${SUBJECT_SCENE_NOUN_SOURCE})$`, 'u');

/** Words that place a target among several, so they name one of them rather than the whole subject. */
export const SUBJECT_POSITION_RE = /^(?:left|right|top|bottom|upper|lower|front|back|middle|centre|center|first|second|third|last|other|far|near|inner|outer|side)$/u;
