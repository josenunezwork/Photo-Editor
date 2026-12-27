import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 as Operation } from './assignmentTypes';

type Pixels = Readonly<{ width: number; height: number; data: Uint8Array | Uint8ClampedArray }>;

/** A step between two pixels counts as an edge from here on, and a whole edge from there on, in steps of 255. */
const LEAST_STEP = 6, LEAST_EDGE = 25;
const LEAST_EDGES = 60;
/** From here up a photo is sharp where it is meant to be; from there down all of it is soft. */
const SHARP = 0.56, SOFT = 0.48;
/** Ask's step for a soft photo, and the one a sharp photo takes without rims, wiry hair and rough skin. */
const SOFT_PERMILLE = 900, SHARP_PERMILLE = 300;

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

/**
 * Ask's first sharpening of the whole photo, as strong as the photo needs. "Make it sharp" is one fixed step for every
 * photo, which gives a sharp one rims and rough skin. The brief names the same amount as the draft, or Keep could not
 * prove it. Every other request, and a second sharpening, comes back as it is.
 */
export function withMeasuredSharpening<T extends Readonly<{ graph: CreativeAssignmentGraphV1; brief: CreativeAssignmentBriefV1 }>>(
  read: T, before: CreativeAssignmentGraphV1, words: string, sharpnessOf: () => number | null,
): T {
  const { graph, brief } = read;
  const first = (operation: Operation) => operation.kind === 'sharpen' && operation.scalePermille === SOFT_PERMILLE;
  const whole = ({ scope }: Pick<CreativeAssignmentGraphV1['operations'][number], 'scope'>) => scope.kind === 'whole-photo';
  if (OWN_AMOUNT.test(words) || !graph.operations.some((operation) => first(operation) && whole(operation)) || before.operations.some(({ kind }) => kind === 'sharpen')) return read;
  const sharpness = sharpnessOf();
  if (sharpness === null || sharpness <= SOFT) return read;
  const share = Math.min(1, (sharpness - SOFT) / (SHARP - SOFT));
  const scalePermille = Math.round((SOFT_PERMILLE + (SHARP_PERMILLE - SOFT_PERMILLE) * share) / 50) * 50;
  return {
    ...read,
    graph: { ...graph, operations: graph.operations.map((operation) => (first(operation) && whole(operation) ? { ...operation, scalePermille } : operation)) },
    brief: { ...brief, clauses: brief.clauses.map((clause) => (clause.operation && first(clause.operation) && whole(clause) ? { ...clause, operation: { ...clause.operation, scalePermille } } : clause)) },
  };
}
