import {
  detectCastNobodyNamed,
  doesLightLeanToColor,
  isBrightestPainted,
  LIGHT_LINE,
  measureColorOfLight,
  strengthOfLight,
  type LightCast,
  type LightWitnessesLog,
  type LogLight,
} from '@/lib/color/photoLightFaults';
import type { PhotoStatistics } from './photoStatistics';

export type { LightCast };

function witnessesOf({ lightColor, brightColor, lightestColor: lightest }: PhotoStatistics): LightWitnessesLog | null {
  if (!lightColor || !brightColor || !lightest) return null;
  const log = (value: number | null) => value === null ? null : Math.log(value);
  const bright: LogLight = [Math.log(brightColor[0]), Math.log(brightColor[1])];
  // `lightColor` is the geometric mean of the edges and the brightest things.
  const edges: LogLight = [2 * Math.log(lightColor[0]) - bright[0], 2 * Math.log(lightColor[1]) - bright[1]];
  return { lightest: [log(lightest[0]), log(lightest[1])], bright, edges };
}

/** How much more than the things the haze is heard; and about how light is encoded. */
const HAZE_HEARD = 0.9, GAMMA = 2.3;

/** The color of the light that made a photo look yellow, blue or green; 1 is neutral. Null for a part of a photo. */
export function colorOfLight(stats: PhotoStatistics, cast: LightCast): readonly [red: number, blue: number] | null {
  const seen = witnessesOf(stats), veil = stats.coloredVeil;
  if (!seen) return null;
  if (!veil) return measureColorOfLight(seen, cast, stats.faultEvidence?.paperShare ?? 0);
  // The haze hangs in the same light, and nothing in it is painted.
  const [r, b] = LIGHT_LINE[cast];
  const haze = Math.max(0, (odds(veil[0]) - odds(veil[1])) * r + (odds(veil[2]) - odds(veil[1])) * b) / (r * r + b * b) / GAMMA, much = strengthOfLight(seen, cast) * (1 - HAZE_HEARD) + haze * HAZE_HEARD;
  return [Math.exp(r * much), Math.exp(b * much)];
}
/** Each channel is stretched once its own veil is off, the more the more it loses. */
const odds = (veil: number) => Math.log(veil / (1 - veil));

/**
 * Whether the light itself has a color, though nobody said so. A colored wall, wood or a sunset leaves something gray, or
 * colors only the lightest things or only the edges; a lamp colors all of them alike.
 */
export function castNobodyNamed(stats: PhotoStatistics): LightCast | null {
  const seen = witnessesOf(stats);
  return seen && stats.faultEvidence ? detectCastNobodyNamed(seen, stats.faultEvidence.grayShare) : null;
}

/** True where the light leans to a color, but too little to be sure: then a cut-off place may be the lamp's doing and not too much light. */
export function leansToAColor(stats: PhotoStatistics): boolean {
  const seen = witnessesOf(stats);
  return !!seen && !!stats.faultEvidence && doesLightLeanToColor(seen, stats.faultEvidence.grayShare);
}

/** True where only the brightest things are strongly colored: nothing white tells how much light is missing. */
export function brightestIsPainted(stats: PhotoStatistics): boolean {
  const seen = witnessesOf(stats);
  return !!seen && isBrightestPainted(seen);
}
