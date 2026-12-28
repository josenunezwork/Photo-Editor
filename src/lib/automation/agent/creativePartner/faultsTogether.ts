import { colorOfLight, type LightCast } from './colorOfLight';
import { coloredVeilOf, measuredEnhancement } from './measuredEnhancement';
import { castOperation, readColourCastRequest, readMeasuredWish } from './namedProblems';
import { linear, type PhotoStatistics } from './photoStatistics';
import { linearToSrgbUnit } from './photoCorrection';

type Light = readonly [red: number, blue: number];
/** Haze lies over the colors, and both have to go before the photo tells how much light it lacks. */
const ORDER = ['haze', 'bright', 'cast', 'light'] as const;
type Fault = typeof ORDER[number];
function faultIn(words: string): Fault | null {
  if (readColourCastRequest(words)) return 'cast';
  const wish = readMeasuredWish(words);
  return wish === 'vitality' ? 'haze' : wish === 'light' ? 'light' : wish === 'dim' ? 'bright' : null;
}

/** "It's too dark and yellow": the faults in the order in which they are mended. Everything else keeps its place. */
export function inMendingOrder(words: readonly string[]): readonly string[] {
  const faults = words.filter(word => faultIn(word)).sort((a, b) => ORDER.indexOf(faultIn(a)!) - ORDER.indexOf(faultIn(b)!));
  return words.map(word => faultIn(word) ? faults.shift()! : word);
}

/** Both readings of the brightest things change together: missing light is measured on the second, and would else be that of the photo as it came. */
function withHighlight(stats: PhotoStatistics, change: (highlight: number) => number): PhotoStatistics {
  const evidence = stats.faultEvidence;
  return { ...stats, highlightChannel: change(stats.highlightChannel),
    ...(evidence?.effectiveHighlight === undefined ? {} : { faultEvidence: { ...evidence, effectiveHighlight: change(evidence.effectiveHighlight) } }) };
}

/** The numbers of the photo once its haze is off, as the curve does it: the lamp's color was half hidden in it. */
function withoutHaze(stats: PhotoStatistics): PhotoStatistics {
  const curve = measuredEnhancement(stats, 'vitality').find(step => step.kind === 'curves');
  if (curve?.kind !== 'curves' || curve.blackPermille >= 0) return stats;
  const black = -curve.blackPermille / 1000, white = 1 - curve.whitePermille / 1000, own = [(curve.redBlackPermille ?? 0) / 1000, (curve.blueBlackPermille ?? 0) / 1000] as const;
  const clear = (value: number, more = 0) => linearToSrgbUnit(Math.max(0.0005, Math.min(1, ((linear(Math.min(1, value)) - more) / (1 - more) - black) / (white - black))));
  const clearLight = <T extends readonly [number | null, number | null]>(light: T): T => {
    const green = stats.highlightChannel / Math.max(1, light[0] ?? 1, light[1] ?? 1);
    return light.map((ratio, side) => ratio === null ? null : clear(green * ratio, own[side]) / clear(green)) as unknown as T;
  };
  return { ...withHighlight(stats, clear), ...(stats.lightestColor ? { lightestColor: clearLight(stats.lightestColor) } : {}),
    ...(stats.lightColor ? { lightColor: clearLight(stats.lightColor) } : {}), ...(stats.brightColor ? { brightColor: clearLight(stats.brightColor) } : {}) };
}

/** What the lightest things have left once the light's color is taken away: that takes the lamp's share, and a little green. */
export function withoutCast(brightest: number, light: Light): number {
  const step = castOperation(light);
  return brightest / Math.max(1, ...light) * (step.kind === 'temperature' ? Math.min(1, 1 - 0.12 * step.tintPermille / 1000) : 1);
}

/** The numbers with which the fault in `own` is measured when others are named with it: those the photo has once the earlier ones are mended. */
export function besideOtherFaults(stats: PhotoStatistics, own: string, words: readonly string[]): PhotoStatistics {
  const fault = faultIn(own), others = words.filter(word => word !== own);
  if (!stats.lightColor || !fault) return stats;
  const named = [...words, own].map(readColourCastRequest).find(cast => cast !== null) ?? null;
  const cast: LightCast | null = named === 'orange' ? 'yellow' : named === 'yellow' || named === 'blue' || named === 'green' ? named : null;
  if (fault === 'bright') return named ? { ...stats, faultEvidence: undefined } : stats;
  const isHazy = fault === 'haze' || others.some(word => faultIn(word) === 'haze');
  // Haze in the light of a lamp has its color, and adds more of it to one channel than to another.
  const veil = isHazy && named ? coloredVeilOf(stats) : null, veiled = veil ? { ...stats, coloredVeil: veil } : stats;
  const hazy = veil ? { ...veiled, keepsLight: withoutCast(1, cast && colorOfLight(veiled, cast) || stats.lightColor) } : stats;
  if (fault === 'haze') return hazy;
  const clear = isHazy ? withoutHaze(hazy) : stats;
  if (fault === 'cast') return others.some(word => faultIn(word) === 'bright') ? { ...clear, safeHighlightByte: 0, safeRedHighlightByte: 0, safeBlueHighlightByte: 0 } : clear;
  if (!named) return clear;
  return withHighlight(clear, highlight => withoutCast(highlight, cast && colorOfLight(clear, cast) || clear.lightColor!));
}
