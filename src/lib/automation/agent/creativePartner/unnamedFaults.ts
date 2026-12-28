import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { brightestIsPainted, castNobodyNamed, colorOfLight, leansToAColor } from './colorOfLight';
import { withoutCast } from './faultsTogether';
import { measuredEnhancement, stopsToWhite, veilOf } from './measuredEnhancement';
import { castOperation } from './namedProblems';
import { autoCorrection, linearToSrgbUnit } from './photoCorrection';
import { linear, type AutoCorrectionKind, type FaultEvidence, type PhotoStatistics } from './photoStatistics';

/** So many stops short of white, and a well lit photo lacks light. Beyond the second it is black yarn or a night, not a dark photo. */
const LACKS_LIGHT = [0.5, 3.6] as const;
/** More is only given when the person says that it is too dark: a dark gray wall may be meant. */
const MOST_LIGHT = 2.6;
/** In a photo that lacks light, light and dark things are spread as in any other. At night, or with one lit face, most of it is far darker than its lights. */
const SPREAD = 0.42;
/** A veil this light over the darkest things, with nothing white in the photo, is haze. The same without white by more stops is a dark photo of pale things. */
const HAZE = 0.06, HAZE_STOPS = [0.18, 0.83] as const;
/** In a photo that lacks light the haze shows once the light is there. Pale things without a dark one among them come near it. */
const HAZE_IN_THE_DARK = 0.09;
/** So much of the photo is cut off when too much light fell on it. */
const TOO_MUCH_LIGHT = 0.09;
/** With at least this much of it cut off in all three channels; in one alone it is the color of paper or of a lamp behind a thing. */
const LEAST_LOST = 0.005;

/** Too much light piles the lightest things up at the top. Where more of them lie just below it than at it, the photo is light and has its drawing. */
const hasTooMuchLight = ({ cutOffShare, lostShare = 1, nearlyCutOffShare = 0 }: FaultEvidence): boolean =>
  cutOffShare > TOO_MUCH_LIGHT && lostShare >= LEAST_LOST && cutOffShare >= nearlyCutOffShare;

/** The darkest and the lightest things as they are with so much more light: Ask gives light before it bends the tones. */
function withLight(stats: PhotoStatistics, stops: number): PhotoStatistics {
  const lighter = (value: number) => linearToSrgbUnit(Math.min(1, linear(value) * 2 ** stops));
  return { ...stats, highlightChannel: lighter(stats.highlightChannel), safeShadowByte: Math.round(lighter((stats.safeShadowByte ?? 0) / 255) * 255) };
}

/**
 * “Fix this photo” without a word about what is wrong: looks for haze, missing light, too much light and a lamp's color, and
 * cures what it finds as if the person had named it. A photo with none of these is left alone, whatever its colors: that it
 * could be livelier is a wish, not a fault. Null for a part of a photo, for batches and beside a specific request, which keep
 * `autoCorrection`.
 */
function cureUnnamedFaults(stats: PhotoStatistics, kind: AutoCorrectionKind): readonly CreativeAssignmentOperationValueV1[] | null {
  const seen = stats.faultEvidence;
  if (!seen || !stats.exposureEvidence) return null;
  const cast = kind === 'light' ? null : castNobodyNamed(stats), light = cast && colorOfLight(stats, cast);
  const color = light ? [castOperation(light)] : [];
  if (kind === 'colour') return color;
  const grayest = stopsToWhite(stats.highlightChannel), missing = stopsToWhite(light ? withoutCast(stats.highlightChannel, light) : stats.highlightChannel);
  if (!stats.draftBendsTones && veilOf(stats) > HAZE && grayest > HAZE_STOPS[0] && grayest < HAZE_STOPS[1]) return [...measuredEnhancement(stats, 'vitality'), ...color];
  // A side in shade that Ask has lit has its light.
  if (missing > LACKS_LIGHT[0] && missing < LACKS_LIGHT[1] && seen.upperLight > SPREAD && !stats.draftLightsSide && !(cast === null && brightestIsPainted(stats))) {
    // The lamp's color goes first: more light would cut its red off.
    const stops = Math.min(MOST_LIGHT, missing), lit = withLight(stats, stops);
    const haze = !cast && !stats.draftBendsTones && veilOf(lit) > HAZE_IN_THE_DARK ? measuredEnhancement(lit, 'vitality') : [];
    return [...color, { kind: 'exposure', exposureMilliEv: Math.round(stops * 1000) }, ...haze];
  }
  // White that runs out of the frame may be meant: a backdrop, a page, snow. Only the person can say that it is too bright.
  if (!cast && hasTooMuchLight(seen) && !stats.standsOnWhite && !stats.draftBendsTones && !leansToAColor(stats)) return measuredEnhancement(stats, 'dim');
  return color;
}

/** What “enhance”, “fix this photo” or “fix the lighting” does. */
export const enhancePhoto = (stats: PhotoStatistics, kind: AutoCorrectionKind): readonly CreativeAssignmentOperationValueV1[] =>
  cureUnnamedFaults(stats, kind) ?? autoCorrection(stats, kind);
