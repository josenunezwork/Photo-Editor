/**
 * Everyday names for the one subject a photo shows: the product of a shop photo, a person, a dish or a pet.
 * The subject reader edits them through the subject matte, and the whole-photo scene fallback leaves them alone,
 * so "darken the locker" never greys a white studio backdrop. A standalone module: the subject reader and the
 * intent compiler import each other, and a constant shared across that cycle could be read before it is set.
 */
// Left out on purpose, so their requests ask (and Ask offers the engine): clothing a person may be wearing, surfaces a
// product stands on ("table", "shelf"), and words with another meaning in a request ("can", "light", "pan").
export const SUBJECT_PRODUCT_NOUN_SOURCE = [
  'products?|items?|shoes?|sneakers?|boots?|sandals?|slippers?|trainers?|bottles?|watch(?:es)?|bags?|handbags?|backpacks?',
  'lockers?|mailbox(?:es)?|cabinets?|wallets?|purses?|suitcases?|umbrellas?|helmets?',
  'mugs?|cups?|teacups?|teapots?|kettles?|jugs?|tumblers?|flasks?|jars?|bowls?|vases?|candles?|lamps?|lanterns?|clocks?|pillows?',
  'chairs?|armchairs?|stools?|sofas?|couch(?:es)?|bench(?:es)?|box(?:es)?|packages?|baskets?|crates?|books?|notebooks?|pens?|pencils?',
  'phones?|laptops?|cameras?|headphones|earbuds|speakers?|keyboards?|toasters?|blenders?|toys?|dolls?|balls?|guitars?|bikes?|bicycles?',
  'rings?|necklaces?|bracelets?|earrings?|perfumes?|lipsticks?|soaps?',
].join('|');
export const SUBJECT_PERSON_NOUN_SOURCE = 'subject|person|people|portrait';
export const SUBJECT_SCENE_NOUN_SOURCE = 'dish|plate|food|meal|dog|puppy|cat|kitten|pet|animal';

/** One word that names the whole subject. */
export const SUBJECT_NOUN_RE = new RegExp(
  `^(?:${SUBJECT_PERSON_NOUN_SOURCE}|${SUBJECT_PRODUCT_NOUN_SOURCE}|${SUBJECT_SCENE_NOUN_SOURCE})$`, 'u');

/** What a product is made of or for: "the coffee mug" is still the whole subject, and "coffee" is not its colour. */
const SUBJECT_KIND_SOURCE = 'wood|wooden|metal|steel|leather|ceramic|porcelain|glass|plastic|paper|cardboard|fabric|canvas|wicker|rubber'
  + '|coffee|tea|water|wine|desk|floor|table|kitchen|office|garden|travel|storage|gift|running|toy|phone|teddy';
export const SUBJECT_KIND_RE = new RegExp(`^(?:${SUBJECT_KIND_SOURCE})$`, 'u');

/** Words that place a target among several, so they name one of them rather than the whole subject. */
export const SUBJECT_POSITION_RE = /^(?:left|right|top|bottom|upper|lower|front|back|middle|centre|center|first|second|third|last|other|far|near|inner|outer|side)$/u;
