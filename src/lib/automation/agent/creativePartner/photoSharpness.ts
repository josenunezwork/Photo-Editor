import type { BlurToUndo, PhotoSoftness } from '@/lib/pixelOps/photoBlurTrial';
import { complainsOfLostFocus } from './namedProblems';
import { CREATIVE_ASSIGNMENT_LIMITS_V1 } from './assignmentTypes';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 as Operation } from './assignmentTypes';

/** Up to here all of a photo is soft. Above it, one in which no blur was found is sharp, however few edges it has. */
const SOFT = 0.48;
/** Ask's step for a soft photo, and the one a sharp photo takes without rims, wiry hair and rough skin. */
const SOFT_PERMILLE = 900, SHARP_PERMILLE = 150;
/** The step for a soft, grainy photo whose blur cannot be read: what is left of the grain would take rims from a harder one. */
const SOFT_GRAINY_PERMILLE = 450;
/** As much as "remove the noise" takes out: what was measured in the photo. */
const CLEAN_PERMILLE = 500;
/** What cannot be drafted beside less noise, and less noise itself: the person said how much. */
const KEEPS_ITS_GRAIN: ReadonlySet<Operation['kind']> = new Set(['denoise', 'crop', 'straighten', 'frame-subject', 'floor-shadow', 'mark-removal', 'layer-from-area']);

/** Words that ask for a certain amount ("a bit sharper", "sharpen 40%") keep the amount they name. */
const OWN_AMOUNT = /\d|\b(?:bit|little|touch|tad|slightly|subtl[ey]|gently|much|very|way|lot|really|extra|super|more|still|even|strong(?:ly)?)\b/iu;

/** Whether this is Ask's own step, which gives way to what the photo needs. */
export const sharpensAsMeasured = (operation: Operation): boolean => operation.kind === 'sharpen' && operation.scalePermille === SOFT_PERMILLE && !operation.blurMilliPixels;

/**
 * Ask's first sharpening of the whole photo, as the photo needs it. "Make it sharp" is one fixed step for every photo,
 * which gives a sharp one rims and rough skin, and draws the edges of a soft one harder without bringing detail back. The
 * brief names the same operation as the draft, or Keep could not prove it. Grain would be sharpened with the rest, so it is
 * taken out first, as a step of its own that the person sees and can drop. Asked again, a sharp photo takes the small step
 * once more. Every other request comes back as it is.
 */
export async function withMeasuredSharpening<T extends Readonly<{ graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 }>>(
  read: T, before: CreativeAssignmentGraphV1, words: string, softnessOf: () => Promise<PhotoSoftness | null>,
): Promise<T> {
  const { graph, brief } = read;
  // In "it's a bit blurry" the little word is about the photo, not about the step.
  const complains = complainsOfLostFocus(words);
  const whole = ({ scope }: Pick<CreativeAssignmentGraphV1['operations'][number], 'scope'>) => scope.kind === 'whole-photo';
  const earlier = before.operations.find(({ kind }) => kind === 'sharpen'), had = earlier?.kind === 'sharpen' && whole(earlier) && !earlier.blurMilliPixels ? earlier.scalePermille : 0;
  const first = (operation: Operation) => operation.kind === 'sharpen' && (had ? operation.scalePermille === had + SOFT_PERMILLE : complains || sharpensAsMeasured(operation));
  if (OWN_AMOUNT.test(words) && !complains || !graph.operations.some((operation) => first(operation) && whole(operation)) || earlier && !had) return read;
  const softness = await softnessOf();
  if (!softness) return read;
  const { sharpness, grain, blur: found } = softness;
  if (had && (typeof found === 'object' || sharpness === null || sharpness <= SOFT)) return read;
  let measured: Readonly<{ scalePermille: number; blurMilliPixels?: number; blurDegrees?: number; blurHeldBack?: 1 }>;
  if (typeof found === 'object') {
    const { blur, amount, heldBack } = found, scalePermille = Math.round(SOFT_PERMILLE * amount);
    measured = { scalePermille, blurMilliPixels: Math.round((blur.kind === 'disk' ? blur.radius : blur.length) * 1000),
      ...(blur.kind === 'smear' ? { blurDegrees: Math.round(blur.degrees) % 180 } : {}), ...(heldBack ? { blurHeldBack: 1 as const } : {}) };
  } else {
    const soft = found !== 'rims' && (complains || sharpness === null || sharpness <= SOFT);
    if (soft && !grain) return read;
    measured = { scalePermille: had + (soft ? SOFT_GRAINY_PERMILLE : SHARP_PERMILLE) };
  }
  const cleans = grain && !had && graph.operations.length < CREATIVE_ASSIGNMENT_LIMITS_V1.operations && brief.clauses.length < CREATIVE_ASSIGNMENT_LIMITS_V1.clauses
    && graph.regions.length === 0 && graph.protection === null && graph.operations.every((operation) => whole(operation) && !KEEPS_ITS_GRAIN.has(operation.kind));
  const clean = { kind: 'denoise', denoisePermille: CLEAN_PERMILLE } as const;
  const operations = graph.operations.map((operation) => (first(operation) && whole(operation) ? { ...operation, ...measured } : operation));
  const clauses = brief.clauses.map((clause) => (clause.operation && first(clause.operation) && whole(clause) ? { ...clause, operation: { ...clause.operation, ...measured } } : clause));
  if (cleans) {
    const sharpen = operations.findIndex((operation) => operation.kind === 'sharpen'), clause = clauses.find(({ operation }) => operation?.kind === 'sharpen');
    // Copies: a graph or brief that holds one object twice is refused.
    operations.splice(sharpen, 0, { ...clean, scope: { kind: 'whole-photo' }, instanceId: `${operations[sharpen]!.instanceId}-grain` });
    // Grain goes before every look wherever the step stands; a graph that keeps no order of its own is valid in this one only.
    if (graph.operationOrder !== 'request') operations.sort((one, other) => CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1.indexOf(one.kind) - CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1.indexOf(other.kind));
    if (clause) clauses.unshift({ ...structuredClone(clause), clauseId: `${clause.clauseId}-grain`, operation: { ...clean } });
  }
  return { ...read, graph: { ...graph, operations }, brief: { ...brief, clauses } };
}

/** History steps that undid a blur. While one of them stands, what is left of the blur is not undone again: that draws rims. */
export const BLUR_UNDONE_BY = new WeakSet<object>();

/** The blur a sharpening undoes and how much of it, or null when it only draws edges harder. */
export function blurToUndo(operation: Operation): BlurToUndo | null {
  if (operation.kind !== 'sharpen' || !operation.blurMilliPixels || operation.scalePermille <= 0) return null;
  const size = operation.blurMilliPixels / 1000;
  return {
    blur: operation.blurDegrees === undefined ? { kind: 'disk', radius: size } : { kind: 'smear', length: size, degrees: operation.blurDegrees },
    amount: Math.min(1.3, operation.scalePermille / SOFT_PERMILLE),
    heldBack: operation.blurHeldBack === 1,
  };
}
