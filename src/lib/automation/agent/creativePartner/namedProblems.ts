import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import type { PhotoStatistics } from './photoStatistics';

export type ColourCast = 'blue' | 'yellow' | 'green' | 'magenta' | 'orange' | 'red' | 'neutral';
const wordsOf = (text: string) => text.toLowerCase().replace(/[’‘]/gu, "'").trim().replace(/[.!?]+$/u, '')
  .replace(/\s+/gu, ' ').replace(/^(?:(?:please|can you|could you|just) )+/u, '').replace(/ please$/u, '');

/** A complaint names the unwanted state; an explicit styling wish keeps its own direction. */
export function readPhotoComplaint(text: string): string | null {
  const words = wordsOf(text);
  const match = /^(?:(?:(?:it|this|that|(?:(?:the|this|that|my) )?(?:photo|image|picture)) )?(?:looks?|is|seems?|feels?)|it's) (?:too |overly )?(flat|dull|washed out|lifeless|dark|bright|yellow|blue|red|green|orange|magenta|contrasty|saturated|soft|harsh)$/u.exec(words)
    ?? /^(?:too|overly) (flat|dull|washed out|lifeless|dark|bright|yellow|blue|red|green|orange|magenta|contrasty|saturated|soft|harsh)$/u.exec(words);
  return match?.[1] ?? null;
}

/** Whole requests only: named casts are white balance, while plural colour ranges keep their meaning. */
export function readColourCastRequest(text: string): ColourCast | null {
  const words = wordsOf(text);
  if (/^(?:(?:fix|correct|balance) (?:the )?white balance|neutrali[sz]e (?:the )?colou?rs)$/u.test(words)) return 'neutral';
  const removed = /^(?:remove|fix|correct|reduce) (?:the |a |an )?(blue|yellow|green|magenta|orange|red) (?:colou?r )?cast$/u.exec(words);
  if (removed) return removed[1] as ColourCast;
  const complaint = readPhotoComplaint(words);
  if (complaint && /^(?:blue|yellow|green|magenta|orange|red)$/u.test(complaint)) return complaint as ColourCast;
  const less = /^(?:make it )?less (blue|yellow|green|magenta|orange|red) overall$/u.exec(words);
  return less ? less[1] as ColourCast : null;
}

const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
export const CAST_SMALL_TEMPERATURE = 100;
export const CAST_SMALL_TINT = 100;

/** Neutral samples size the correction; the named problem supplies its direction even without evidence. */
export function measuredColourCastCorrection(stats: PhotoStatistics, cast: ColourCast): CreativeAssignmentOperationValueV1 {
  const [r, g, b] = stats.neutralMean;
  const rb = (r + b) / 2;
  const hasReference = stats.neutralCount >= 8;
  const temperature = hasReference && r + b > 0 ? (b - r) / (0.3 * (r + b)) * 500 : 0;
  const tint = hasReference && g + rb > 0 ? (g - rb) / (0.12 * g + 0.06 * rb) * 500 : 0;
  const directed = (measured: number, sign: number, floor: number, cap: number) => Math.round(sign * clamp(measured * sign, floor, cap));
  let t = 0, ti = 0;
  if (cast === 'neutral') {
    t = Math.round(clamp(temperature, -360, 360));
    ti = Math.round(clamp(tint, -240, 240));
    // A direct white-balance request still offers a reversible small step when the neutral estimate is balanced.
    if (Math.hypot(t, ti) < CAST_SMALL_TEMPERATURE) { t = temperature < 0 ? -CAST_SMALL_TEMPERATURE : CAST_SMALL_TEMPERATURE; ti = 0; }
  } else {
    if (cast === 'blue' || cast === 'yellow' || cast === 'orange' || cast === 'red') t = directed(temperature, cast === 'blue' ? 1 : -1, CAST_SMALL_TEMPERATURE, 360);
    if (cast === 'green' || cast === 'magenta' || cast === 'red') ti = directed(tint, cast === 'green' ? 1 : -1, CAST_SMALL_TINT, 240);
  }
  return { kind: 'temperature', temperaturePermille: t, tintPermille: ti };
}

export type MeasuredWish = 'pop' | 'professional' | 'nicer' | 'vitality';
export function readMeasuredWish(text: string): MeasuredWish | null {
  const words = wordsOf(text);
  const complaint = readPhotoComplaint(words);
  if (complaint && /^(?:flat|dull|washed out|lifeless)$/u.test(complaint)) return 'vitality';
  if (/^(?:make it (?:look )?)?(?:pop|punchy|punchier)$/u.test(words)) return 'pop';
  if (/^make it (?:look )?professional$/u.test(words)) return 'professional';
  if (/^make it (?:look )?nicer$/u.test(words)) return 'nicer';
  return null;
}

/** A small highlight pre-pull makes room for the chosen colour step instead of clipping a channel. */
export function colourCastOperations(stats: PhotoStatistics, cast: ColourCast): readonly CreativeAssignmentOperationValueV1[] {
  const correction = measuredColourCastCorrection(stats, cast);
  if (correction.kind !== 'temperature') return [];
  const t = correction.temperaturePermille / 1000, ti = correction.tintPermille / 1000;
  const gains = [1 + 0.3 * t + 0.06 * ti, 1 - 0.12 * ti, 1 - 0.3 * t + 0.06 * ti];
  const peaks = [stats.safeRedHighlightByte ?? stats.safeHighlightByte ?? 0, stats.safeHighlightByte ?? 0, stats.safeBlueHighlightByte ?? stats.safeHighlightByte ?? 0];
  const k = Math.min(1, ...gains.map((gain, index) => gain > 1 && peaks[index]! > 0 ? 254 / (gain * peaks[index]!) : 1));
  const brightness = Math.max(-260, Math.floor((k - 1) * 2000));
  return brightness < 0 ? [{ kind: 'brightness-contrast', brightnessPermille: brightness, contrastPermille: 0 }, correction] : [correction];
}

export function photoComplaintCorrectionWords(text: string): string {
  const problem = readPhotoComplaint(text);
  if (!problem) return text;
  if (/^(?:flat|dull|washed out|lifeless)$/u.test(problem)) return 'more contrast';
  return problem === 'soft' ? 'sharper' : problem === 'harsh' ? 'softer' : `too ${problem}`;
}
