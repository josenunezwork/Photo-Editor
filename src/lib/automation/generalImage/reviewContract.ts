import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import {
  GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS,
  GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE,
  generalImageVerificationMaxCropPairs,
} from './criticCoverageKernel';
import type {
  Check,
  CropPair,
  Doubt,
  DoubtAbout,
  Layer,
  LayerIntent,
  LayerProgram,
  NormRect,
  Primitive,
  Raster,
  ReframeSpec,
  ReviewDraftFn,
  ReviewOverview,
  Verdict,
  VerdictState,
} from './layerProgramTypes';
import {
  NORM_RECT_GRID,
  REFRAME_LAYER_ID,
  isDeterministicOnlyProgram,
  normRectToPixelRect,
} from './measuredVerification';

/** Six-primitive review and calibration vocabulary (§3 / D4). */
export const REVIEW_PRIMITIVES: readonly Primitive[] = Object.freeze([
  'edit-effect',
  'seam',
  'protected-detail',
  'surface',
  'composition',
  'intent',
]);

/** Layer kinds tracked for D4 per-(primitive × layer kind) calibration bars. */
export type ReviewLayerKind =
  | 'adjust'
  | 'patch-fill'
  | 'patch-op'
  | 'patch-inpaint'
  | 'patch-asset'
  | 'patch-generative'
  | 'reframe-frame'
  | 'reframe-straighten'
  | 'reframe-upscale'
  | 'unknown';

export const REVIEW_LAYER_KINDS: readonly ReviewLayerKind[] = Object.freeze([
  'adjust',
  'patch-fill',
  'patch-op',
  'patch-inpaint',
  'patch-asset',
  'patch-generative',
  'reframe-frame',
  'reframe-straighten',
  'reframe-upscale',
  'unknown',
]);

/** Three review prompt arms evaluated by KT4 (D5); `'matched-pairs-control'` is the default. */
export type ReviewPromptArm = 'matched-pairs-control' | 'matched-pairs-only' | 'four-up-strip';
export const DEFAULT_REVIEW_PROMPT_ARM: ReviewPromptArm = 'matched-pairs-control';

/** D4 calibration gating thresholds. */
export const D4_OVERALL_BAR = 0.85;
export const D4_LAYER_KIND_BAR = 0.75;
export const D4_FORGED_REAL_MAX_GAP = 0.10;
export const D4_MIN_OVERALL_SUPPORT = 20;
export const D4_MIN_KIND_SUPPORT = 5;

/** D3 minimum consensus-pass coverage for three-state `clean` before falling back to binary. */
export const D3_MIN_CLEAN_COVERAGE = 0.50;

const CONTROL_UNCHANGED_MAX_DELTA = 3;
const MAX_REVIEW_FINDINGS = 24;
const MAX_NOTE_LENGTH = 400;

export function isPrimitive(value: unknown): value is Primitive {
  return typeof value === 'string' && (REVIEW_PRIMITIVES as readonly string[]).includes(value);
}

/** Classifies a `Layer` into its D4 calibration layer kind. */
export function layerKindOf(layer: Layer): ReviewLayerKind {
  if (layer.kind === 'adjust') return 'adjust';
  if ('fill' in layer.source) return 'patch-fill';
  if ('op' in layer.source) return 'patch-op';
  if ('inpaint' in layer.source) return 'patch-inpaint';
  if ('asset' in layer.source) return 'patch-asset';
  return 'patch-generative';
}

/** Classifies a `ReframeSpec` into its D4 calibration layer kind. */
export function reframeKindOf(reframe: ReframeSpec): ReviewLayerKind {
  if (reframe.kind === 'frame') return 'reframe-frame';
  if (reframe.kind === 'straighten') return 'reframe-straighten';
  return 'reframe-upscale';
}

/** Builds a `layerId -> ReviewLayerKind` map covering `pre`, `reframe`, and `post`. */
export function programLayerKindMap(program: LayerProgram): Readonly<Record<string, ReviewLayerKind>> {
  const map: Record<string, ReviewLayerKind> = {};
  for (const layer of program.pre) map[layer.id] = layerKindOf(layer);
  if (program.reframe) map[REFRAME_LAYER_ID] = reframeKindOf(program.reframe);
  for (const layer of program.post) map[layer.id] = layerKindOf(layer);
  return Object.freeze(map);
}

/**
 * True when visual model review can be skipped because the program is deterministic-only
 * and every derived check has already been decided deterministically.
 */
export function shouldSkipReview(program: LayerProgram, openChecks: readonly Check[]): boolean {
  if (openChecks.length === 0) return true;
  return isDeterministicOnlyProgram(program) && openChecks.every(check => check.deterministic);
}

export interface ReviewCropDescriptor {
  readonly id: string;
  readonly layerId: string;
  readonly reason: CropPair['reason'];
  readonly normRect: NormRect;
  readonly roi: CropPair['roi'];
}

export interface ReviewPromptPayload {
  readonly arm: ReviewPromptArm;
  readonly instructions: string;
  readonly overview: Readonly<{
    beforeWidth: number;
    beforeHeight: number;
    afterWidth: number;
    afterHeight: number;
    maxEdge: number;
  }>;
  readonly crops: readonly ReviewCropDescriptor[];
  readonly intent: readonly LayerIntent[];
  readonly checks: readonly Check[];
  readonly previewCount: number;
  readonly schema: Readonly<Record<string, unknown>>;
}

export interface BuildReviewPromptOptions {
  readonly arm?: ReviewPromptArm;
  readonly checks?: readonly Check[];
  readonly hasReference?: boolean;
}

function buildReviewResponseSchema(): Readonly<Record<string, unknown>> {
  const normCoord = { type: 'integer', minimum: 0, maximum: NORM_RECT_GRID };
  return Object.freeze({
    type: 'object',
    additionalProperties: false,
    required: ['findings'],
    properties: {
      findings: {
        type: 'array',
        maxItems: MAX_REVIEW_FINDINGS,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['layerId', 'primitive', 'about', 'result', 'box', 'preExisting', 'matchesControl', 'note'],
          properties: {
            layerId: { type: 'string', minLength: 1, maxLength: 64 },
            primitive: { type: 'string', enum: [...REVIEW_PRIMITIVES] },
            about: { type: 'string', enum: ['where', 'what', 'intent'] },
            result: { type: 'string', enum: ['pass', 'fail', 'unclear'] },
            box: {
              anyOf: [
                { type: 'null' },
                {
                  type: 'object',
                  additionalProperties: false,
                  required: ['left', 'top', 'right', 'bottom'],
                  properties: { left: normCoord, top: normCoord, right: normCoord, bottom: normCoord },
                },
              ],
            },
            preExisting: { type: 'boolean' },
            matchesControl: { type: 'boolean' },
            note: { type: 'string', minLength: 1, maxLength: MAX_NOTE_LENGTH },
          },
        },
      },
    },
  });
}

/**
 * Builds the single-turn review payload for one of the three D5/KT4 arms while enforcing the 10-preview cap.
 */
export function buildReviewPromptPayload(
  overview: ReviewOverview,
  crops: readonly CropPair[],
  intent: readonly LayerIntent[],
  options: BuildReviewPromptOptions = {},
): ReviewPromptPayload {
  const arm = options.arm ?? DEFAULT_REVIEW_PROMPT_ARM;
  const maxPairs = generalImageVerificationMaxCropPairs(Boolean(options.hasReference));
  const filtered = arm === 'matched-pairs-only'
    ? crops.filter(crop => crop.reason !== 'control')
    : crops;
  const attached = filtered.slice(0, maxPairs);
  const overviewCount = options.hasReference ? 3 : 2;
  const previewCount = arm === 'four-up-strip'
    ? Math.min(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS, overviewCount + Math.min(4, attached.length))
    : Math.min(GENERAL_IMAGE_VERIFICATION_MAX_PREVIEWS, overviewCount + attached.length * 2);

  const hasControl = attached.some(crop => crop.reason === 'control');
  const armGuidance = arm === 'matched-pairs-control'
    ? hasControl
      ? 'Compare each matched before/after native crop pair against the layer intent. A control pair showing an unchanged area outside the edit is attached: ignore flaws already visible in before or matching the control crop (mark preExisting/matchesControl true rather than reporting them as edit defects).'
      : 'Compare each matched before/after native crop pair against the layer intent. Ignore flaws already present in the before image (mark preExisting true rather than reporting them as edit defects).'
    : arm === 'matched-pairs-only'
      ? 'Compare each matched before/after native crop pair against the layer intent. Report pass, fail, or unclear per primitive with a tight 0..10000 box for any defect.'
      : 'Inspect the 4-panel native strip alongside the before/after overview against the layer intent. Report pass, fail, or unclear per primitive with a tight 0..10000 box for any defect.';

  const intentLines = intent.map(item => `- [${item.layerId}] ${item.say}`);
  const cropLines = attached.map(crop =>
    `- ${crop.id} (layer=${crop.layerId}, reason=${crop.reason}, box=${crop.normRect.left},${crop.normRect.top},${crop.normRect.right},${crop.normRect.bottom})`,
  );
  const instructions = [
    'Single-turn visual review (no inspection calls).',
    armGuidance,
    `Primitives: ${REVIEW_PRIMITIVES.join(', ')}.`,
    'Set about="where" for mask/placement faults, "what" for surface/colour/seam execution faults, or "intent" for missed requests.',
    ...(intentLines.length > 0 ? ['Layer intent:', ...intentLines] : []),
    ...(cropLines.length > 0 ? ['Attached native crops:', ...cropLines] : []),
  ].join('\n');

  return Object.freeze({
    arm,
    instructions,
    overview: Object.freeze({
      beforeWidth: overview.before.width,
      beforeHeight: overview.before.height,
      afterWidth: overview.after.width,
      afterHeight: overview.after.height,
      maxEdge: Math.min(overview.maxEdge, GENERAL_IMAGE_VERIFICATION_OVERVIEW_EDGE),
    }),
    crops: Object.freeze(attached.map(crop => Object.freeze({
      id: crop.id,
      layerId: crop.layerId,
      reason: crop.reason,
      normRect: crop.normRect,
      roi: crop.roi,
    }))),
    intent: Object.freeze([...intent]),
    checks: Object.freeze([...(options.checks ?? [])]),
    previewCount,
    schema: buildReviewResponseSchema(),
  });
}

export interface ReviewModelFinding {
  readonly layerId: string;
  readonly primitive: Primitive;
  readonly about: DoubtAbout;
  readonly result: 'pass' | 'fail' | 'unclear';
  readonly box: NormRect | null;
  readonly preExisting: boolean;
  readonly matchesControl: boolean;
  readonly note: string;
}

function parseNormRect(value: unknown): NormRect | null {
  const raw = readExactDataRecord(value, { required: ['left', 'top', 'right', 'bottom'] });
  if (!raw) return null;
  const { left, top, right, bottom } = raw;
  if (
    typeof left !== 'number' || typeof top !== 'number' || typeof right !== 'number' || typeof bottom !== 'number'
    || ![left, top, right, bottom].every(Number.isSafeInteger)
    || left < 0 || top < 0 || right > NORM_RECT_GRID || bottom > NORM_RECT_GRID
    || left >= right || top >= bottom
  ) {
    return null;
  }
  return Object.freeze({ left, top, right, bottom });
}

/** Strictly parses a single-turn model review response; returns `null` on any schema violation (fail-closed). */
export function parseReviewModelResponse(
  value: unknown,
  allowedLayerIds?: readonly string[],
): readonly ReviewModelFinding[] | null {
  const envelope = readExactDataRecord(value, { required: ['findings'] });
  if (!envelope) return null;
  const rows = readDenseDataArray(envelope.findings, MAX_REVIEW_FINDINGS);
  if (!rows) return null;
  const allowedSet = allowedLayerIds ? new Set(allowedLayerIds) : null;
  const parsed: ReviewModelFinding[] = [];
  for (const entry of rows) {
    const row = readExactDataRecord(entry, {
      required: ['layerId', 'primitive', 'about', 'result', 'box', 'preExisting', 'matchesControl', 'note'],
    });
    if (!row) return null;
    if (
      typeof row.layerId !== 'string' || !row.layerId.trim() || row.layerId.length > 64
      || (allowedSet && !allowedSet.has(row.layerId))
      || !isPrimitive(row.primitive)
      || (row.about !== 'where' && row.about !== 'what' && row.about !== 'intent')
      || (row.result !== 'pass' && row.result !== 'fail' && row.result !== 'unclear')
      || typeof row.preExisting !== 'boolean'
      || typeof row.matchesControl !== 'boolean'
      || typeof row.note !== 'string' || !row.note.trim() || row.note.length > MAX_NOTE_LENGTH
    ) {
      return null;
    }
    const box = row.box === null ? null : parseNormRect(row.box);
    if (row.box !== null && !box) return null;
    parsed.push(Object.freeze({
      layerId: row.layerId.trim(),
      primitive: row.primitive,
      about: row.about,
      result: row.result,
      box,
      preExisting: row.preExisting,
      matchesControl: row.matchesControl,
      note: row.note.trim(),
    }));
  }
  return Object.freeze(parsed);
}

export type ControlSubtractionReason =
  | 'model-preexisting'
  | 'matches-control'
  | 'unchanged-box'
  | 'inside-control-crop';

export interface ControlSubtractionResult {
  readonly kept: readonly ReviewModelFinding[];
  readonly dropped: readonly Readonly<{ finding: ReviewModelFinding; reason: ControlSubtractionReason }>[];
}

function normRectInside(inner: NormRect, outer: NormRect): boolean {
  return inner.left >= outer.left && inner.top >= outer.top && inner.right <= outer.right && inner.bottom <= outer.bottom;
}

function maxPixelDeltaInBox(before: Raster, after: Raster, box: NormRect): number | null {
  if (before.width !== after.width || before.height !== after.height) return null;
  const pixelBox = normRectToPixelRect(box, before.width, before.height);
  if (pixelBox.width < 1 || pixelBox.height < 1) return null;
  let maxDelta = 0;
  for (let y = pixelBox.y; y < pixelBox.y + pixelBox.height; y += 1) {
    const row = y * before.width;
    for (let x = pixelBox.x; x < pixelBox.x + pixelBox.width; x += 1) {
      const o = (row + x) * 4;
      const d = Math.max(
        Math.abs(before.data[o]! - after.data[o]!),
        Math.abs(before.data[o + 1]! - after.data[o + 1]!),
        Math.abs(before.data[o + 2]! - after.data[o + 2]!),
        Math.abs(before.data[o + 3]! - after.data[o + 3]!),
      );
      if (d > maxDelta) maxDelta = d;
    }
  }
  return maxDelta;
}

/**
 * Drops pre-existing photo flaws from reviewer findings (D5 control subtraction).
 * Never drops `'edit-effect'` or `'intent'` failures because an unchanged region is a valid missed-edit defect.
 */
export function subtractControlFlaws(
  findings: readonly ReviewModelFinding[],
  input: Readonly<{ before?: Raster; after?: Raster; crops: readonly CropPair[] }>,
): ControlSubtractionResult {
  const controlCrops = input.crops.filter(crop => crop.reason === 'control');
  const kept: ReviewModelFinding[] = [];
  const dropped: { finding: ReviewModelFinding; reason: ControlSubtractionReason }[] = [];

  for (const finding of findings) {
    if (finding.result === 'pass') {
      kept.push(finding);
      continue;
    }
    const canBePreExisting = finding.primitive !== 'edit-effect' && finding.primitive !== 'intent';
    if (canBePreExisting && finding.preExisting) {
      dropped.push(Object.freeze({ finding, reason: 'model-preexisting' as const }));
      continue;
    }
    if (canBePreExisting && finding.matchesControl) {
      dropped.push(Object.freeze({ finding, reason: 'matches-control' as const }));
      continue;
    }
    if (canBePreExisting && finding.box) {
      if (controlCrops.some(crop => normRectInside(finding.box!, crop.normRect))) {
        dropped.push(Object.freeze({ finding, reason: 'inside-control-crop' as const }));
        continue;
      }
      if (input.before && input.after) {
        const maxDelta = maxPixelDeltaInBox(input.before, input.after, finding.box);
        if (maxDelta !== null && maxDelta <= CONTROL_UNCHANGED_MAX_DELTA) {
          dropped.push(Object.freeze({ finding, reason: 'unchanged-box' as const }));
          continue;
        }
      }
    }
    kept.push(finding);
  }

  return Object.freeze({ kept: Object.freeze(kept), dropped: Object.freeze(dropped) });
}

/** Precision/recall calibration record for one primitive or `(primitive × layerKind)` cell (D4). */
export interface PrimitiveCalibrationMetrics {
  readonly precision: number;
  readonly recall: number;
  readonly support: number;
  /** Optional real-only vs forged-only metrics to enforce D4's >10 pp disagreement reverse rule. */
  readonly realPrecision?: number;
  readonly realRecall?: number;
  readonly realSupport?: number;
  readonly forgedPrecision?: number;
  readonly forgedRecall?: number;
}

export interface PrimitiveCalibrationTable {
  readonly overall: Readonly<Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>;
  readonly byLayerKind: Readonly<Partial<Record<ReviewLayerKind, Readonly<Partial<Record<Primitive, PrimitiveCalibrationMetrics>>>>>>;
  /** Share of consensus-pass drafts marked `clean`; if below `D3_MIN_CLEAN_COVERAGE` (0.50), D3 reverses to binary. */
  readonly cleanCoverageRate?: number;
}

/** Fail-closed default calibration table (all review primitives advisory until KT4 populates proven cells). */
export const EMPTY_PRIMITIVE_CALIBRATION: PrimitiveCalibrationTable = Object.freeze({
  overall: Object.freeze({}),
  byLayerKind: Object.freeze({}),
});

/**
 * Archived two-family consensus calibration over 217 unique DEV drafts (1,578 Sol + Gemini rejudges,
 * real consensus labels only per KT0). Only `surface × patch-generative` clears both D4 bars
 * (overall >= 85% P/R and kind >= 75% P/R); all other cells remain advisory until KT4 live replay.
 */
export const ARCHIVED_TWO_FAMILY_PRIMITIVE_CALIBRATION: PrimitiveCalibrationTable = Object.freeze({
  overall: Object.freeze({
    'edit-effect': Object.freeze({ precision: 8 / 16, recall: 8 / 8, support: 48, realPrecision: 8 / 16, realRecall: 8 / 8, realSupport: 48 }),
    seam: Object.freeze({ precision: 15 / 18, recall: 15 / 15, support: 32, realPrecision: 15 / 18, realRecall: 15 / 15, realSupport: 32 }),
    'protected-detail': Object.freeze({ precision: 56 / 68, recall: 56 / 56, support: 229, realPrecision: 56 / 68, realRecall: 56 / 56, realSupport: 229 }),
    surface: Object.freeze({ precision: 52 / 55, recall: 52 / 53, support: 61, realPrecision: 52 / 55, realRecall: 52 / 53, realSupport: 61 }),
  }),
  byLayerKind: Object.freeze({
    'patch-inpaint': Object.freeze({
      'edit-effect': Object.freeze({ precision: 8 / 16, recall: 8 / 8, support: 48, realPrecision: 8 / 16, realRecall: 8 / 8, realSupport: 48 }),
      'protected-detail': Object.freeze({ precision: 39 / 47, recall: 39 / 39, support: 92, realPrecision: 39 / 47, realRecall: 39 / 39, realSupport: 92 }),
      seam: Object.freeze({ precision: 7 / 10, recall: 7 / 7, support: 24, realPrecision: 7 / 10, realRecall: 7 / 7, realSupport: 24 }),
    }),
    'patch-generative': Object.freeze({
      'protected-detail': Object.freeze({ precision: 1 / 2, recall: 1 / 1, support: 50, realPrecision: 1 / 2, realRecall: 1 / 1, realSupport: 50 }),
      seam: Object.freeze({ precision: 8 / 8, recall: 8 / 8, support: 8, realPrecision: 8 / 8, realRecall: 8 / 8, realSupport: 8 }),
      surface: Object.freeze({ precision: 45 / 45, recall: 45 / 46, support: 46, realPrecision: 45 / 45, realRecall: 45 / 46, realSupport: 46 }),
    }),
    'patch-op': Object.freeze({
      'protected-detail': Object.freeze({ precision: 10 / 12, recall: 10 / 10, support: 38, realPrecision: 10 / 12, realRecall: 10 / 10, realSupport: 38 }),
      surface: Object.freeze({ precision: 5 / 8, recall: 5 / 5, support: 13, realPrecision: 5 / 8, realRecall: 5 / 5, realSupport: 13 }),
    }),
    'reframe-frame': Object.freeze({
      'protected-detail': Object.freeze({ precision: 6 / 7, recall: 6 / 6, support: 48, realPrecision: 6 / 7, realRecall: 6 / 6, realSupport: 48 }),
    }),
    'reframe-upscale': Object.freeze({
      surface: Object.freeze({ precision: 2 / 2, recall: 2 / 2, support: 2, realPrecision: 2 / 2, realRecall: 2 / 2, realSupport: 2 }),
    }),
  }),
  cleanCoverageRate: 27 / 33,
});

/**
 * KT0 found forged executor ranking diverged from real consensus replay, so D4 gating defaults to real consensus labels
 * whenever real metrics are supplied alongside forged metrics.
 */
export const KT0_REAL_ONLY_GATING = true;

export interface PrimitiveGatingDecision {
  readonly gating: boolean;
  readonly usedRealOnly: boolean;
  readonly reason: string;
}

function effectiveMetrics(
  metrics: PrimitiveCalibrationMetrics,
  preferRealOnly = KT0_REAL_ONLY_GATING,
): Readonly<{
  precision: number;
  recall: number;
  support: number;
  usedRealOnly: boolean;
}> {
  if (preferRealOnly && metrics.realPrecision !== undefined && metrics.realRecall !== undefined) {
    return {
      precision: metrics.realPrecision,
      recall: metrics.realRecall,
      support: metrics.realSupport ?? metrics.support,
      usedRealOnly: true,
    };
  }
  const hasGapCheck = metrics.realPrecision !== undefined
    && metrics.realRecall !== undefined
    && metrics.forgedPrecision !== undefined
    && metrics.forgedRecall !== undefined;
  if (hasGapCheck) {
    const precisionGap = Math.abs(metrics.forgedPrecision! - metrics.realPrecision!);
    const recallGap = Math.abs(metrics.forgedRecall! - metrics.realRecall!);
    if (precisionGap > D4_FORGED_REAL_MAX_GAP || recallGap > D4_FORGED_REAL_MAX_GAP) {
      return {
        precision: metrics.realPrecision!,
        recall: metrics.realRecall!,
        support: metrics.realSupport ?? metrics.support,
        usedRealOnly: true,
      };
    }
  }
  return {
    precision: metrics.precision,
    recall: metrics.recall,
    support: metrics.support,
    usedRealOnly: false,
  };
}

/**
 * Evaluates D4 gating eligibility for one `(primitive, layerKind)` pair:
 * requires >= 85% precision and recall overall AND >= 75% precision and recall for that layer kind.
 * If forged and real negatives disagree by > 10 points, gates on real labels only.
 */
export function isPrimitiveGatingForKind(
  primitive: Primitive,
  layerKind: ReviewLayerKind,
  table: PrimitiveCalibrationTable,
): PrimitiveGatingDecision {
  const overallRaw = table.overall[primitive];
  if (!overallRaw) {
    return Object.freeze({ gating: false, usedRealOnly: false, reason: `Primitive ${primitive} has no overall calibration.` });
  }
  const overall = effectiveMetrics(overallRaw);
  if (overall.support < D4_MIN_OVERALL_SUPPORT) {
    return Object.freeze({
      gating: false,
      usedRealOnly: overall.usedRealOnly,
      reason: `Primitive ${primitive} support (${overall.support}) is below ${D4_MIN_OVERALL_SUPPORT}.`,
    });
  }
  if (overall.precision < D4_OVERALL_BAR || overall.recall < D4_OVERALL_BAR) {
    return Object.freeze({
      gating: false,
      usedRealOnly: overall.usedRealOnly,
      reason: `Primitive ${primitive} overall P=${(overall.precision * 100).toFixed(1)}% R=${(overall.recall * 100).toFixed(1)}% is below 85%.`,
    });
  }

  const kindRaw = table.byLayerKind[layerKind]?.[primitive];
  if (!kindRaw) {
    return Object.freeze({
      gating: false,
      usedRealOnly: overall.usedRealOnly,
      reason: `Primitive ${primitive} has no calibration for layer kind ${layerKind}.`,
    });
  }
  const kind = effectiveMetrics(kindRaw);
  const usedRealOnly = overall.usedRealOnly || kind.usedRealOnly;
  if (kind.support < D4_MIN_KIND_SUPPORT) {
    return Object.freeze({
      gating: false,
      usedRealOnly,
      reason: `Layer kind ${layerKind}/${primitive} support (${kind.support}) is below ${D4_MIN_KIND_SUPPORT}.`,
    });
  }
  if (kind.precision < D4_LAYER_KIND_BAR || kind.recall < D4_LAYER_KIND_BAR) {
    return Object.freeze({
      gating: false,
      usedRealOnly,
      reason: `Layer kind ${layerKind}/${primitive} P=${(kind.precision * 100).toFixed(1)}% R=${(kind.recall * 100).toFixed(1)}% is below 75%.`,
    });
  }

  return Object.freeze({
    gating: true,
    usedRealOnly,
    reason: `Cleared D4 bars (${layerKind}/${primitive}).`,
  });
}

/** Converts non-passing reviewer findings into calibration-gated `Doubt` entries. */
export function reviewFindingsToDoubts(
  findings: readonly ReviewModelFinding[],
  layerKinds: Readonly<Record<string, ReviewLayerKind>>,
  calibration: PrimitiveCalibrationTable,
): readonly Doubt[] {
  const doubts: Doubt[] = [];
  for (const finding of findings) {
    if (finding.result === 'pass') continue;
    const layerKind = layerKinds[finding.layerId] ?? 'unknown';
    const decision = finding.result === 'fail'
      ? isPrimitiveGatingForKind(finding.primitive, layerKind, calibration)
      : { gating: false, usedRealOnly: false, reason: 'Unclear findings advise rather than gate.' };
    doubts.push(Object.freeze({
      layerId: finding.layerId,
      primitive: finding.primitive,
      about: finding.about,
      box: finding.box,
      from: 'review' as const,
      gating: decision.gating,
      note: finding.note,
    }));
  }
  return Object.freeze(doubts);
}

/**
 * Synthesizes the internal three-state D3 `Verdict` (`clean` | `look` | `partial`) from measured and reviewer doubts.
 * When `binaryFallback` is enabled (D3 reverse condition: `clean` coverage < 50% of consensus passes),
 * advisory-only doubts do not block `clean`.
 */
export function synthesizeVerdict(input: Readonly<{
  measuredDoubts: readonly Doubt[];
  reviewDoubts: readonly Doubt[];
  cannotMeet?: boolean;
  calibration?: PrimitiveCalibrationTable;
  binaryFallback?: boolean;
}>): Verdict {
  const allDoubts = Object.freeze([...input.measuredDoubts, ...input.reviewDoubts]);
  if (input.cannotMeet) {
    return Object.freeze({ state: 'partial' as const, doubts: allDoubts });
  }
  const useBinary = input.binaryFallback
    ?? (input.calibration?.cleanCoverageRate !== undefined && input.calibration.cleanCoverageRate < D3_MIN_CLEAN_COVERAGE);
  if (useBinary) {
    const hasGating = allDoubts.some(doubt => doubt.gating);
    return Object.freeze({
      state: hasGating ? ('partial' as const) : ('clean' as const),
      doubts: allDoubts,
    });
  }
  const state: VerdictState = allDoubts.length === 0 ? 'clean' : 'look';
  return Object.freeze({ state, doubts: allDoubts });
}

/** Maps the internal three-state `Verdict` to the unchanged external Ready / CLI exit-code contract (D3). */
export function verdictToExternalOutcome(
  verdict: Verdict,
): Readonly<{ phase: 'ready' | 'keepable-with-doubts' | 'partial'; exitCode: 0 | 2 }> {
  if (verdict.state === 'clean') return Object.freeze({ phase: 'ready' as const, exitCode: 0 as const });
  if (verdict.state === 'partial') return Object.freeze({ phase: 'partial' as const, exitCode: 2 as const });
  return Object.freeze({ phase: 'keepable-with-doubts' as const, exitCode: 2 as const });
}

export type ReviewModelTransport = (payload: ReviewPromptPayload) => Promise<unknown>;

export interface ReviewDraftOptions {
  readonly arm?: ReviewPromptArm;
  readonly checks?: readonly Check[];
  readonly measuredDoubts?: readonly Doubt[];
  readonly layerKinds?: Readonly<Record<string, ReviewLayerKind>>;
  readonly calibration?: PrimitiveCalibrationTable;
  readonly hasReference?: boolean;
  readonly cannotMeet?: boolean;
  readonly binaryFallback?: boolean;
}

/**
 * Runs one stateless single-turn review over `overview`, `crops`, and `intent` through the supplied `transport`,
 * applies strict schema parsing, control subtraction (D5), D4 calibration gating, and D3 verdict synthesis.
 */
export async function reviewDraft(
  overview: ReviewOverview,
  crops: readonly CropPair[],
  intent: readonly LayerIntent[],
  transport: ReviewModelTransport,
  options: ReviewDraftOptions = {},
): Promise<Verdict> {
  const measuredDoubts = options.measuredDoubts ?? [];
  const layerKinds = options.layerKinds ?? {};
  const calibration = options.calibration ?? EMPTY_PRIMITIVE_CALIBRATION;
  const payload = buildReviewPromptPayload(overview, crops, intent, {
    arm: options.arm,
    checks: options.checks,
    hasReference: options.hasReference,
  });

  const allowedLayerIds = [
    ...new Set([
      ...intent.map(entry => entry.layerId),
      ...crops.map(crop => crop.layerId),
      ...(options.checks ?? []).map(check => check.layerId),
    ]),
  ];

  let rawResponse: unknown;
  try {
    rawResponse = await transport(payload);
  } catch {
    return synthesizeVerdict({
      measuredDoubts,
      reviewDoubts: Object.freeze([{
        layerId: intent[0]?.layerId ?? crops[0]?.layerId ?? REFRAME_LAYER_ID,
        primitive: 'intent',
        about: 'intent',
        box: null,
        from: 'review',
        gating: false,
        note: 'Visual review could not complete; inspect the draft before keeping.',
      }]),
      cannotMeet: options.cannotMeet,
      calibration,
      binaryFallback: options.binaryFallback,
    });
  }

  const parsed = parseReviewModelResponse(rawResponse, allowedLayerIds.length > 0 ? allowedLayerIds : undefined);
  if (!parsed) {
    return synthesizeVerdict({
      measuredDoubts,
      reviewDoubts: Object.freeze([{
        layerId: intent[0]?.layerId ?? crops[0]?.layerId ?? REFRAME_LAYER_ID,
        primitive: 'intent',
        about: 'intent',
        box: null,
        from: 'review',
        gating: false,
        note: 'Visual review returned an invalid response; inspect the draft before keeping.',
      }]),
      cannotMeet: options.cannotMeet,
      calibration,
      binaryFallback: options.binaryFallback,
    });
  }

  const subtracted = payload.arm === 'matched-pairs-control'
    ? subtractControlFlaws(parsed, { before: overview.before, after: overview.after, crops })
    : { kept: parsed, dropped: [] };

  const reviewDoubts = reviewFindingsToDoubts(subtracted.kept, layerKinds, calibration);
  return synthesizeVerdict({
    measuredDoubts,
    reviewDoubts,
    cannotMeet: options.cannotMeet,
    calibration,
    binaryFallback: options.binaryFallback,
  });
}

/** Creates a §3 `ReviewDraftFn` bound to a model transport and calibration/arm options. */
export function createReviewer(
  transport: ReviewModelTransport,
  options: ReviewDraftOptions = {},
): ReviewDraftFn {
  return (overview, crops, intent) => reviewDraft(overview, crops, intent, transport, options);
}
