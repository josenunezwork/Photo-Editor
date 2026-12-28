import { isJpegRepairRequest } from '@/lib/command/commandAliases';
import type { CreativeAssignmentBriefV1, CreativeAssignmentGraphV1, CreativeAssignmentOperationV1 } from './assignmentTypes';
import { readDenoiseIntentV1 } from './geometryAndNoise';
import { repairAskSpellingV1 } from './spellingRepair';

/** Plain-words answer when a person asks to clean up JPEG squares on a photo that has none. */
export const NO_JPEG_SQUARES_COPY = 'I looked for the little squares that JPEG saving leaves, and this photo is clean.';

export interface MeasuredJpegRepairOutcome<T> {
  readonly interpreted: T;
  /** True for JPEG-artifact mode, false for plain noise reduction, null when unchanged (follow-up or unrelated). */
  readonly jpegMode: boolean | null;
  /** Clause wordings skipped because no JPEG squares were found (for compound replies). */
  readonly skippedWordings: readonly string[];
}

function isJpegWording(wording: string): boolean {
  return isJpegRepairRequest(wording) || isJpegRepairRequest(repairAskSpellingV1(wording).text);
}

/**
 * Checks the photo's native 8×8 grid before Ask drafts a JPEG-artifact repair.
 *
 * When a person asks to remove JPEG squares/artifacts and none are measured, the newly added
 * `denoise` operation is taken back and its clause is marked `already-satisfied`, so Ask leaves
 * the photo, Layers, and Undo untouched and answers in plain words. Compound requests keep their
 * other edits, and plain noise-reduction requests (`"remove the noise"`) are untouched.
 */
export async function withMeasuredJpegRepair<
  T extends Readonly<{ brief: CreativeAssignmentBriefV1; graph: CreativeAssignmentGraphV1; submittedClauseIds?: readonly string[] }>,
>(
  read: T,
  before: CreativeAssignmentGraphV1,
  words: string,
  measureDetected: () => Promise<boolean | null>,
): Promise<MeasuredJpegRepairOutcome<T>> {
  const submitted = read.submittedClauseIds ? new Set(read.submittedClauseIds) : null;
  const ownClauses = submitted
    ? read.brief.clauses.filter(clause => submitted.has(clause.clauseId))
    : read.brief.clauses;
  const executableDenoiseClauses = ownClauses.filter(
    clause => clause.support === 'executable' && clause.operation?.kind === 'denoise',
  );
  const beforeDenoise = before.operations.find(op => op.kind === 'denoise');
  const jpegClauses = executableDenoiseClauses.filter(clause => isJpegWording(clause.wording));
  const plainNoiseClauses = executableDenoiseClauses.filter(
    clause => !isJpegWording(clause.wording)
      && (!beforeDenoise || readDenoiseIntentV1(clause.wording) !== null || /\b(?:noise|noisy|grain|grainy|de-?noise|de-?grain)\b/iu.test(clause.wording)),
  );

  // Explicit plain noise request (alone or alongside JPEG cleanup): run normal noise reduction and clear JPEG-only mode.
  if (plainNoiseClauses.length > 0) {
    return { interpreted: read, jpegMode: false, skippedWordings: [] };
  }

  // Only intercept when a JPEG-artifact clause asked to add or raise denoise (not plain noise or follow-ups).
  const askedJpeg = jpegClauses.length > 0 || (executableDenoiseClauses.length > 0 && isJpegWording(words));
  if (!askedJpeg) {
    return { interpreted: read, jpegMode: null, skippedWordings: [] };
  }

  const afterDenoise = read.graph.operations.find(op => op.kind === 'denoise');
  if (!afterDenoise || (beforeDenoise && afterDenoise.denoisePermille <= beforeDenoise.denoisePermille)) {
    return { interpreted: read, jpegMode: null, skippedWordings: [] };
  }

  const detected = await measureDetected();
  if (detected === null || detected) {
    return { interpreted: read, jpegMode: true, skippedWordings: [] };
  }

  // No JPEG squares found: revert the denoise operation back to `before` and mark JPEG clauses already-satisfied.
  const jpegClauseIds = new Set(
    (jpegClauses.length > 0 ? jpegClauses : executableDenoiseClauses).map(clause => clause.clauseId),
  );
  const hasOtherExecutable = ownClauses.some(
    clause => clause.support === 'executable' && !jpegClauseIds.has(clause.clauseId),
  );
  const operations: CreativeAssignmentOperationV1[] = [];
  for (const op of read.graph.operations) {
    if (op.kind === 'denoise') {
      if (beforeDenoise) operations.push(beforeDenoise);
    } else {
      operations.push(op);
    }
  }
  const { operationOrder, ...restGraph } = read.graph;
  const nextGraph: CreativeAssignmentGraphV1 = hasOtherExecutable
    ? { ...restGraph, operations, ...(operationOrder && operations.length > 1 ? { operationOrder } : {}) }
    : before;
  const skippedWordings: string[] = [];
  const nextClauses = read.brief.clauses.map(clause => {
    if (!jpegClauseIds.has(clause.clauseId)) return clause;
    skippedWordings.push(clause.wording);
    return {
      ...clause,
      support: 'already-satisfied' as const,
      assessment: 'unattempted' as const,
      ...(hasOtherExecutable ? { required: false } : {}),
    };
  });

  return {
    interpreted: {
      ...read,
      graph: nextGraph,
      brief: { ...read.brief, clauses: nextClauses },
    },
    jpegMode: beforeDenoise ? null : false,
    skippedWordings: hasOtherExecutable ? skippedWordings : [],
  };
}

/** Applies the measured JPEG-repair mode and skipped-clause reasons to the host's active adapter and reply state. */
export function applyMeasuredJpegOutcome<T>(
  outcome: MeasuredJpegRepairOutcome<T>,
  setJpegRepairMode: ((active: boolean) => void) | undefined,
  skippedReasons: Map<string, string>,
): T {
  if (outcome.jpegMode !== null) setJpegRepairMode?.(outcome.jpegMode);
  for (const w of outcome.skippedWordings) skippedReasons.set(w, NO_JPEG_SQUARES_COPY);
  return outcome.interpreted;
}
