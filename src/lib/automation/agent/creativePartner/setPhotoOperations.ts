import { toneAdjustmentToShaderControls, type ImageToneAdjustment } from '@/lib/marketplace/toneMatch';
import type { CreativeAssignmentOperationValueV1 } from './assignmentTypes';
import { parseCreativeAssignmentOperationValueV1 } from './assignmentValidation';
import { autoCorrectionKind } from './autoCorrectionRequest';
import { creativeAssignmentFollowUpV1 } from './intentCompiler';
import { CREATIVE_ASSIGNMENT_OPERATION_ORDER_V1 } from './operationOrder';
import { readMeasuredPhotoCorrection } from './measuredPhotoCorrection';
import {
  safeTemperaturePermille,
  safeTintPermille,
  type PhotoStatistics,
} from './photoStatistics';
import { withDraftExposure } from './photoStatisticsExposure';
import {
  safeNegativeExposureMilliEv,
  safePositiveExposureMilliEv
} from './photoCorrection';
import { fitReferenceLookToTarget, type ReferenceLookProfile } from './referenceLookDerivation';

import { compileDirectWords, type SetPhotoGeometryEvidence } from './setDirectWords';
import { hasSetGeometry, setMatchRedrawOf, withoutSetGeometry } from './setPhotoGeometry';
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

type Operations = readonly CreativeAssignmentOperationValueV1[];
type SetPhotoDraftSteps = Readonly<{ words: readonly string[]; undo: readonly Operations[] }>;

export function compileMeasuredDirectWordsForPhoto(
  words: string,
  size: { readonly width: number; readonly height: number },
  photoStatistics: PhotoStatistics | null,
  evidence: SetPhotoGeometryEvidence | null = null,
): readonly CreativeAssignmentOperationValueV1[] {
  return compileDirectWords(words, size, photoStatistics, undefined, undefined, evidence) ?? [];
}

/** The brightest a channel may get. */
const TOP_BYTE = 254.2;
/** Past this a tint would cost so much light that the photo would stand out as the dark one. */
const MOST_ROOM = 0.93;

/**
 * A measured temperature and tint that are safe together, though each alone would be held back: taking a warm cast out
 * lowers red by more than its tint raises it. Where a channel would still run over, the photo is first made as much
 * darker as that takes: one a touch darker sits in its set, one still tinted does not. Null when that is too much.
 */
function wholeCast(operations: Operations, stats: PhotoStatistics): Operations | null {
  const cast = operations.find(op => op.kind === 'temperature'), light = operations.find(op => op.kind === 'exposure');
  const red = stats.safeRedHighlightByte, blue = stats.safeBlueHighlightByte, top = stats.safeHighlightByte;
  if (!cast || !red || !blue || !top) return null;
  const t = cast.temperaturePermille / 1000, n = cast.tintPermille / 1000;
  // Read as the brightest channel instead, green would leave a warm photo's white paper gray: that one is red.
  const channels = [[red, 1 + 0.3 * t + 0.06 * n], [stats.safeGreenHighlightByte || top, 1 - 0.12 * n], [blue, 1 - 0.3 * t + 0.06 * n]] as const;
  const room = Math.min(1, ...channels.map(([level, gain]) => gain > 1 ? TOP_BYTE / (level * gain) : 1));
  if (room < MOST_ROOM) return null;
  const wanted = light?.exposureMilliEv ?? 0, after = Math.min(255, Math.ceil(Math.max(...channels.map(([level, gain]) => level * gain * room))));
  if (room > 0.999) {
    const exposureMilliEv = wanted > 0 ? safePositiveExposureMilliEv(after, wanted) : safeNegativeExposureMilliEv(stats.safeShadowByte, wanted);
    return exposureMilliEv ? [cast, { kind: 'exposure', exposureMilliEv }] : [cast];
  }
  const exposureMilliEv = safeNegativeExposureMilliEv(stats.safeShadowByte, Math.min(wanted, Math.round(Math.log2(room ** 2.2) * 1000)));
  return exposureMilliEv ? [{ kind: 'exposure', exposureMilliEv }, cast] : null;
}

/**
 * A measured frame moves no pixel value, so no limit on light or color applies to it. Contrast and color strength keep to
 * the limits they were read with, and only on a photo whose tones could be read at all.
 */
function safeMeasuredOperations(operations: Operations, stats: PhotoStatistics | null): Operations {
  const values = withoutSetGeometry(operations), frame = operations.filter(op => !values.includes(op));
  const isLight = (op: CreativeAssignmentOperationValueV1) => op.kind === 'exposure' || op.kind === 'temperature';
  // The limits are read from the photo with its old paper. Where the paper is lit anew, the change was found from the
  // product and that new paper together, and both end inside the range.
  if (stats && frame.some(op => op.kind === 'crop' && setMatchRedrawOf(op)?.paper)) return operations;
  const light = values.filter(isLight);
  return [...frame, ...(stats && wholeCast(light, stats) || safeValues(light, stats)), ...(stats ? values.filter(op => !isLight(op)) : [])];
}

/**
 * Holds a measured correction inside what this photo can take before its highlights clip or its shadows crush. A photo
 * whose tones could not be read has no such limit, so it gets no correction.
 */
function safeValues(operations: Operations, stats: PhotoStatistics | null): Operations {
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
  // As in one photo, the draft's own light counts: the same wish said twice must not be given twice.
  const drafted = withDraftExposure(statistics, { operations: currentOperations.map(value => ({ ...value, instanceId: value.kind, scope: { kind: 'whole-photo' } })) });
  if (autoCorrectionKind(words) !== null) {
    const next = compileDirectWords(words, size, drafted, currentOperations, undefined, evidence);
    return next && JSON.stringify(next) !== JSON.stringify(currentOperations) ? next : currentOperations;
  }
  const delta = compileMeasuredDirectWordsForPhoto(words, size, drafted, evidence);
  // "Tighter" and "wider" step the crop the draft has, and a new shape keeps its turn, so both read the draft itself.
  if (hasSetGeometry(currentOperations) && (hasSetGeometry(delta) || delta.length === 0)) {
    const next = compileDirectWords(words, size, statistics, currentOperations, undefined, evidence);
    return next && JSON.stringify(next) !== JSON.stringify(currentOperations) ? next : currentOperations;
  }
  if (delta.length === 0) return currentOperations;
  return mergeOperationList([currentOperations, delta], statistics, true);
}
