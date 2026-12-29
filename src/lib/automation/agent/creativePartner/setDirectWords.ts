import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { statisticsForAskV1 } from './autoCorrectionRequest';
import type { CreativeAssignmentStraightenProposalV1, CreativeAssignmentSubjectBoundsV1 } from './geometryAndNoise';
import { interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { photoComplaintCorrectionWords } from './namedProblems';
import type { PhotoStatistics } from './photoStatistics';
import { hasSetGeometry, readsAsSetGeometry, recenterSetCrop, setGeometryAsOnePhoto } from './setPhotoGeometry';
import { straightenProposalForCompilerV1, withMeasuredStraightenTipV1 } from './straightenTip';

// Ask reads these before a set exists, so they stay out of setPhotoOperations, which downloads with the set.

/** Whether words cut or turn the photo itself, wherever this device can or cannot read how. */
export function setWordsReshapePhotos(words: string): boolean {
  if (readsAsSetGeometry(words)) return true;
  // Not a named shape, or "crop to square" would read as done already.
  return hasSetGeometry(compileDirectWords(words, { width: 1500, height: 1130 }, null, undefined, undefined, PROBE_EVIDENCE) ?? []);
}

/**
 * Whether words do nothing but cut or turn the photo. "Crop square and warmer" also changes color, so what a crop alone
 * may do (a project's protected colors) must not cover it; a part this device cannot read counts as more than a crop.
 */
export function setWordsOnlyReshapePhotos(words: string): boolean {
  const clauses = interpretDirectWords(words, { width: 1500, height: 1130 }, null, undefined, undefined, PROBE_EVIDENCE)?.brief.clauses ?? [];
  if (!clauses.some(clause => clause.support === 'executable' || clause.support === 'already-satisfied')) return clauses.length <= 1 && readsAsSetGeometry(words);
  return clauses.every(clause => clause.support === 'already-satisfied'
    || clause.support === 'executable' && (clause.operation?.kind === 'crop' || clause.operation?.kind === 'straighten'));
}

/** A photo with a clear line, so asking whether words straighten never depends on one photo. */
const PROBE_EVIDENCE: SetPhotoGeometryEvidence = { subjectBounds: null, straighten: { confident: true, angleMillidegrees: 1000 } };

/** What the photo itself shows a crop or straighten: where its product is, and how far it leans. */
export interface SetPhotoGeometryEvidence {
  /** In the pixels of the size given with it; null where no product was found with confidence. */
  readonly subjectBounds: CreativeAssignmentSubjectBoundsV1 | null;
  readonly straighten: CreativeAssignmentStraightenProposalV1 | null;
}

type Operations = readonly CreativeAssignmentOperationValueV1[];

function interpretDirectWords(
  words: string,
  size: { readonly width: number; readonly height: number },
  photoStatistics: PhotoStatistics | null,
  current?: Operations,
  lastChange?: Readonly<{ before: Operations; after: Operations; words: string }>,
  evidence: SetPhotoGeometryEvidence | null = null,
) {
  words = setGeometryAsOnePhoto(words);
  const complaint = photoComplaintCorrectionWords(words);
  const query = (complaint ?? words).trim();
  if (!query) return null;
  const digest = '0'.repeat(64);
  const source = {
    documentId: 'ask-set-photo',
    revision: 0,
    replacementEpoch: 0,
    historyEpoch: 0,
    resourceGeneration: 1,
    rendererGeneration: 1,
    width: Math.max(1, Math.round(size.width)),
    height: Math.max(1, Math.round(size.height)),
    sourceDigest: digest,
    sourceDigestAlgorithm: 'sha256-native-source-v1' as const,
    sourceTier: 'S0' as const,
  };
  const graph = (operations: Operations = []): CreativeAssignmentGraphV1 => ({
    version: 'creative-assignment-graph-v1', sourceDigest: digest, regions: [], protection: null,
    operations: operations.map(value => ({ ...value, instanceId: value.kind, scope: { kind: 'whole-photo' } })),
    ...(operations.length > 1 ? { operationOrder: 'request' } : {}),
  });
  try {
    const interpreted = interpretCreativeAssignmentLocallyV1({
      attempt: {
        sessionId: 'ask-set-photo',
        assignmentId: 'ask-set-photo',
        intentRevision: 1,
        workEpoch: 1,
        attemptId: 'ask-set-photo:1',
        source,
        parentBranchId: null,
        origin: 'local',
      },
      brief: {
        version: 'creative-assignment-v1',
        assignmentId: 'ask-set-photo',
        originalText: query,
        intentRevision: 1,
        involvement: 'collaborate',
        context: null,
        clauses: [],
      },
      graph: graph(current),
      currentDraft: null,
      scope: { kind: 'whole-photo' },
      text: query,
      keepsPhotoSizes: true,
      measuredOnce: true,
      photoStatistics: statisticsForAskV1(words, photoStatistics),
      subjectBounds: evidence?.subjectBounds ?? null,
      straightenProposal: straightenProposalForCompilerV1(evidence?.straighten ?? null),
      ...(lastChange ? { conversation: { lastStep: null, lastChange: {
        before: graph(lastChange.before), after: graph(lastChange.after), wordings: [lastChange.words],
      } } } : {}),
    });
    if (interpreted.code !== 'interpreted') return null;
    const withTip = withMeasuredStraightenTipV1(interpreted, evidence?.straighten ?? null);
    return { brief: withTip.brief, graph: withTip.graph, query };
  } catch {
    return null;
  }
}

export function compileDirectWords(...request: Parameters<typeof interpretDirectWords>): Operations | null {
  const [, size, , current, , evidence] = request;
  const interpreted = interpretDirectWords(...request);
  if (!interpreted?.brief.clauses.some(clause => clause.support === 'executable')) return null;
  const operations = interpreted.graph.operations
    .filter(op => op.scope.kind === 'whole-photo')
    .map(({ instanceId: _id, scope: _scope, ...value }) => value);
  // A crop this request starts sits on the product; one already in the draft keeps the place it was given.
  return Object.freeze(current && hasSetGeometry(current) ? operations
    : recenterSetCrop(operations, size, evidence?.subjectBounds ?? null, interpreted.query));
}
