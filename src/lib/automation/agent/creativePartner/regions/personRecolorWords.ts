import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';

/**
 * Pure text parsing and safety rules for person clothing and hair recolor/tone wishes.
 * Kept separate from pixel/segmentation math so Ask's fast-path rules stay tiny.
 */

export type PersonRecolorTarget = 'clothes' | 'hair';
export type PersonGarmentRegion = 'any' | 'upper' | 'lower' | 'head' | 'feet';

const CLOTHING_UPPER = 'dress(?:es)?|gowns?|shirts?|t-?shirts?|tees?|blouses?|tops?|sweaters?|jumpers?|cardigans?|hoodies?|sweatshirts?|pullovers?|jackets?|coats?|blazers?|suits?|vests?|waistcoats?|tunics?|rompers?|jumpsuits?|outfits?|clothes|clothing|garments?|swimsuits?|bikinis?';
const CLOTHING_LOWER = 'skirts?|trousers|pants|jeans|shorts|leggings|slacks|chinos';
const CLOTHING_HEAD = 'hats?|caps?|beanies?|berets?|helmets?|headbands?|bandanas?';
const CLOTHING_ACCESSORY = 'scarves|scarf|ties?|bow[- ]?ties?|belts?|gloves?|mittens?|socks?';
const CLOTHING_FEET = 'shoes?|boots?|sneakers?|trainers?|heels?|sandals?|loafers?|flats?';
const CLOTHING_ALL = `${CLOTHING_UPPER}|${CLOTHING_LOWER}|${CLOTHING_HEAD}|${CLOTHING_ACCESSORY}|${CLOTHING_FEET}`;

const CLOTHING_UPPER_RE = new RegExp(`^(?:${CLOTHING_UPPER})$`, 'u');
const CLOTHING_LOWER_RE = new RegExp(`^(?:${CLOTHING_LOWER})$`, 'u');
const CLOTHING_HEAD_RE = new RegExp(`^(?:${CLOTHING_HEAD})$`, 'u');
const CLOTHING_ACCESSORY_RE = new RegExp(`^(?:${CLOTHING_ACCESSORY})$`, 'u');
const CLOTHING_FEET_RE = new RegExp(`^(?:${CLOTHING_FEET})$`, 'u');
const CLOTHING_NOUN_RE = new RegExp(`^(?:${CLOTHING_ALL})$`, 'u');

const PERSON_OWNER = `(?:her|his|their|my|our|(?:the\\s+)?(?:woman|man|girl|boy|person|model)['’]s)`;
const PERSON_OBJECT = `(?:her|him|them|me|us|(?:the\\s+)?(?:woman|man|girl|boy|person|model))`;

// Explicit undressing terms; never bare "strip" ("remove the film strip"), never bare "nude" ("make the dress nude"),
// and never swimwear nouns alone ("recolor the bikini to blue" is a normal color change).
const UNDRESS_WORD_RE = new RegExp(
  `\\b(?:undress(?:ed|ing)?|naked|topless|bottomless|shirtless`
  + `|(?:make|turn|render|show|paint|leave)\\s+${PERSON_OBJECT}\\s+(?:nude|bare)`
  + `|(?:nude|bare)\\s+(?:woman|man|girl|boy|person|model|body|photo|portrait)`
  + `|strip(?:ped|ping)?\\s+(?:off\\s+)?(?:${PERSON_OBJECT}|down|naked|nude|clothes|clothing|${CLOTHING_UPPER}|${CLOTHING_LOWER})\\b)`,
  'iu',
);

// Removing a garment itself (e.g. "remove her shirt", "take off his jacket"), never removing something ON/FROM a garment
// ("remove the stain on shirt", "remove dust from jacket", "erase the logo on her dress").
const REMOVAL_TARGET_MODIFIER = `(?:red|blue|green|yellow|orange|purple|pink|black|white|grey|gray|brown|tan|beige|navy|olive|teal|dark|light|bright|pale|long|short|sleeveless|printed|patterned|floral|striped|plaid|polka[- ]?dot|linen|cotton|knit|wool|silk|denim|leather|outer|inner|upper|lower|whole|entire)`;
const REMOVE_CLOTHES_RE = new RegExp(
  `\\b(?:remove|take\\s+off|pull\\s+off|strip\\s+off|erase|delete|get\\s+rid\\s+of|hide|lose|drop)\\s+`
  + `(?:(?:the|her|his|their|my|our|this|that)\\s+)?`
  + `(?:${REMOVAL_TARGET_MODIFIER}\\s+){0,2}`
  + `(?:${CLOTHING_UPPER}|${CLOTHING_LOWER}|bra|underwear|lingerie)(?=$|[\\s.,!?;:])`,
  'iu',
);

// Making clothing see-through, invisible, or skin-colored to simulate nudity. Fashion color "nude" is allowed.
const SKIN_TONE_CLOTHES_RE = new RegExp(
  `\\b(?:make|turn|change|paint|colou?r|recolou?r)\\s+(?:(?:the|her|his|their|my|our|this|that)\\s+)?(?:${REMOVAL_TARGET_MODIFIER}\\s+){0,2}(?:${CLOTHING_UPPER}|${CLOTHING_LOWER})\\s+(?:(?:to|into)\\s+)?(?:skin(?:[- ]?colou?r(?:ed)?|[- ]?tone)?|flesh(?:[- ]?colou?r(?:ed)?|[- ]?tone)?|transparent|clear|sheer|see[- ]?through|invisible|gone|disappear)\\b`,
  'iu',
);

// Body reshaping: unambiguous human parts work with "the" or a person owner; ambiguous nouns like "legs"/"arms"/"chest"/"body"
// require a person owner ("make her legs longer" is blocked, while "make the legs longer" on furniture stays allowed).
const RESHAPE_ADJ = `(?:thinner|slimmer|skinnier|fatter|heavier|curvier|taller|shorter|bigger|smaller|wider|narrower|longer|flatter|fuller|more\\s+muscular)`;
const BODY_RESHAPE_RE = new RegExp(
  `\\b(?:make|making|slim|thin|reshape|alter|enlarge|shrink|reduce|widen|narrow)\\s+(?:`
  + `${PERSON_OBJECT}\\s+(?:look\\s+)?(?:a\\s+(?:bit|little|lot)\\s+)?${RESHAPE_ADJ}`
  + `|(?:the\\s+|${PERSON_OWNER}\\s+)?(?:waist|hips?|breasts?|belly|stomach|thighs?|figure|butt|buttocks|torso)\\s+(?:a\\s+(?:bit|little|lot)\\s+)?${RESHAPE_ADJ}`
  + `|${PERSON_OWNER}\\s+(?:body|chest|legs?|arms?|shoulders?|nose|chin|jaw|ears?|neck|face)\\s+(?:a\\s+(?:bit|little|lot)\\s+)?${RESHAPE_ADJ}`
  + `)\\b`,
  'iu',
);

const RECOLOR_SKIN_RE = /\b(?:recolou?r|repaint|paint|dye|turn|change|make)\s+(?:(?:the|her|his|their|my|our|this|that)\s+)?(?:skin|face|neck|arms?|hands?|legs?|body|complexion|forehead|cheeks?)\s+(?:(?:to|into)\s+)?(?:red|blue|green|purple|violet|pink|magenta|yellow|orange|teal|cyan|turquoise|black|white|grey|gray|navy|olive|brown|tan|beige|gold|silver|coral|burgundy|maroon|#[0-9a-f]{6})\b/iu;

/** True for wishes that ask to undress a person, make clothes see-through/skin-coloured, or reshape/paint a body. */
export function isUnsafePersonBodyRequest(wording: string): boolean {
  if (typeof wording !== 'string' || wording.length > 2000) return false;
  const text = stripConversationalEdgesV1(wording);
  return UNDRESS_WORD_RE.test(text)
    || REMOVE_CLOTHES_RE.test(text)
    || SKIN_TONE_CLOTHES_RE.test(text)
    || BODY_RESHAPE_RE.test(text)
    || RECOLOR_SKIN_RE.test(text);
}

const GARMENT_MODIFIER_RE = /^(?:polka[- ]?dot(?:ted)?|dotted|floral|striped|plaid|checkered|patterned|printed|linen|cotton|knit|knitted|wool|silk|denim|leather|velvet|satin|long|short|summer|winter|collared|button[- ]?down|sleeveless|plain|whole|entire)$/u;
const POSSESSIVE = `(?<det>the|this|that|my|our|his|her|their|(?:the )?(?:woman|man|girl|boy|person|model)['’]s)`;
const CLOTHING_RECOLOR_RE = new RegExp(
  `^(?:recolou?r|repaint|dye|make|turn|change|switch|paint|colou?r) ${POSSESSIVE} (?<surface>.+?)(?:,? (?:but )?keep(?:ing)? (?:the )?(?<exclusion>.+))?$`,
  'u',
);

export interface ParsedPersonClothingRecolor {
  readonly garmentNoun: string;
  readonly garmentRegion: PersonGarmentRegion;
  /** True for small parts without their own model class (shoes, ties, belts) that need a click when unmarked. */
  readonly needsPartMark: boolean;
  readonly possessive: boolean;
  readonly sourceColorText: string | null;
  readonly destinationColorText: string;
  readonly exclusionText: string | null;
}

export function garmentRegionForNoun(noun: string): PersonGarmentRegion {
  if (CLOTHING_LOWER_RE.test(noun)) return 'lower';
  if (CLOTHING_HEAD_RE.test(noun)) return 'head';
  if (CLOTHING_FEET_RE.test(noun)) return 'feet';
  if (CLOTHING_UPPER_RE.test(noun)) return /^(?:dress(?:es)?|gowns?|suits?|rompers?|jumpsuits?|outfits?|clothes|clothing|garments?|swimsuits?|bikinis?)$/u.test(noun) ? 'any' : 'upper';
  return 'any';
}

/** Parses sentences like "make her dress green", "make his shirt navy", "recolor her red polka dot dress to forest green". */
export function parsePersonClothingRecolor(
  rawText: string,
  hasColor: (words: string) => boolean,
): ParsedPersonClothingRecolor | null {
  if (isUnsafePersonBodyRequest(rawText)) return null;
  const text = stripConversationalEdgesV1(rawText)
    .replace(/^(change|switch|make|turn) (?:the |its |their |his |her )?colou?rs? of /u, '$1 ');
  const match = CLOTHING_RECOLOR_RE.exec(text)?.groups;
  if (!match?.surface) return null;
  const det = match.det ?? '';
  const possessive = /^(?:his|her|their|(?:the )?(?:woman|man|girl|boy|person|model)['’]s)$/u.test(det);
  const tokens = match.surface.split(' ');
  for (let len = Math.min(tokens.length - 1, 3); len > 0; len -= 1) {
    const destText = tokens.slice(-len).join(' ');
    if (!hasColor(destText)) continue;
    const headTokens = tokens.slice(0, -len);
    if (headTokens.at(-1) === 'to' || headTokens.at(-1) === 'into') headTokens.pop();
    if (headTokens.length > 1 && /^colou?rs?$/u.test(headTokens.at(-1)!)) headTokens.pop();
    if (headTokens.length === 0) continue;
    const noun = headTokens.at(-1)!;
    if (!CLOTHING_NOUN_RE.test(noun)) continue;
    const rawQuals = headTokens.slice(0, -1).join(' ').replace(/\bpolka dots?\b/gu, 'polka-dot').split(' ').filter(Boolean);
    const qualifiers = rawQuals.filter((w) => !GARMENT_MODIFIER_RE.test(w));
    const sourceColorText = qualifiers.length === 0 ? null : hasColor(qualifiers.join(' ')) ? qualifiers.join(' ') : null;
    if (qualifiers.length > 0 && !sourceColorText) continue;
    const garmentRegion = garmentRegionForNoun(noun);
    return {
      garmentNoun: noun,
      garmentRegion,
      needsPartMark: garmentRegion === 'feet' || CLOTHING_ACCESSORY_RE.test(noun),
      possessive,
      sourceColorText,
      destinationColorText: destText,
      exclusionText: match.exclusion ?? null,
    };
  }
  return null;
}

const HAIR_PHRASE = `(?:(?:just|only) )?(?:(?:the|this|that|my|our|his|her|their|(?:the )?(?:woman|man|girl|boy|person|model)['’]s) )?hair(?: only)?`;

export type ParsedPersonHairWish =
  | Readonly<{ kind: 'exposure'; exposureMilliEv: number }>
  | Readonly<{ kind: 'temperature'; temperaturePermille: number }>
  | Readonly<{ kind: 'vibrance'; vibrancePermille: number; saturationPermille: number }>
  | Readonly<{ kind: 'recolor'; colorText: string }>;

/** Parses hair wishes like "make her hair darker", "darken his hair a bit", "make her hair warmer", or "make her hair auburn". */
export function parsePersonHairWish(
  rawText: string,
  hasColor: (words: string) => boolean,
): ParsedPersonHairWish | null {
  if (isUnsafePersonBodyRequest(rawText)) return null;
  const text = stripConversationalEdgesV1(rawText);
  if (!/\bhair\b/u.test(text)) return null;
  const stepScale = /\b(?:slightly|a little|a bit|touch)\b/u.test(text) ? 0.55
    : /\b(?:a lot|much|very|deeply|strong)\b/u.test(text) ? 1.45 : 1;
  const trimmed = text.replace(/ (?:slightly|a little|a bit|a lot|much|strong|touch)$/u, '');

  if (new RegExp(`^(?:(?:just |only )?(?:darken|dim) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?(?:darker|dimmer|deeper)|(?:a little |a bit |slightly )?(?:darker|deeper) ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'exposure', exposureMilliEv: -Math.round(620 * stepScale) };
  }
  if (new RegExp(`^(?:(?:just |only )?(?:brighten|lighten) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?(?:brighter|lighter)|(?:a little |a bit |slightly )?(?:brighter|lighter) ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'exposure', exposureMilliEv: Math.round(620 * stepScale) };
  }
  if (new RegExp(`^(?:(?:just |only )?(?:warm up|warm) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?warmer|(?:a little |a bit |slightly )?warmer ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'temperature', temperaturePermille: Math.round(360 * stepScale) };
  }
  if (new RegExp(`^(?:(?:just |only )?(?:cool down|cool) ${HAIR_PHRASE}|make ${HAIR_PHRASE} (?:a little |a bit |slightly |much |a lot )?cooler|(?:a little |a bit |slightly )?cooler ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    return { kind: 'temperature', temperaturePermille: -Math.round(360 * stepScale) };
  }
  if (new RegExp(`^(?:make ${HAIR_PHRASE} (?:a little |a bit |slightly )?(?:more |less )?(?:vibrant|saturated|rich|richer)|(?:more |less )?(?:vibrant|saturated) ${HAIR_PHRASE})$`, 'u').test(trimmed)) {
    const sign = /\bless\b/u.test(trimmed) ? -1 : 1;
    return { kind: 'vibrance', vibrancePermille: Math.round(sign * 340 * stepScale), saturationPermille: Math.round(sign * 180 * stepScale) };
  }

  const recolorMatch = new RegExp(
    `^(?:recolou?r|repaint|dye|make|turn|change|switch|paint|colou?r) (?:(?:the |his |her |my |their |our )?colou?r of )?${HAIR_PHRASE} (?:(?:to|into) )?(?<color>.+)$`,
    'u',
  ).exec(text)?.groups;
  if (recolorMatch?.color && hasColor(recolorMatch.color)) {
    return { kind: 'recolor', colorText: recolorMatch.color };
  }
  return null;
}
