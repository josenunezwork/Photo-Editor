import {
  DARK_SPREAD,
  HAZE_STOPS_MAX,
  HAZE_STOPS_MIN,
  HAZE_VEIL,
  LACKS_LIGHT_MAX,
  LACKS_LIGHT_MIN,
  MOST_LIGHT_STOPS,
  PARTIAL_CLIP_MIN,
  TOO_MUCH_LIGHT,
} from '@/lib/color/photoLightFaults';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { brightestIsPainted, castNobodyNamed, colorOfLight, leansToAColor } from './colorOfLight';
import { withoutCast } from './faultsTogether';
import { measuredEnhancement, stopsToWhite, veilOf } from './measuredEnhancement';
import { castOperation } from './namedProblems';
import { autoCorrection } from './photoCorrection';
import type { AutoCorrectionKind, PhotoStatistics } from './photoStatistics';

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
  // An even gray backdrop may be meant, or be white paper photographed dark. Beside it a glint as light as white is no lamp in a dark photo: the person is asked.
  const highlight = stats.exposureEvidence.maybeWhitePaper ? stats.highlightChannel : seen.effectiveHighlight ?? stats.highlightChannel;
  const grayest = stopsToWhite(highlight), missing = stopsToWhite(light ? withoutCast(highlight, light) : highlight);
  if (!stats.draftBendsTones && veilOf(stats) > HAZE_VEIL && grayest > HAZE_STOPS_MIN && grayest < HAZE_STOPS_MAX) return [...measuredEnhancement(stats, 'vitality'), ...color];
  // A side in shade that Ask has lit has its light.
  if (missing > LACKS_LIGHT_MIN && missing < LACKS_LIGHT_MAX && seen.upperLight > DARK_SPREAD && !stats.draftLightsSide && !(cast === null && brightestIsPainted(stats))) {
    // The lamp's color goes first: more light would cut its red off.
    return [...color, { kind: 'exposure', exposureMilliEv: Math.round(Math.min(MOST_LIGHT_STOPS, missing) * 1000) }];
  }
  // White that runs out of the frame may be meant: a backdrop, a page, snow. Channel-agnostic partial clipping proves an overexposed colored subject.
  const subjectClipsChannel = (seen.partialClipShare ?? 0) > PARTIAL_CLIP_MIN;
  if (!cast && seen.cutOffShare > TOO_MUCH_LIGHT && (!stats.standsOnWhite || subjectClipsChannel) && !stats.draftBendsTones && !leansToAColor(stats)) return measuredEnhancement(stats, 'dim');
  return color;
}

/** What “enhance”, “fix this photo” or “fix the lighting” does. */
export const enhancePhoto = (stats: PhotoStatistics, kind: AutoCorrectionKind): readonly CreativeAssignmentOperationValueV1[] =>
  cureUnnamedFaults(stats, kind) ?? autoCorrection(stats, kind);
