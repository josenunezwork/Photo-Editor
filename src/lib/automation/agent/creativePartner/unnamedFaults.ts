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
import { autoCorrection, linearToSrgbUnit } from './photoCorrection';
import { linear, type AutoCorrectionKind, type FaultEvidence, type PhotoStatistics } from './photoStatistics';

/** In a photo that lacks light the haze shows once the light is there. Pale things without a dark one among them come near it. */
const HAZE_IN_THE_DARK = 0.09;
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
  // An even gray backdrop may be meant, or be white paper photographed dark. Beside it a glint as light as white is no lamp in a dark photo: the person is asked.
  const highlight = stats.exposureEvidence.maybeWhitePaper ? stats.highlightChannel : seen.effectiveHighlight ?? stats.highlightChannel;
  const grayest = stopsToWhite(highlight), missing = stopsToWhite(light ? withoutCast(highlight, light) : highlight);
  if (!stats.draftBendsTones && veilOf(stats) > HAZE_VEIL && grayest > HAZE_STOPS_MIN && grayest < HAZE_STOPS_MAX) return [...measuredEnhancement(stats, 'vitality'), ...color];
  // A side in shade that Ask has lit has its light.
  if (missing > LACKS_LIGHT_MIN && missing < LACKS_LIGHT_MAX && seen.upperLight > DARK_SPREAD && !stats.draftLightsSide && !(cast === null && brightestIsPainted(stats))) {
    // The lamp's color goes first: more light would cut its red off.
    const stops = Math.min(MOST_LIGHT_STOPS, missing), lit = withLight(stats, stops);
    const haze = !cast && !stats.draftBendsTones && veilOf(lit) > HAZE_IN_THE_DARK ? measuredEnhancement(lit, 'vitality') : [];
    return [...color, { kind: 'exposure', exposureMilliEv: Math.round(stops * 1000) }, ...haze];
  }
  // White that runs out of the frame may be meant: a backdrop, a page, snow. Channel-agnostic partial clipping proves an overexposed colored subject.
  const subjectClipsChannel = (seen.partialClipShare ?? 0) > PARTIAL_CLIP_MIN;
  if (!cast && hasTooMuchLight(seen) && (!stats.standsOnWhite || subjectClipsChannel) && !stats.draftBendsTones && !leansToAColor(stats)) return measuredEnhancement(stats, 'dim');
  return color;
}

/** What “enhance”, “fix this photo” or “fix the lighting” does. */
export const enhancePhoto = (stats: PhotoStatistics, kind: AutoCorrectionKind): readonly CreativeAssignmentOperationValueV1[] =>
  cureUnnamedFaults(stats, kind) ?? autoCorrection(stats, kind);
