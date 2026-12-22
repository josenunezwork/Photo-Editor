import { toneAdjustmentToShaderControls, type ImageToneAdjustment } from '@/lib/marketplace/toneMatch';
import type { CreativeAssignmentGraphV1, CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { creativeAssignmentFollowUpV1, interpretCreativeAssignmentLocallyV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';
import { readMeasuredPhotoCorrection } from './measuredPhotoCorrection';
import { photoComplaintCorrectionWords } from './namedProblems';
import {
  safeNegativeExposureMilliEv,
  safePositiveExposureMilliEv,
  safeTemperaturePermille,
  safeTintPermille,
  type PhotoStatistics,
} from './photoStatistics';
import { fitReferenceLookToTarget, type ReferenceLookProfile } from './referenceLookDerivation';

import type { CreativeAssignmentStraightenProposalV1, CreativeAssignmentSubjectBoundsV1 } from './geometryAndNoise';
import { hasSetGeometry, readsAsSetGeometry, recenterSetCrop, setGeometryAsOnePhoto, withoutSetGeometry } from './setPhotoGeometry';
import type { AskSetCompiledIntent } from './setRequestCompiler';

function mergeOperationList(
  lists: readonly (readonly CreativeAssignmentOperationValueV1[])[],
  stats: PhotoStatistics | null,
  preserveOrder = false,
): readonly CreativeAssignmentOperationValueV1[] {
  const byKind = new Map<CreativeAssignmentOperationValueV1['kind'], CreativeAssignmentOperationValueV1>();

  for (const list of lists) {
    for (const op of list) {
      const existing = byKind.get(op.kind);
      if (!existing) {
        byKind.set(op.kind, op);
        continue;
      }
      if (op.kind === 'exposure' && existing.kind === 'exposure') {
        let sum = existing.exposureMilliEv + op.exposureMilliEv;
        if (stats) {
          sum = sum > 0
            ? safePositiveExposureMilliEv(stats.safeHighlightByte, sum)
            : safeNegativeExposureMilliEv(stats.safeShadowByte, sum);
        }
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'exposure',
          exposureMilliEv: Math.max(-8000, Math.min(8000, sum)),
        });
        if (parsed) byKind.set('exposure', parsed);
      } else if (op.kind === 'temperature' && existing.kind === 'temperature') {
        const rawTint = Math.max(-250, Math.min(250, existing.tintPermille + op.tintPermille));
        const rawTemp = Math.max(-1000, Math.min(1000, existing.temperaturePermille + op.temperaturePermille));
        const safeTint = stats ? safeTintPermille(stats, rawTint) : rawTint;
        const safeTemp = stats ? safeTemperaturePermille(stats, rawTemp, safeTint) : rawTemp;
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'temperature',
          temperaturePermille: safeTemp,
          tintPermille: safeTint,
        });
        if (parsed) byKind.set('temperature', parsed);
      } else if (op.kind === 'vibrance' && existing.kind === 'vibrance') {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'vibrance',
          vibrancePermille: Math.max(-1000, Math.min(1000, existing.vibrancePermille + op.vibrancePermille)),
          saturationPermille: Math.max(-1000, Math.min(1000, existing.saturationPermille + op.saturationPermille)),
        });
        if (parsed) byKind.set('vibrance', parsed);
      } else if (op.kind === 'brightness-contrast' && existing.kind === 'brightness-contrast') {
        const parsed = parseCreativeAssignmentOperationValueV1({
          kind: 'brightness-contrast',
          brightnessPermille: Math.max(-1000, Math.min(1000, existing.brightnessPermille + op.brightnessPermille)),
          contrastPermille: Math.max(-1000, Math.min(1000, existing.contrastPermille + op.contrastPermille)),
        });
        if (parsed) byKind.set('brightness-contrast', parsed);
      } else {
        byKind.set(op.kind, op);
      }
    }
  }

  const order = CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1;
  const operations = [...byKind.values()];
  if (!preserveOrder) operations.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
  return Object.freeze(operations);
}

export function compileMeasuredDirectWordsForPhoto(
  words: string,
  size: { readonly width: number; readonly height: number },
  photoStatistics: PhotoStatistics | null,
  evidence: SetPhotoGeometryEvidence | null = null,
): readonly CreativeAssignmentOperationValueV1[] {
  return compileDirectWords(words, size, photoStatistics, undefined, undefined, evidence) ?? [];
}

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
type SetPhotoDraftSteps = Readonly<{ words: readonly string[]; undo: readonly Operations[] }>;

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
      photoStatistics,
      subjectBounds: evidence?.subjectBounds ?? null,
      straightenProposal: evidence?.straighten ?? null,
      ...(lastChange ? { conversation: { lastStep: null, lastChange: {
        before: graph(lastChange.before), after: graph(lastChange.after), wordings: [lastChange.words],
      } } } : {}),
    });
    return interpreted.code === 'interpreted' ? { brief: interpreted.brief, graph: interpreted.graph, query } : null;
  } catch {
    return null;
  }
}

function compileDirectWords(...request: Parameters<typeof interpretDirectWords>): Operations | null {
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

/**
 * Holds a measured correction inside what this photo can take before its highlights clip or its shadows crush. A photo
 * whose tones could not be read has no such limit, so it gets no correction.
 */
function safeMeasuredOperations(operations: Operations, stats: PhotoStatistics | null): Operations {
  if (!stats) return [];
  let highlight = stats.safeHighlightByte;
  return operations.flatMap(op => {
    let value: CreativeAssignmentOperationValueV1 = op;
    if (op.kind === 'exposure') {
      value = { kind: 'exposure', exposureMilliEv: op.exposureMilliEv > 0
        ? safePositiveExposureMilliEv(highlight, op.exposureMilliEv)
        : safeNegativeExposureMilliEv(stats.safeShadowByte, op.exposureMilliEv) };
    } else if (op.kind === 'temperature') {
      const tintPermille = safeTintPermille(stats, op.tintPermille);
      const temperaturePermille = safeTemperaturePermille(stats, op.temperaturePermille, tintPermille);
      value = { kind: 'temperature', tintPermille, temperaturePermille };
      // Taking a tint out lowers the channel that led it, which is the room a following exposure may use.
      if (highlight !== undefined && stats.safeRedHighlightByte !== undefined && stats.safeBlueHighlightByte !== undefined) {
        const t = temperaturePermille / 1000, n = tintPermille / 1000;
        const red = stats.safeRedHighlightByte, blue = stats.safeBlueHighlightByte;
        // Only a highlight above both red and blue can be green's.
        const green = highlight > Math.max(red, blue) ? highlight * (1 - 0.12 * n) : 0;
        highlight = Math.min(255, Math.ceil(Math.max(red * (1 + 0.3 * t + 0.06 * n), green, blue * (1 - 0.3 * t + 0.06 * n))));
      }
    }
    // A limit that leaves nothing of a value must not leave an empty adjustment to keep.
    if (value.kind === 'exposure' ? !value.exposureMilliEv : value.kind === 'temperature' && !value.temperaturePermille && !value.tintPermille) return [];
    const parsed = parseCreativeAssignmentOperationValueV1(value);
    return parsed ? [parsed] : [];
  });
}

/** Whether this photo's highlights or shadows held its measured correction visibly short of what the set needs. */
export function measuredCorrectionHeldBack(input: Pick<CompileSetPhotoOperationsInput, 'intent' | 'projectRefId' | 'statistics'>): boolean {
  const measured = input.projectRefId ? readMeasuredPhotoCorrection(input.intent.photoOperations?.[input.projectRefId]) : null;
  if (!measured) return false;
  const safe = safeMeasuredOperations(measured.operations, input.statistics);
  return measured.operations.some(op => {
    const kept = safe.find(other => other.kind === op.kind);
    if (op.kind === 'exposure') return Math.abs(op.exposureMilliEv - (kept?.kind === 'exposure' ? kept.exposureMilliEv : 0)) > 100;
    return op.kind === 'temperature' && Math.max(Math.abs(op.temperaturePermille - (kept?.kind === 'temperature' ? kept.temperaturePermille : 0)),
      Math.abs(op.tintPermille - (kept?.kind === 'temperature' ? kept.tintPermille : 0))) > 30;
  });
}

export interface CompileSetPhotoOperationsInput {
  readonly intent: AskSetCompiledIntent;
  /** The project photo this is, for a correction measured for it alone (`intent.photoOperations`). */
  readonly projectRefId?: string | null;
  /** The photo is still the version that correction was measured from; without it the correction is left out. */
  readonly measuredCurrent?: boolean;
  readonly size: { readonly width: number; readonly height: number };
  readonly statistics: PhotoStatistics | null;
  readonly sample?: {
    readonly width: number;
    readonly height: number;
    readonly rgba: Uint8Array | Uint8ClampedArray;
  } | null;
  readonly toneAdjustment?: ImageToneAdjustment | null;
  /** True when foreground tone LUTs are already baked into the background-fill pass. */
  readonly toneHandledInBackgroundFill?: boolean;
  readonly referenceProfile?: ReferenceLookProfile | null;
  readonly followUpOperations?: readonly CreativeAssignmentOperationValueV1[];
  readonly geometry?: SetPhotoGeometryEvidence | null;
}

/**
 * Compiles the per-photo non-destructive operation list for one target in a set, using that
 * target's own measured statistics rather than replaying fixed scalar parameters.
 */
export function compileSetPhotoOperations(
  input: CompileSetPhotoOperationsInput,
): readonly CreativeAssignmentOperationValueV1[] {
  const lists: (readonly CreativeAssignmentOperationValueV1[])[] = [];

  if (input.referenceProfile && input.statistics) {
    lists.push(
      fitReferenceLookToTarget(input.referenceProfile, input.statistics, {
        targetSample: input.sample ?? null,
      }),
    );
  }

  if (
    input.toneAdjustment
    && !input.toneAdjustment.identity
    && !input.toneHandledInBackgroundFill
  ) {
    const controls = toneAdjustmentToShaderControls(input.toneAdjustment);
    const toneOps: CreativeAssignmentOperationValueV1[] = [];
    if (Math.abs(controls.exposureMilliEv) >= 20) {
      const safeExp = input.statistics
        ? controls.exposureMilliEv > 0
          ? safePositiveExposureMilliEv(input.statistics.safeHighlightByte, controls.exposureMilliEv)
          : safeNegativeExposureMilliEv(input.statistics.safeShadowByte, controls.exposureMilliEv)
        : controls.exposureMilliEv;
      const parsed = parseCreativeAssignmentOperationValueV1({
        kind: 'exposure',
        exposureMilliEv: safeExp,
      });
      if (parsed) toneOps.push(parsed);
    }
    if (Math.abs(controls.temperaturePermille) >= 15 || Math.abs(controls.tintPermille) >= 15) {
      const safeTint = input.statistics
        ? safeTintPermille(input.statistics, controls.tintPermille)
        : controls.tintPermille;
      const safeTemp = input.statistics
        ? safeTemperaturePermille(input.statistics, controls.temperaturePermille, safeTint)
        : controls.temperaturePermille;
      const parsed = parseCreativeAssignmentOperationValueV1({
        kind: 'temperature',
        temperaturePermille: safeTemp,
        tintPermille: safeTint,
      });
      if (parsed) toneOps.push(parsed);
    }
    if (toneOps.length > 0) lists.push(toneOps);
  }

  const measured = input.projectRefId && input.measuredCurrent ? readMeasuredPhotoCorrection(input.intent.photoOperations?.[input.projectRefId]) : null;
  if (measured) lists.push(safeMeasuredOperations(measured.operations, input.statistics));
  // Another photo's crop is in that photo's own pixels, so it never travels with its look.
  const reused = withoutSetGeometry(input.intent.reusedOperations ?? []);
  if (input.intent.directAdjustmentWords) {
    const direct = compileMeasuredDirectWordsForPhoto(
      input.intent.directAdjustmentWords,
      input.size,
      input.statistics,
      input.geometry,
    );
    if (direct.length > 0) {
      lists.push(direct);
    } else if (reused.length > 0) {
      lists.push(reused);
    }
  } else if (reused.length > 0) {
    lists.push(reused);
  }

  if (input.followUpOperations && input.followUpOperations.length > 0) {
    lists.push(input.followUpOperations);
  }

  return mergeOperationList(lists, input.statistics, Boolean(input.intent.directAdjustmentWords || input.intent.reusedOperations?.length || measured));
}

/** Merges an incremental follow-up adjustment onto an existing per-tile operation list. */
export function appendSetPhotoFollowUpWords(
  currentOperations: readonly CreativeAssignmentOperationValueV1[],
  words: string,
  size: { readonly width: number; readonly height: number },
  statistics: PhotoStatistics | null,
  steps?: SetPhotoDraftSteps,
  evidence: SetPhotoGeometryEvidence | null = null,
): readonly CreativeAssignmentOperationValueV1[] {
  if (creativeAssignmentFollowUpV1(words)) {
    const wordings = steps?.words ?? [];
    let lastNamed = wordings.length - 1;
    while (lastNamed >= 0 && creativeAssignmentFollowUpV1(wordings[lastNamed]!) !== null) lastNamed--;
    const before = steps?.undo[lastNamed] ?? [];
    const after = steps?.undo[lastNamed + 1] ?? currentOperations;
    const next = compileDirectWords(words, size, statistics, currentOperations, {
      before, after, words: steps?.words[lastNamed] ?? '',
    }, evidence);
    return next && JSON.stringify(next) !== JSON.stringify(currentOperations) ? next : currentOperations;
  }
  const delta = compileMeasuredDirectWordsForPhoto(words, size, statistics, evidence);
  // "Tighter" and "wider" step the crop the draft has, and a new shape keeps its turn, so both read the draft itself.
  if (hasSetGeometry(currentOperations) && (hasSetGeometry(delta) || delta.length === 0)) {
    const next = compileDirectWords(words, size, statistics, currentOperations, undefined, evidence);
    return next && JSON.stringify(next) !== JSON.stringify(currentOperations) ? next : currentOperations;
  }
  if (delta.length === 0) return currentOperations;
  return mergeOperationList([currentOperations, delta], statistics, true);
}
