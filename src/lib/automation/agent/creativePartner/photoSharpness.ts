import type { BlurToUndo } from '@/lib/pixelOps/photoBlurTrial';
import {
  BLUR_UNDONE_BY,
  decodeBlurToUndo,
  encodeBlurToUndo,
  readPhotoSharpness,
  SOFT_SHARPEN_PERMILLE,
} from '@/lib/photoBlurSharpness';
import { complainsOfLostFocus } from './namedProblems';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 as Operation } from './assignmentTypes';

export { BLUR_UNDONE_BY, readPhotoSharpness };

/** Up to here all of a photo is soft. Above it, one in which no blur was found is sharp, however few edges it has. */
const SOFT = 0.48;
/** Ask's step for a soft photo, and the one a sharp photo takes without rims, wiry hair and rough skin. */
const SOFT_PERMILLE = SOFT_SHARPEN_PERMILLE, SHARP_PERMILLE = 150;

/** Words that ask for a certain amount ("a bit sharper", "sharpen 40%") keep the amount they name. */
const OWN_AMOUNT = /\d|\b(?:bit|little|touch|tad|slightly|subtl[ey]|gently|much|very|way|lot|really|extra|super|more|still|even|strong(?:ly)?)\b/iu;

/** How sharp the photo is, and what softened it when all of it is soft in a way that can be undone. 'rims': undoing it, or undoing it again, would spoil the photo. */
export type PhotoSoftness = Readonly<{ sharpness: number | null; blur: BlurToUndo | 'sharp' | 'rims' }>;

/**
 * Ask's first sharpening of the whole photo, as the photo needs it. "Make it sharp" is one fixed step for every photo,
 * which gives a sharp one rims and rough skin, and draws the edges of a soft one harder without bringing detail back. The
 * brief names the same operation as the draft, or Keep could not prove it. Every other request, and a second sharpening,
 * comes back as it is.
 */
export async function withMeasuredSharpening<T extends Readonly<{ graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 }>>(
  read: T, before: CreativeAssignmentGraphV1, words: string, softnessOf: () => Promise<PhotoSoftness | null>,
): Promise<T> {
  const { graph, brief } = read;
  // In "it's a bit blurry" the little word is about the photo, not about the step.
  const complains = complainsOfLostFocus(words);
  const first = (operation: Operation) => operation.kind === 'sharpen' && (complains || operation.scalePermille === SOFT_PERMILLE);
  const whole = ({ scope }: Pick<CreativeAssignmentGraphV1['operations'][number], 'scope'>) => scope.kind === 'whole-photo';
  if (OWN_AMOUNT.test(words) && !complains || !graph.operations.some((operation) => first(operation) && whole(operation)) || before.operations.some(({ kind }) => kind === 'sharpen')) return read;
  const softness = await softnessOf();
  if (!softness) return read;
  const { sharpness, blur: found } = softness;
  let measured: Readonly<{ scalePermille: number; blurMilliPixels?: number; blurDegrees?: number; blurHeldBack?: 1 }>;
  if (typeof found === 'object') {
    measured = encodeBlurToUndo(found);
  } else {
    if (found !== 'rims' && (complains || sharpness === null || sharpness <= SOFT)) return read;
    measured = { scalePermille: SHARP_PERMILLE };
  }
  return {
    ...read,
    graph: { ...graph, operations: graph.operations.map((operation) => (first(operation) && whole(operation) ? { ...operation, ...measured } : operation)) },
    brief: { ...brief, clauses: brief.clauses.map((clause) => (clause.operation && first(clause.operation) && whole(clause) ? { ...clause, operation: { ...clause.operation, ...measured } } : clause)) },
  };
}

/** The blur a sharpening undoes and how much of it, or null when it only draws edges harder. */
export function blurToUndo(operation: Operation): BlurToUndo | null {
  if (operation.kind !== 'sharpen') return null;
  return decodeBlurToUndo(operation);
}
