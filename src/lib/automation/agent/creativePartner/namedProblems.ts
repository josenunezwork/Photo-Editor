import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { PhotoStatistics } from './photoStatistics';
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
  hazy: 'more clarity', muddy: 'more clarity',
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
  const words = wordsOf(text);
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

/**
 * Neutral samples size the correction up to the exact balance that brings measured neutrals to neutral,
 * bounded by a moderate white-balance step (`CAST_MAX_TEMPERATURE` / `CAST_MAX_TINT`) and subtracting any
 * same-direction shift already present in the active draft so cool backgrounds never push skin yellow.
 */
export function measuredColourCastCorrection(
  stats: PhotoStatistics,
  cast: ColourCast,
  existing?: ExistingWhiteBalance,
): CreativeAssignmentOperationValueV1 {
  const [r, g, b] = stats.neutralMean;
  const rb = (r + b) / 2;
  const hasReference = stats.neutralCount >= 8;
  const referenceWeight = stats.hasCleanNeutralReference === true ? 0.85 : 0.45;
  const temperature = hasReference && r + b > 0 ? ((b - r) / (0.3 * (r + b))) * 1000 * referenceWeight : 0;
  const tint = hasReference && g + rb > 0 ? ((g - rb) / (0.12 * g + 0.06 * rb)) * 1000 * referenceWeight : 0;
  const curTemp = existing?.temperaturePermille ?? 0;
  const curTint = existing?.tintPermille ?? 0;
  const directed = (measured: number, current: number, sign: number, floor: number, cap: number) => {
    const biasInDirection = Math.max(0, measured * sign);
    const targetTotal = Math.min(cap, biasInDirection);
    const alreadyApplied = Math.max(0, current * sign);
    const remaining = Math.max(0, targetTotal - alreadyApplied);
    return Math.round(sign * clamp(remaining, floor, cap));
  };
  let t = 0, ti = 0;
  if (cast === 'neutral') {
    t = Math.round(clamp(temperature - curTemp, -CAST_MAX_TEMPERATURE, CAST_MAX_TEMPERATURE));
    ti = Math.round(clamp(tint - curTint, -CAST_MAX_TINT, CAST_MAX_TINT));
    // A direct white-balance request still offers a reversible small step when the neutral estimate is balanced.
    if (Math.hypot(t, ti) < CAST_SMALL_TEMPERATURE) { t = temperature < 0 ? -CAST_SMALL_TEMPERATURE : CAST_SMALL_TEMPERATURE; ti = 0; }
  } else {
    if (cast === 'blue' || cast === 'yellow' || cast === 'orange' || cast === 'red') {
      t = directed(temperature, curTemp, cast === 'blue' ? 1 : -1, CAST_SMALL_TEMPERATURE, CAST_MAX_TEMPERATURE);
    }
    if (cast === 'green' || cast === 'magenta' || cast === 'red') {
      ti = directed(tint, curTint, cast === 'green' ? 1 : -1, CAST_SMALL_TINT, CAST_MAX_TINT);
    }
  }
  return { kind: 'temperature', temperaturePermille: t, tintPermille: ti };
}

export type MeasuredWish = 'pop' | 'professional' | 'nicer' | 'vitality';
/** `statistics` admits the wishes only a photo open in Ask serves ("make it look expensive"); see `measuredCorrectionKind`. */
export function readMeasuredWish(text: string, statistics?: PhotoStatistics | null): MeasuredWish | null {
  const words = wordsOf(text);
  const complaint = readPhotoComplaint(words);
  if (complaint && /^(?:flat|dull|washed out|lifeless|grey|gray|drab)$/u.test(complaint)) return 'vitality';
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
