import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { brightestIsPainted, castNobodyNamed, colorOfLight, leansToAColor } from './colorOfLight';
import { withoutCast } from './faultsTogether';
import { measuredEnhancement, stopsToWhite, veilOf } from './measuredEnhancement';
import { castOperation } from './namedProblems';
import { autoCorrection } from './photoCorrection';
import type { AutoCorrectionKind, PhotoStatistics } from './photoStatistics';

/** So many stops short of white, and a well lit photo lacks light. Beyond the second it is black yarn or a night, not a dark photo. */
const LACKS_LIGHT = [0.5, 3.6] as const;
/** More is only given when the person says that it is too dark: a dark gray wall may be meant. */
const MOST_LIGHT = 2.6;
/** In a photo that lacks light, light and dark things are spread as in any other. At night, or with one lit face, most of it is far darker than its lights. */
const SPREAD = 0.42;
/** A veil this light over the darkest things, with nothing white in the photo, is haze. The same without white by more stops is a dark photo of pale things. */
const HAZE = 0.06, HAZE_STOPS = [0.18, 0.83] as const;
/** So much of the photo is cut off when too much light fell on it. */
const TOO_MUCH_LIGHT = 0.09;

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
    return [...color, { kind: 'exposure', exposureMilliEv: Math.round(Math.min(MOST_LIGHT, missing) * 1000) }];
  }
  // White that runs out of the frame may be meant: a backdrop, a page, snow. Only the person can say that it is too bright.
  if (!cast && seen.cutOffShare > TOO_MUCH_LIGHT && !stats.standsOnWhite && !stats.draftBendsTones && !leansToAColor(stats)) return measuredEnhancement(stats, 'dim');
  return color;
}

/** What “enhance”, “fix this photo” or “fix the lighting” does. */
export const enhancePhoto = (stats: PhotoStatistics, kind: AutoCorrectionKind): readonly CreativeAssignmentOperationValueV1[] =>
  cureUnnamedFaults(stats, kind) ?? autoCorrection(stats, kind);
