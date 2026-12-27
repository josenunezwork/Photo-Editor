import type { BlurToUndo } from '@/lib/pixelOps/photoBlurTrial';
import { complainsOfLostFocus } from './namedProblems';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 as Operation } from './assignmentTypes';

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

/** A step between two pixels counts as an edge from here on, and a whole edge from there on, in steps of 255. */
const LEAST_STEP = 6, LEAST_EDGE = 25;
const LEAST_EDGES = 60;
/** Up to here all of a photo is soft. Above it, one in which no blur was found is sharp, however few edges it has. */
const SOFT = 0.48;
/** Ask's step for a soft photo, and the one a sharp photo takes without rims, wiry hair and rough skin. */
const SOFT_PERMILLE = 900, SHARP_PERMILLE = 150;

/**
 * How sharp the sharpest things in the photo are: the share of a whole edge that its steepest pixel step makes, read from
 * parts of the photo at full size. A blurred background does not count against a photo, because only the best tenth of
 * the strong edges speaks. Null without edges to read.
 */
export function readPhotoSharpness(parts: readonly Pixels[]): number | null {
  const edges: { share: number; whole: number }[] = [];
  for (const { width, height, data } of parts) {
    const tone = Float32Array.from({ length: width * height }, (_, i) => 0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!);
    for (const [step, line, lines, length] of [[1, width, height, width], [width, 1, width, height]] as const) {
      for (let l = 1; l < lines - 1; l += 2) {
        for (let t = 5; t < length - 5; t += 1) {
          const i = l * line + t * step, at = (offset: number) => tone[i + offset * step]!;
          const own = at(1) - at(0), size = Math.abs(own);
          if (size < LEAST_STEP || size < Math.abs(at(0) - at(-1)) || size <= Math.abs(at(2) - at(1))) continue;
          let from = 0, to = 1;
          while (from > -4 && (at(from) - at(from - 1)) * own > 0) from -= 1;
          while (to < 5 && (at(to + 1) - at(to)) * own > 0) to += 1;
          const whole = Math.abs(at(to) - at(from));
          if (whole > LEAST_EDGE) edges.push({ share: size / whole, whole });
        }
      }
    }
  }
  if (edges.length < LEAST_EDGES) return null;
  edges.sort((a, b) => b.whole - a.whole);
  const strong = edges.slice(0, Math.max(LEAST_EDGES, Math.floor(edges.length * 0.4))).map(({ share }) => share).sort((a, b) => a - b);
  return strong[Math.floor(strong.length * 0.9)]!;
}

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
    const { blur, amount, heldBack } = found, scalePermille = Math.round(SOFT_PERMILLE * amount);
    measured = { scalePermille, blurMilliPixels: Math.round((blur.kind === 'disk' ? blur.radius : blur.length) * 1000),
      ...(blur.kind === 'smear' ? { blurDegrees: Math.round(blur.degrees) % 180 } : {}), ...(heldBack ? { blurHeldBack: 1 as const } : {}) };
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
