import { stripConversationalEdgesV1 } from '@/lib/command/requestNormalizer';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { CreativeAssignmentStraightenProposalV1 } from './geometryAndNoise';
import { isStudioLightBackground } from './photoCorrection';
import { linear, type PhotoStatistics } from './photoStatistics';
import { repairAskSpellingV1 } from './spellingRepair';

// Whole phrases only: a word left over ("clean it up for my shop", "the lighting is bad on the left") keeps the reading
// it had, because the leftover may be the part that matters.

const PRONOUN = '(?:it|this|that)';
const PHOTO = `(?:${PRONOUN}|(?:the|this|that|my) (?:photo|image|picture|shot|pic))`;
const DEGREE = '(?:(?:a (?:little )?(?:bit|little)|just|really|so|very|pretty|kind of|kinda) )?';
const ONE_FAULT = '(?:off|wrong|bad|weird|odd|strange|terrible|awful|horrible|ugly|cheap|amateurish|unprofessional|not (?:quite )?right|not (?:very )?good)';
const FAULT = `${ONE_FAULT}(?: and ${DEGREE}${ONE_FAULT})?`;
const IS = "(?:'s| is| looks| feels| seems)";
const phrase = (...forms: readonly string[]) => new RegExp(`^(?:${forms.join('|')})$`, 'u');

const CLEAN_UP = phrase(`(?:clean|tidy) (?:up(?: ${PHOTO})?|${PHOTO}(?: up)?)`, `make ${PHOTO} (?:look )?cleaner`);
const ABOUT = `(?: (?:here|(?:with|about|in) ${PHOTO}))?`;
const COMPLAINT = phrase(
  `(?:something${IS}|there(?:'s| is) something) ${DEGREE}${FAULT}${ABOUT}`,
  `(?:${PHOTO}${IS}|its|looks) ${DEGREE}${FAULT}`,
  `(?:something|${PHOTO}) (?:isn't|is not|(?:doesn't|does not) (?:look|feel|seem)) (?:quite |very )?(?:right|good)${ABOUT}`,
);
const LIGHTING = phrase(`(?:the )?light(?:ing)?${IS} ${DEGREE}(?:${FAULT}|poor)`, '(?:bad|poor|terrible|awful|weird) light(?:ing)?');
const POLISH = phrase(`make ${PHOTO} (?:look )?(?:more )?(?:expensive|premium|luxurious|high[- ]end|upscale|classy|polished)`);
const WHITEN = phrase(`whiten(?: ${PRONOUN})?`, `make ${PRONOUN} (?:look )?whiter`);
const WHITEN_PHOTO = phrase(`whiten(?: ${PHOTO})?`, `make ${PHOTO} (?:look )?whiter`);
const TIDY_BACKGROUND = phrase(
  '(?:tidy|neaten) (?:up )?(?:the )?(?:background|backdrop)(?: up)?', '(?:clean|fix|improve|sort out) (?:the )?(?:background|backdrop)(?: up)?',
  'make (?:the )?(?:background|backdrop) (?:look )?(?:tidier|neater|nicer|better|tidy|neat|clean)',
  `(?:the )?(?:background|backdrop)${IS} ${DEGREE}(?:${FAULT}|messy|untidy|dirty|dingy|a mess)`,
);
const wordsOf = (text: string) => stripConversationalEdgesV1(repairAskSpellingV1(text).text);

/** Where one thing said ends and the next begins; "so bad" and "cheap and ugly" are one thing. "With" is not here: "fix it with the pen" is one request. */
const NEXT_PART = new RegExp(`[,;.!?\\n]+|\\s+(?:and|but|so|then|because)\\s+(?!${DEGREE}${ONE_FAULT}\\b)`, 'iu');
export const askPartsV1 = (text: string): readonly string[] => text.split(NEXT_PART).filter(part => stripConversationalEdgesV1(part) !== '');

/** What a vague request the measured correction can answer is about. */
export type VagueAsk = 'clean-up' | 'complaint' | 'lighting' | 'polish';
export function readVagueAsk(text: string): VagueAsk | null {
  const words = wordsOf(text);
  return CLEAN_UP.test(words) ? 'clean-up' : COMPLAINT.test(words) ? 'complaint' : LIGHTING.test(words) ? 'lighting' : POLISH.test(words) ? 'polish' : null;
}

/** “Whiten it” or a word for the background's state: what it means depends on the photo (`vagueBackdropWordsV1`). */
export const isVagueBackdropAskV1 = (text: string): boolean => WHITEN_PHOTO.test(wordsOf(text)) || TIDY_BACKGROUND.test(wordsOf(text));

/**
 * Light all the way to the edge of the photo. `isStudioLightBackground` also counts near-white pixels anywhere, which a
 * white product on a dark backdrop has too: whitening that backdrop would be a guess.
 */
const hasLightBackdrop = (statistics: PhotoStatistics): boolean =>
  (statistics.borderHighKeyFraction ?? 0) >= 0.6 && statistics.exposureEvidence?.lightEdge === true;

/**
 * The background request a vague message stands for on this photo, or null to keep its own reading. Pass the whole
 * message: “the background is messy, replace it with marble” says what to do. “Whiten it” is about a light backdrop.
 * Words for the background's state need no click where the product stands out: on a light backdrop, or once Ask has
 * found the one subject. The background edit then cuts the product out by itself.
 */
export function vagueBackdropWordsV1(text: string, statistics: PhotoStatistics | null | undefined): string | null {
  if (!statistics) return null;
  const words = wordsOf(text), light = hasLightBackdrop(statistics);
  if (WHITEN_PHOTO.test(words)) return light ? 'whiten the background' : null;
  return (light || statistics.subjectBounds) && TIDY_BACKGROUND.test(words) ? 'clean up the background' : null;
}

/** “Whiten it” with no light backdrop to whiten: which part is a question, never a wash over the product's colour. */
export const asksWhatToWhitenV1 = (text: string, statistics: PhotoStatistics | null | undefined): boolean =>
  !!statistics?.exposureEvidence && !hasLightBackdrop(statistics) && WHITEN.test(wordsOf(text));

/** Another thing a vague request may have meant on this photo. Each is one Ask makes at once, so none leads to a refusal. */
export type VagueReading = 'brighter' | 'straighten';
/** Half a stop of room below the highlights, and half a degree of lean: less than either is not worth a chip. */
const BRIGHTER_ROOM_STOPS = 0.5, LEAN_MILLIDEGREES = 500;
export function otherVagueReadingsV1(
  statistics: PhotoStatistics | null,
  corrections: readonly Pick<CreativeAssignmentOperationValueV1, 'kind'>[],
  lean: CreativeAssignmentStraightenProposalV1 | null,
): readonly VagueReading[] {
  const readings: VagueReading[] = [];
  // The light was left alone because a dim white backdrop and a grey one measure the same. The person can tell. There a
  // glint on the product takes up the room below the highlights, but the paper still has it.
  if (statistics && !corrections.some(({ kind }) => kind === 'exposure') && !isStudioLightBackground(statistics)
    && (statistics.exposureEvidence?.maybeWhitePaper
      || statistics.highlightChannel > 0 && -Math.log2(linear(statistics.highlightChannel)) >= BRIGHTER_ROOM_STOPS)) readings.push('brighter');
  if (lean?.confident && Math.abs(lean.angleMillidegrees) >= LEAN_MILLIDEGREES) readings.push('straighten');
  return readings;
}
