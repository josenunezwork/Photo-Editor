import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { castNobodyNamed, colorOfLight } from './colorOfLight';
import type { PhotoStatistics } from './photoStatistics';
import { boundedEditDistanceV1, repairAskSpellingV1 } from './spellingRepair';
import { readVagueAsk } from './vagueAskReading';

export type ColourCast = 'blue' | 'yellow' | 'green' | 'magenta' | 'orange' | 'red' | 'neutral';
const wordsOf = (text: string) => text.toLowerCase().replace(/[’‘]/gu, "'").trim().replace(/[.!?]+$/u, '')
  .replace(/\s+/gu, ' ').replace(/^(?:(?:please|can you|could you|just) )+/u, '').replace(/ please$/u, '');

/**
 * Words that name a fault as soon as they are said of the photo ("it's blurry"), and the words that correct each.
 * Every other quality ("it's sharp", "it's cool") may be praise: see `readPhotoStatement`.
 */
const PHOTO_FAULTS: Readonly<Record<string, string>> = Object.freeze({
  flat: 'more contrast', dull: 'more contrast', 'washed out': 'more contrast', lifeless: 'more contrast',
  grey: 'more contrast', gray: 'more contrast', drab: 'more contrast',
  hazy: 'more clarity', foggy: 'more clarity', faded: 'more colorful', muddy: 'more clarity',
  soft: 'sharper', blurry: 'sharper', blurred: 'sharper', fuzzy: 'sharper', unfocused: 'sharper', unsharp: 'sharper', 'out of focus': 'sharper',
  harsh: 'softer', noisy: 'too noisy', grainy: 'too grainy',
  underexposed: 'too dark', dark: 'too dark', dim: 'too dark', gloomy: 'too dark',
  overexposed: 'too bright', 'blown out': 'too bright', bright: 'too bright',
  ...Object.fromEntries(['yellow', 'blue', 'red', 'green', 'orange', 'magenta', 'pink', 'warm', 'cold', 'contrasty', 'saturated', 'glaring']
    .map(word => [word, `too ${word}`])),
});
const DEGREE = '(?:(a (?:little |tiny )?(?:bit|little|touch|tad)|slightly|a lot|way|far|much|really|very|so|pretty|quite|rather|kind of|kinda|sort of|just) )?';
const STATEMENT_RE = new RegExp(
  '^(?:(?:(?:(?:it|this|that|(?:(?:the|this|that|my) )?(?:photo|image|picture|shot|pic)) )?(still )?(?:looks?|is|seems?|feels?|came out|turned out)'
  + "|(?:it|that|(?:the|this|that|my) (?:photo|image|picture|shot|pic))'s|its) )?(still )?" + DEGREE + '(?:(too|overly) )?([a-z]+(?: [a-z]+){0,2})$', 'u');
export interface PhotoStatement {
  readonly quality: string;
  /** "Too", "overly", "a bit" or "still": the words make any quality a fault, not praise. */
  readonly fault: boolean;
  readonly tooMuch: boolean;
  /** Said of the photo ("it's …", "looks …"). False for "still darker" and "look vintage", which can be requests. */
  readonly ofPhoto: boolean;
  readonly degree: 'small' | 'normal' | 'large';
}

/** Words that say how the photo is ("it's a bit dark", "too warm"), never a request to make it so. */
export function readPhotoStatement(text: string): PhotoStatement | null {
  const words = wordsOf(text);
  const match = STATEMENT_RE.exec(words);
  if (!match) return null;
  const [, stillBefore, stillAfter, degree, too, quality] = match;
  // Without "it's" or "looks", only "too" and "still" tell a statement from a request ("a bit dark").
  const said = /^(?:(?:it|this|that|the|my|photo|image|picture|shot|pic)(?:'s)? |its |(?:still )?(?:looks?|is|seems?|feels?|came out|turned out) )/u.test(words);
  const still = stillBefore !== undefined || stillAfter !== undefined;
  if (!said && !too && !still) return null;
  const small = degree !== undefined && /^(?:a (?!lot)|slightly)/u.test(degree);
  return { quality: quality!, fault: too !== undefined || still || small, tooMuch: too !== undefined, ofPhoto: said && !/^(?:look|seem|feel) /u.test(words),
    degree: small ? 'small' : degree !== undefined && /^(?:a lot|way|far|much)$/u.test(degree) ? 'large' : 'normal' };
}

/** A complaint names the unwanted state; an explicit styling wish keeps its own direction. */
export function readPhotoComplaint(text: string): string | null {
  const statement = readPhotoStatement(text);
  return statement && Object.hasOwn(PHOTO_FAULTS, statement.quality) ? statement.quality : null;
}

/** Whole requests only: named casts are white balance, while plural colour ranges keep their meaning. */
export function readColourCastRequest(text: string): ColourCast | null {
  const words = wordsOf(repairAskSpellingV1(text).text);
  if (/^(?:(?:fix|correct|balance) (?:the )?white balance|neutrali[sz]e (?:the )?colou?rs)$/u.test(words)) return 'neutral';
  const removed = /^(?:remove|fix|correct|reduce) (?:the |a |an )?(blue|yellow|green|magenta|orange|red) (?:colou?r )?cast$/u.exec(words);
  if (removed) return removed[1] as ColourCast;
  if (/^(?:(?:(?:it|this|that|(?:(?:the|this|that|my) )?(?:photo|image|picture)) )?has (?:a |an )?)?(?:(?:colou?r|fluorescent|tungsten) cast|(?:weird|strange|odd|off|fluorescent) tint)$/u.test(words)) return 'neutral';
  const complaint = readPhotoComplaint(words);
  if (complaint && /^(?:blue|yellow|green|magenta|orange|red)$/u.test(complaint)) return complaint as ColourCast;
  const less = /^(?:make it )?less (blue|yellow|green|magenta|orange|red) overall$/u.exec(words);
  return less ? less[1] as ColourCast : null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const CAST_SMALL_TEMPERATURE = 50;
export const CAST_SMALL_TINT = 50;
export const CAST_MAX_TEMPERATURE = 180;
export const CAST_MAX_TINT = 140;

export interface ExistingWhiteBalance {
  readonly temperaturePermille?: number;
  readonly tintPermille?: number;
}

/** Temperature and tint, in permille, that bring a gray with these amounts of red and blue against green back to gray. */
export function whiteBalanceOf(red: number, blue: number): readonly [number, number] {
  const r = 1 / red, b = 1 / blue, tint = (r + b - 2) / (0.12 * (1 + r + b));
  return [(r - b) * (1 - 0.12 * tint) / 0.6 * 1000, tint * 1000];
}

/** Brings the grays of a photo lit in this color back to gray. */
export function castOperation(light: readonly [red: number, blue: number]): CreativeAssignmentOperationValueV1 {
  const [temperaturePermille, tintPermille] = whiteBalanceOf(...light).map(value => Math.round(clamp(value, -1000, 1000)) || 0) as [number, number];
  return { kind: 'temperature', temperaturePermille, tintPermille };
}

/**
 * The person has said which color is wrong; the photo says how much. A whole photo is judged by the color of its light and
 * corrected in full. A part of a photo has only its near-gray pixels, so there the step stays moderate
 * (`CAST_MAX_TEMPERATURE` / `CAST_MAX_TINT`). A shift already in the active draft is subtracted.
 */
export function measuredColourCastCorrection(
  stats: PhotoStatistics,
  cast: ColourCast,
  existing?: ExistingWhiteBalance,
): CreativeAssignmentOperationValueV1 {
  const [r, g, b] = stats.neutralMean;
  const detected = cast === 'neutral' ? castNobodyNamed(stats) : null;
  const light = (cast === 'yellow' || cast === 'orange' ? colorOfLight(stats, 'yellow') : cast === 'blue' || cast === 'green' ? colorOfLight(stats, cast) : detected ? colorOfLight(stats, detected) : null) ?? stats.lightColor;
  const weight = light ? 1 : stats.hasCleanNeutralReference === true ? 0.85 : 0.45;
  const [temperature, tint] = (light ? whiteBalanceOf(...light) : stats.neutralCount >= 8 && r > 0 && g > 0 && b > 0 ? whiteBalanceOf(r / g, b / g) : [0, 0])
    .map(value => value * weight) as [number, number];
  const maxTemperature = light ? 1000 : CAST_MAX_TEMPERATURE, maxTint = light ? 1000 : CAST_MAX_TINT;
  const curTemp = existing?.temperaturePermille ?? 0, curTint = existing?.tintPermille ?? 0;
  const free = (measured: number, current: number, cap: number) => Math.round(clamp(measured, -cap, cap) - current);
  const directed = (measured: number, current: number, sign: number, floor: number, cap: number) =>
    Math.round(sign * Math.max(floor, clamp(measured * sign, 0, cap) - Math.max(0, current * sign)));
  let t = 0, ti = 0;
  if (cast === 'neutral') {
    t = free(temperature, curTemp, maxTemperature);
    ti = free(tint, curTint, maxTint);
    // A direct white-balance request still offers a reversible small step when the neutral estimate is balanced.
    if (Math.hypot(t, ti) < CAST_SMALL_TEMPERATURE) { t = temperature < 0 ? -CAST_SMALL_TEMPERATURE : CAST_SMALL_TEMPERATURE; ti = 0; }
  } else {
    const warmer = cast === 'blue' ? 1 : -1, pinker = cast === 'green' ? 1 : -1;
    if (cast !== 'green' && cast !== 'magenta') {
      t = directed(temperature, curTemp, warmer, CAST_SMALL_TEMPERATURE, maxTemperature);
      // Lamps and shade are seldom purely yellow or blue: once the photo agrees with the person, the rest of the cast goes too,
      // but never more of it than of the color the person named.
      if (light && cast !== 'red' && temperature * warmer > 0) ti = free(tint, curTint, Math.min(maxTint, Math.abs(temperature)));
    }
    if (cast === 'green' || cast === 'magenta' || cast === 'red') {
      ti = directed(tint, curTint, pinker, CAST_SMALL_TINT, maxTint);
      if (light && cast !== 'red' && tint * pinker > 0) t = free(temperature, curTemp, Math.min(maxTemperature, Math.abs(tint)));
    }
  }
  return { kind: 'temperature', temperaturePermille: t, tintPermille: ti };
}

export type MeasuredWish = 'pop' | 'professional' | 'nicer' | 'vitality' | 'light' | 'dim' | 'dim again' | 'faded' | 'even';
const FADED_RE = /^(?:(?:bring|get|give me) (?:back )?(?:the |its |my )?(?:original |old |lost )?colou?rs?(?: back)?|restore (?:the |its )?(?:original |old |lost |faded )?colou?rs?|(?:fix|repair) the (?:faded colou?rs?|fading)|(?:the |its )?colou?rs? (?:(?:has|have) faded|(?:is|are|looks?) (?:so |too |all |very )?faded)|(?:it|this|the (?:photo|picture|print)) has lost (?:its |the |all )?(?:the )?colou?rs?)$/u;
const HAZE_RE = /^(?:(?:remove|clear|take away|get rid of|reduce) (?:the |this |that )?(?:haze|fog)|dehaze(?: (?:it|this|the photo))?|(?:make it )?less (?:hazy|foggy|washed out))$/u;
/** Light that is missing on a side of the photo; "her face is too dark" names a thing and still wants its click. */
const UNEVEN_RE = /^(?:(?:one|the (?:left|right|other)|the (?:left|right)[- ]hand) (?:side|half)(?: (?:of|in) (?:it|the (?:photo|image|picture)))?|half(?: of)? (?:it|the (?:photo|image|picture))|(?:a )?part of (?:it|the (?:photo|image|picture))) (?:is|looks|seems) (?:(?:too|very|so|much too|way too|a bit too|a bit) )?(?:dark|in (?:the )?shade|in (?:the )?shadow)$|^(?:the )?light(?:ing)? is (?:too |very |so )?uneven$|^even out the light(?:ing)?$/u;
const DARK_THING_RE = /^(?:the|her|his|my|their|its|this|that) (?!(?:whole |entire )?(?:photo|image|picture|shot|pic)\b)[a-z]+(?: [a-z]+){0,3} (?:is|are|looks?|seems?) (?:(?:(?:much |way |far )?too|very|so|really) )?dark$/u;
/** "Her face is too dark", about a thing that is chosen: it gets the light it lacks. "A bit dark" and "still too dark" stay one step. */
export const saysThingIsDark = (text: string): boolean => { const words = wordsOf(repairAskSpellingV1(text).text); return !/\bstill\b/u.test(words) && DARK_THING_RE.test(words); };
/** The words of the sentences about light on one side and about lost color. Typed wrong they are read as these, but only in such a sentence. */
const SENTENCE_WORDS = 'side half part left right hand photo image picture dark shade shadow light lighting uneven bring back original color colors restore faded fading'.split(' ');
const mended = (words: string) => words.replace(/[a-z]{4,}/gu, word => SENTENCE_WORDS.includes(word) ? word
  : SENTENCE_WORDS.find(known => boundedEditDistanceV1(word, known, 1) === 1) ?? word);
/** `statistics` admits the wishes only some photos serve: "make it look expensive" one open in Ask (see `measuredCorrectionKind`), "still too bright" one on white. */
export function readMeasuredWish(text: string, statistics?: PhotoStatistics | null): MeasuredWish | null {
  const said = wordsOf(repairAskSpellingV1(text).text), guess = mended(said);
  const words = UNEVEN_RE.test(guess) || FADED_RE.test(guess) ? guess : said;
  if (UNEVEN_RE.test(words)) return 'even';
  const complaint = readPhotoComplaint(words);
  if (complaint && /^(?:flat|dull|washed out|lifeless|grey|gray|drab|hazy|foggy)$/u.test(complaint) || HAZE_RE.test(words)) return 'vitality';
  if (FADED_RE.test(words)) return 'faded';
  // "A bit dark" and "still too dark" ask for one more small step, not for the whole way.
  if (complaint && readPhotoStatement(words)!.degree !== 'small' && !/\bstill\b/u.test(words)) {
    if (PHOTO_FAULTS[complaint] === 'too dark') return 'light';
    if (PHOTO_FAULTS[complaint] === 'too bright') return 'dim';
  }
  // The ordinary step takes the light off everything, and white paper turns gray. Without statistics the answer has to wait for them.
  if (complaint && PHOTO_FAULTS[complaint] === 'too bright' && /\bstill\b/u.test(words) && (!statistics || statistics.standsOnWhite)) return 'dim again';
  if (/^(?:make it (?:look )?)?(?:pop|punchy|punchier)$/u.test(words)) return 'pop';
  if (/^make it (?:look )?professional$/u.test(words)) return 'professional';
  if (/^make it (?:look )?nicer$/u.test(words)) return 'nicer';
  return statistics?.exposureEvidence && readVagueAsk(words) === 'polish' ? 'professional' : null;
}

/** A small highlight pre-pull makes room for the chosen colour step instead of clipping a channel. */
export function colourCastOperations(
  stats: PhotoStatistics,
  cast: ColourCast,
  existing?: ExistingWhiteBalance,
): readonly CreativeAssignmentOperationValueV1[] {
  const correction = measuredColourCastCorrection(stats, cast, existing);
  if (correction.kind !== 'temperature') return [];
  const t = correction.temperaturePermille / 1000, ti = correction.tintPermille / 1000;
  const gains = [1 + 0.3 * t + 0.06 * ti, 1 - 0.12 * ti, 1 - 0.3 * t + 0.06 * ti];
  const peaks = [stats.safeRedHighlightByte ?? stats.safeHighlightByte ?? 0, stats.safeHighlightByte ?? 0, stats.safeBlueHighlightByte ?? stats.safeHighlightByte ?? 0];
  const k = Math.min(1, ...gains.map((gain, index) => gain > 1 && peaks[index]! > 0 ? 254 / (gain * peaks[index]!) : 1));
  const brightness = Math.max(-260, Math.floor((k - 1) * 2000));
  return brightness < 0 ? [{ kind: 'brightness-contrast', brightnessPermille: brightness, contrastPermille: 0 }, correction] : [correction];
}

/** "It's blurry": sharpening helps, but the reply must not promise the focus back. */
export function complainsOfLostFocus(text: string): boolean {
  const problem = readPhotoComplaint(text);
  return problem !== null && problem !== 'soft' && PHOTO_FAULTS[problem] === 'sharper';
}

/**
 * The request that corrects a stated fault, or the text unchanged. `added` names an effect already in Ask's own draft:
 * "too blurry" about a blur Ask added takes that blur down, and only otherwise sharpens the photo.
 */
export function photoComplaintCorrectionWords(text: string, added: Readonly<{ blur?: boolean }> = {}): string {
  const problem = readPhotoComplaint(text);
  if (!problem) return text;
  const correction = added.blur && PHOTO_FAULTS[problem] === 'sharper' ? 'too blurry' : PHOTO_FAULTS[problem]!;
  const degree = readPhotoStatement(text)!.degree;
  return degree === 'small' ? `a bit ${correction}` : degree === 'large' && correction.startsWith('too ') ? `way ${correction}` : correction;
}
