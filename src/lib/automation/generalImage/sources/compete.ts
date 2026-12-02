import { isStructuralRemovalFill } from '@/lib/automation/generalImage/structuralRemovalFill';
import { measureProductReview } from '@/lib/automation/generalImage/productReviewMeasurements';
import { recolorReviewTarget, resolveProductReviewRegion } from '@/lib/automation/generalImage/productReviewRegion';
import { physicalRecolorSettings, physicalRecolorWriteScope } from '@/lib/automation/generalImage/recolorLayer';
import { requestedRecolorTarget, type RecolorTarget } from '@/lib/automation/generalImage/targetColorResolver';
import { comparableProductFacts } from '@/lib/automation/generalImage/productReviewRanking';
import { layerSourceVerificationMatte, renderLayerSource, type CompositedLayerSource } from './layerSourceComposite';
import { constrainMatteWrites, limitWriteAlpha } from '@/lib/automation/generalImage/matteWriteScope';
import type {
  CandidateLabel,
  CandidateRankDecision,
  CandidateRankerFn,
  CandidateRankSummary,
  DetailTransferMode,
  GroundedMarkTarget,
  Layer,
  LayerIntent,
  PixelRect,
  Raster,
  ResolvedMatte,
  RgbCrop,
  RunSourceFn,
  Source,
} from '@/lib/automation/generalImage/layerProgramTypes';
import {
  scoreLayerCandidate,
  type CandidateCompetitionKind,
  type CandidateMeasuredScore,
} from '@/lib/automation/generalImage/measuredVerification';
import {
  buildCandidateContactSheet,
  CANDIDATE_LABELS,
  type CandidateContactSheetResult,
} from '@/lib/automation/generalImage/reviewContract';
import { describeSourceKind, SourceUnavailableError } from './types';
import { fillAgreedSurround, fitSmoothSurface, renderSmoothSurface, type SmoothSurfaceEvidence } from './fillSource';
import { runSource as runLocalSource } from './runSource';
import { missesWitnessedSeam } from './seamContinuation';
import { missesWitnessedRail } from './railExtrusion';
import { pickBoundaryFluxDraft, traceBoundaryFlux } from './boundaryFlux';
import {
  evaluateGeneratedVsLocalDraft,
  type EvaluateGeneratedVsLocalInput,
  type GeneratedDraftTaskKind,
  type GeneratedVsLocalSelection,
} from './generatedDraftSelection';
import { GENERAL_IMAGE_DONOR_PHASE_REFUSAL, GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY } from '@/lib/automation/generalImage/layerSourceProtocol';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

export interface CompetitionKindCalibrationEntry {
  readonly enabled: boolean;
  readonly forgedCases: number;
  readonly singleSourceMedianError: number | null;
  readonly competedMedianError: number | null;
  readonly singleSourceMeanError: number | null;
  readonly competedMeanError: number | null;
  readonly winRate: number | null;
  readonly note: string;
}

/**
 * Per-kind calibration gate: a kind is enabled by default ONLY after forged-truth calibration proves
 * per-layer competition strictly beats the single-Source baseline on forged error.
 * Measured on real development shop photos through the real Python worker (`recolorToTarget.py`,
 * `donorInpaint.py`, `measuredMarkRemoval.py`, `contactShadow.py`, `harmonizeSubject.py`, `defringeSubjectEdges.py`).
 */
export const COMPETITION_KIND_CALIBRATION: Readonly<Record<CandidateCompetitionKind, CompetitionKindCalibrationEntry>> = Object.freeze({
  recolor: Object.freeze({
    enabled: true,
    forgedCases: 16,
    singleSourceMedianError: 4.205,
    competedMedianError: 3.844,
    singleSourceMeanError: 4.355,
    competedMeanError: 3.892,
    winRate: 10 / 12,
    note: 'Enabled: beats single-Source on forged recolor-variant (median 4.205 → 3.844, mean 4.355 → 3.892, W/T/L 10/4/2, oracle 3.780).',
  }),
  removal: Object.freeze({
    enabled: true,
    forgedCases: 52,
    singleSourceMedianError: 40.0,
    competedMedianError: 8.896,
    singleSourceMeanError: 31.637,
    competedMeanError: 12.399,
    winRate: 39 / 42,
    note: 'Enabled: beats single-Source across periodic-mark, opaque-mark, overlay-text, margin-caption, corner-badge (delivery 16/52 → 52/52, median 40.000 → 8.896, mean 31.637 → 12.399, W/T/L 39/10/3).',
  }),
  composite: Object.freeze({
    enabled: true,
    forgedCases: 10,
    singleSourceMedianError: 7.198,
    competedMedianError: 5.006,
    singleSourceMeanError: 6.936,
    competedMeanError: 4.833,
    winRate: 1.0,
    note: 'Enabled: beats single-Source on forged composite grounding (median 7.198 → 5.006, mean 6.936 → 4.833, W/T/L 10/0/0, oracle 2.007).',
  }),
  cutout: Object.freeze({
    enabled: false,
    forgedCases: 0,
    singleSourceMedianError: null,
    competedMedianError: null,
    singleSourceMeanError: null,
    competedMeanError: null,
    winRate: null,
    note: 'Disabled (fail-closed): cutout-background did not clear forged-truth calibration over single-Source.',
  }),
});

export interface LayerCompetitionConfig {
  /** Override per-kind enablement (used by calibration runners and tests). */
  readonly enabledKinds?: Readonly<Partial<Record<CandidateCompetitionKind, boolean>>>;
  /** Maximum number of candidates per layer, clamped to 2..4. */
  readonly maxCandidates?: number;
  /** Optional plan-proposed on-device alternative Sources per layerId. */
  readonly planCandidatesByLayerId?: Readonly<Record<string, readonly Source[]>>;
}

export interface ProposedLayerCandidate {
  readonly id: string;
  readonly label: CandidateLabel;
  readonly source: Source;
  readonly detail: DetailTransferMode;
  readonly sourceKind: string;
  readonly rationale: string;
}

type CandidateWriteScope = Readonly<{ matte: ResolvedMatte; limit: Uint8Array | undefined }>;

export interface RenderedLayerCandidate {
  readonly proposal: ProposedLayerCandidate;
  readonly raster: Raster;
  readonly crop: RgbCrop;
  readonly alpha: Uint8Array;
  readonly nativeReplay?: CompositedLayerSource['nativeReplay'];
  readonly nativeRoi?: CompositedLayerSource['nativeRoi'];
  readonly writeScope: CandidateWriteScope;
  readonly preserveCoverage?: true;
  readonly score: CandidateMeasuredScore;
}

export interface RefusedLayerCandidate {
  readonly proposal: ProposedLayerCandidate;
  readonly sourceKind: string;
  readonly reason: string;
}

export interface LayerCompetitionResult {
  readonly layerId: string;
  readonly kind: CandidateCompetitionKind;
  readonly winner: RenderedLayerCandidate;
  readonly candidates: readonly RenderedLayerCandidate[];
  readonly refused: readonly RefusedLayerCandidate[];
  readonly usedReviewer: boolean;
  readonly contactSheet: CandidateContactSheetResult | null;
  readonly rankDecision: CandidateRankDecision | null;
  readonly boundaryFluxWitnesses?: number;
}

/** True strictly for on-device Sources (never paid generative image-service Sources). */
export function isOnDeviceSource(source: Source): boolean {
  return !('generative' in source);
}

/** Maps an on-device `Source` to its competition kind, or `null` if not eligible for competition. */
export function classifyCompetitionKind(source: Source): CandidateCompetitionKind | null {
  if (!isOnDeviceSource(source)) return null;
  if ('inpaint' in source) return 'removal';
  if ('fill' in source) return source.fill === 'match-ring' || isStructuralRemovalFill(source.fill) ? 'removal' : null;
  if ('op' in source) {
    switch (source.op) {
      case 'recolor-surface':
        return 'recolor';
      case 'remove-mark':
      case 'remove-corner-mark':
        return 'removal';
      case 'ground-composite':
        return 'composite';
      case 'cutout-background':
      case 'replace-background':
        return 'cutout';
      default:
        return null;
    }
  }
  return null;
}

/** Checks whether competition is enabled for `kind` under the calibration table and optional overrides. */
export function isCompetitionEnabledForKind(
  kind: CandidateCompetitionKind,
  config?: LayerCompetitionConfig,
): boolean {
  const override = config?.enabledKinds?.[kind];
  if (override !== undefined) return override;
  return COMPETITION_KIND_CALIBRATION[kind].enabled;
}

function readParams(params: unknown): Readonly<Record<string, unknown>> {
  return params && typeof params === 'object' && !Array.isArray(params)
    ? (params as Readonly<Record<string, unknown>>)
    : {};
}

function sourceFingerprint(source: Source, detail: DetailTransferMode): string {
  const normalize = (value: unknown): unknown => {
    if (value === null || typeof value !== 'object') return value;
    if (Array.isArray(value)) return value.map(normalize);
    const rec = value as Record<string, unknown>;
    const out: Record<string, unknown> = {};
    for (const key of Object.keys(rec).sort()) {
      out[key] = normalize(rec[key]);
    }
    return out;
  };
  if ('op' in source && source.op === 'ground-composite') {
    const { harmonize: _harmonize, contact, ...params } = readParams(source.params);
    return JSON.stringify({ source: normalize({ ...source, params: { ...params, contact: contact ?? 0.5 } }), detail });
  }
  return JSON.stringify({ source: normalize(source), detail });
}

export interface ProposeCandidatesOptions {
  readonly inpaintDonorAvailable?: boolean;
  readonly inpaintLamaAvailable?: boolean;
  readonly markRemovalAvailable?: boolean;
  readonly refusedSourceKinds?: ReadonlySet<string>;
  readonly planCandidates?: readonly Source[];
  readonly prioritizeMeasuredRemoval?: boolean;
  readonly maxCandidates?: number;
}

/**
 * Proposes 2–4 distinct on-device candidate Sources for a patch layer from the plan's baseline,
 * any plan-proposed variants, and the per-kind competition table. Never admits generative Sources.
 */
export function proposeLayerCandidates(
  layer: Extract<Layer, { kind: 'patch' }>,
  options: ProposeCandidatesOptions = {},
): readonly ProposedLayerCandidate[] {
  const kind = classifyCompetitionKind(layer.source);
  if (!kind) return Object.freeze([]);
  const cap = Math.max(2, Math.min(CANDIDATE_LABELS.length, Math.floor(options.maxCandidates ?? 4)));
  const refused = options.refusedSourceKinds ?? new Set<string>();
  const seen = new Set<string>();
  const out: ProposedLayerCandidate[] = [];

  const pushCandidate = (idSuffix: string, source: Source, rationale: string, detail: DetailTransferMode = layer.detail) => {
    if (out.length >= cap) return;
    if (!isOnDeviceSource(source)) return;
    const sk = describeSourceKind(source);
    if (refused.has(sk) || refused.has(`source:${sk}`)) return;
    const fp = sourceFingerprint(source, detail);
    if (seen.has(fp)) return;
    seen.add(fp);
    const label = CANDIDATE_LABELS[out.length]!;
    out.push(Object.freeze({
      id: `${layer.id}:${idSuffix}`,
      label,
      source,
      detail,
      sourceKind: sk,
      rationale,
    }));
  };

  const pushMeasuredRemoval = () => {
    if (options.markRemovalAvailable !== false) {
      const baseRemoveParams = 'op' in layer.source && layer.source.op === 'remove-mark'
        ? readParams(layer.source.params)
        : { left: 0, top: 0, right: 10_000, bottom: 10_000 };
      pushCandidate(
        'remove-mark',
        Object.freeze({
          op: 'remove-mark' as const,
          params: Object.freeze({ ...baseRemoveParams, inpaintQualified: options.inpaintLamaAvailable === true, ventGuard: false }),
        }),
        'Measured mark removal / overlay unmix.',
        'none',
      );
    }
  };

  // Candidate A is always the planned baseline Source and detail mode.
  pushCandidate('baseline', layer.source, 'Planned baseline Source.', layer.detail);
  if (kind === 'removal' && options.prioritizeMeasuredRemoval) pushMeasuredRemoval();

  // Incorporate any plan-proposed on-device candidate variants first.
  for (let i = 0; i < (options.planCandidates?.length ?? 0); i += 1) {
    pushCandidate(`plan-${i + 1}`, options.planCandidates![i]!, 'Plan-proposed on-device variant.', layer.detail);
  }

  // Fill remaining slots (up to 4) from the per-kind table, also testing `detail: 'none'` when `preserve-hf` could re-inject highlights or marks.
  if (kind === 'recolor' && 'op' in layer.source && layer.source.op === 'recolor-surface') {
    const p = readParams(layer.source.params);
    if (layer.detail !== 'none') {
      pushCandidate(
        'no-hf-detail',
        layer.source,
        'Recolour with detail=none so high-frequency transfer does not re-inject original specular speckles.',
        'none',
      );
    }
    pushCandidate(
      'rim-sharp',
      Object.freeze({
        op: 'recolor-surface' as const,
        params: Object.freeze({ ...p, protectHardware: true, unmixEdges: true, featherPx: 0 }),
      }),
      'Recolour with sharp rim unmixing (featherPx=0) and detail=none to cut hardware/vent halos and speckles.',
      'none',
    );
    pushCandidate(
      'no-unmix',
      Object.freeze({
        op: 'recolor-surface' as const,
        params: Object.freeze({ ...p, protectHardware: true, unmixEdges: false, featherPx: 1 }),
      }),
      'Recolour without rim unmixing and detail=none to avoid bevel highlight speckles.',
      'none',
    );
    pushCandidate(
      'no-unmix-sharp',
      Object.freeze({
        op: 'recolor-surface' as const,
        params: Object.freeze({ ...p, protectHardware: true, unmixEdges: false, featherPx: 0 }),
      }),
      'Recolour without rim unmixing, zero feathering, and detail=none.',
      'none',
    );
  } else if (kind === 'removal') {
    if (layer.detail !== 'none') {
      pushCandidate('no-hf-detail', layer.source, 'Removal with detail=none so high-frequency transfer does not re-inject erased strokes.', 'none');
    }
    if (options.inpaintDonorAvailable !== false) {
      pushCandidate('donor', Object.freeze({ inpaint: 'donor' as const }), 'Same-photo periodic/texture donor patch.', 'none');
    }
    if (options.inpaintLamaAvailable === true) {
      pushCandidate('lama', Object.freeze({ inpaint: 'lama' as const }), 'Local LaMa inpainting.', 'none');
    }
    if (!options.prioritizeMeasuredRemoval) pushMeasuredRemoval();
    pushCandidate('match-ring', Object.freeze({ fill: 'match-ring' as const }), 'Surround-matched shading fill.', 'none');
  } else if (kind === 'composite' && 'op' in layer.source && layer.source.op === 'ground-composite') {
    const p = readParams(layer.source.params);
    if (layer.detail !== 'none') {
      pushCandidate('no-hf-detail', layer.source, 'Composite grounding with detail=none.', 'none');
    }
    pushCandidate(
      'shadow-only',
      Object.freeze({
        op: 'ground-composite' as const,
        params: Object.freeze({ ...p, harmonize: 0, contact: 0.65 }),
      }),
      'Stronger floor contact shadow.',
      'none',
    );
    pushCandidate(
      'soft-contact',
      Object.freeze({
        op: 'ground-composite' as const,
        params: Object.freeze({ ...p, harmonize: 0, contact: 0.35 }),
      }),
      'Softer floor contact shadow.',
      'none',
    );
  } else if (kind === 'cutout' && 'op' in layer.source && (layer.source.op === 'cutout-background' || layer.source.op === 'replace-background')) {
    const p = readParams(layer.source.params);
    const baseCutoutParams = layer.source.op === 'cutout-background'
      ? p
      : { left: 0, top: 0, right: 10_000, bottom: 10_000, ...p };
    pushCandidate(
      'cutout-crisp',
      Object.freeze({
        op: 'cutout-background' as const,
        params: Object.freeze({ ...baseCutoutParams, edgeSoftness: 0 }),
      }),
      'Crisp hard-edge cutout (edgeSoftness=0).',
      'none',
    );
    pushCandidate(
      'cutout-soft',
      Object.freeze({
        op: 'cutout-background' as const,
        params: Object.freeze({ ...baseCutoutParams, edgeSoftness: 2 }),
      }),
      'Softer anti-aliased cutout edge (edgeSoftness=2).',
      'none',
    );
  }

  return Object.freeze(out);
}

function sliceCrop(raster: Raster, roi: PixelRect): RgbCrop {
  const data = new Uint8Array(roi.width * roi.height * 4);
  const rowBytes = roi.width * 4;
  for (let row = 0; row < roi.height; row += 1) {
    const srcStart = ((roi.y + row) * raster.width + roi.x) * 4;
    data.set(raster.data.subarray(srcStart, srcStart + rowBytes), row * rowBytes);
  }
  return Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data });
}

export function rastersIdenticalInRoi(a: Raster, b: Raster, roi: PixelRect): boolean {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let ry = 0; ry < roi.height; ry += 1) {
    const start = ((roi.y + ry) * a.width + roi.x) * 4;
    const end = start + roi.width * 4;
    for (let i = start; i < end; i += 1) {
      if (a.data[i] !== b.data[i]) return false;
    }
  }
  return true;
}

export interface RunLayerCompetitionInput {
  readonly layer: Extract<Layer, { kind: 'patch' }>;
  readonly intent: string;
  readonly intents?: readonly LayerIntent[];
  readonly goal?: string;
  readonly recolorTarget?: RecolorTarget | null;
  readonly baseRaster: Raster;
  readonly matte: ResolvedMatte;
  readonly groundedMarkTargets?: readonly GroundedMarkTarget[];
  readonly runSource: RunSourceFn;
  readonly stage?: Omit<NonNullable<Parameters<RunSourceFn>[4]>, 'raster'>;
  readonly proposals: readonly ProposedLayerCandidate[];
  readonly structuralExclusion?: Uint8Array;
  readonly sandboxConcurrency?: number;
  readonly sharePreviews: boolean;
  readonly rankCandidates?: CandidateRankerFn;
  readonly personMask?: Uint8Array | null;
  readonly targetsPerson?: boolean;
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
  readonly writeLimit?: (source: Source) => Uint8Array | undefined;
  readonly localRemovalScope?: (source: Source) => CandidateWriteScope | undefined;
  readonly renderNative?: (proposal: ProposedLayerCandidate, matte: ResolvedMatte,
    runSource: RunSourceFn, limit?: Uint8Array) => Promise<CompositedLayerSource | null>;
  /** Development replay opts in and supplies the retained patch's scoped native source check. */
  readonly smoothSurface?: {
    readonly confirmNative: (candidate: RenderedLayerCandidate) => boolean;
    readonly evidence?: (stage: SmoothSurfaceEvidence | 'native-check' | 'selected') => void;
  };
  readonly signal?: AbortSignal;
}

type CandidateRender =
  | {
      proposal: ProposedLayerCandidate;
      composited: CompositedLayerSource;
      matte: ResolvedMatte;
      limit: Uint8Array | undefined;
      localRemoval: boolean;
      targetLab: RecolorTarget['lab'] | undefined;
    }
  | { refused: RefusedLayerCandidate }
  | { error: unknown };

async function renderCompetingSources(input: RunLayerCompetitionInput, rgbCrop: RgbCrop, swatch: RecolorTarget | null): Promise<readonly CandidateRender[]> {
  if (input.signal?.aborted) return [];
  const proposals = input.proposals.filter(proposal => isOnDeviceSource(proposal.source));
  const stage = input.stage ? { ...input.stage, raster: input.baseRaster, recolorTarget: swatch } : undefined;
  const competitionSource = input.runSource.forCompetition?.(input.signal) ?? input.runSource;
  const runSource: RunSourceFn = (source, crop, alpha, band, sourceStage) =>
    competitionSource(source, crop, alpha, band, sourceStage, input.signal);
  const advertised = input.sandboxConcurrency ?? 1;
  // Donor retains the whole render grid. Avoid overlapping those buffers on native-size grids.
  const capacity = input.baseRaster.width * input.baseRaster.height <= GENERAL_IMAGE_LIMITS.maxPixels
    && Number.isSafeInteger(advertised) && advertised > 0
    ? Math.min(advertised, GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY) : 1;
  const results: CandidateRender[] = [];
  let next = 0;
  let failed = false;

  async function renderNext() {
    while (next < proposals.length && !failed && !input.signal?.aborted) {
      const index = next++;
      const proposal = proposals[index]!;
      try {
        const settings = physicalRecolorSettings(proposal.source, swatch, Boolean(input.matte.edge));
        const scope = settings && stage && physicalRecolorWriteScope(input.layer, stage.atlas, settings.protectHardware);
        const removal = input.localRemovalScope?.(proposal.source);
        const limit = removal ? removal.limit : input.writeLimit?.(proposal.source);
        let matte = removal?.matte ?? input.matte;
        if (scope && stage) matte = { ...matte, alpha: limitWriteAlpha(matte.alpha, scope(stage.grid, matte.roi)) };
        const structural = 'fill' in proposal.source && isStructuralRemovalFill(proposal.source.fill);
        if (!removal && (settings || structural) && limit) matte = { ...matte, alpha: limitWriteAlpha(matte.alpha, limit) };
        if (removal && limit && !matte.alpha.some(Boolean)) {
          throw new SourceUnavailableError(proposal.sourceKind, 'The mark has no writable pixels.');
        }
        const native = input.renderNative ? await input.renderNative(proposal, matte, runSource, limit) : null;
        const composited = native ?? await renderLayerSource(proposal.source, rgbCrop, matte, stage, runSource, input.baseRaster, proposal.detail,
          undefined, input.structuralExclusion ?? input.matte.alpha);
        results[index] = { proposal, composited, matte, limit, localRemoval: Boolean(removal),
          targetLab: settings ? swatch?.lab : undefined };
      } catch (error) {
        if (error instanceof SourceUnavailableError) {
          results[index] = { refused: Object.freeze({
            proposal,
            sourceKind: error.sourceKind,
            reason: error.message,
          }) };
        } else {
          results[index] = { error };
          failed = true;
        }
      }
    }
  }

  await Promise.all(Array.from({ length: Math.min(capacity, proposals.length) }, renderNext));
  return results;
}

async function competeStructuralFill(
  input: RunLayerCompetitionInput, crop: RgbCrop, winner: RenderedLayerCandidate | undefined,
  fill: 'continue-seam' | 'extrude-rail',
): Promise<RenderedLayerCandidate | undefined> {
  const { layer, baseRaster, signal } = input;
  const source = { fill } as const;
  const sourceKind = describeSourceKind(source);
  if (!input.matte.reliable || signal?.aborted || input.proposals.some(p => p.sourceKind === sourceKind)) return;
  const removal = input.localRemovalScope?.(source);
  const limit = removal ? removal.limit : input.writeLimit?.(source);
  const matte = removal?.matte ?? (limit ? { ...input.matte, alpha: limitWriteAlpha(input.matte.alpha, limit) } : input.matte);
  let composited: CompositedLayerSource;
  try {
    composited = await renderLayerSource(source, crop, matte, undefined, runLocalSource, baseRaster, 'none', undefined,
      input.structuralExclusion ?? input.matte.alpha);
  } catch (error) {
    if (error instanceof SourceUnavailableError) return;
    throw error;
  }
  const { nativeReplay } = composited;
  if (signal?.aborted || (nativeReplay?.kind !== 'seam' && nativeReplay?.kind !== 'rail')) return;
  // Protected pixels can be useful context. Their colour never enters the retained write footprint.
  const alpha = limit ? composited.alpha.map((a, i) => limit[i] === 255 ? a : 0) : composited.alpha;
  const raster = limit ? constrainMatteWrites(baseRaster, composited.raster, matte.roi, alpha) : composited.raster;
  if (nativeReplay.kind === 'rail' && !missesWitnessedRail(baseRaster, raster, matte.roi, alpha, nativeReplay.extrusion)) return;
  if (winner?.score.passedHardChecks) {
    const missed = nativeReplay.kind === 'rail'
      ? missesWitnessedRail(winner.raster, raster, matte.roi, alpha, nativeReplay.extrusion)
      : missesWitnessedSeam(winner.raster, raster, matte.roi, alpha, nativeReplay.continuation);
    if (!missed) return;
  }
  const score = scoreLayerCandidate({
    kind: 'removal', before: baseRaster, after: raster, matte,
    groundedMarkTargets: input.groundedMarkTargets, writeLimit: limit,
    personMask: input.personMask, targetsPerson: input.targetsPerson, userPermissionMask: input.userPermissionMask,
  });
  if (!score.passedHardChecks) return;
  return Object.freeze({
    proposal: Object.freeze({
      id: `${layer.id}:${fill}`,
      label: CANDIDATE_LABELS[Math.min(input.proposals.length, CANDIDATE_LABELS.length - 1)]!,
      source,
      detail: 'none',
      sourceKind,
      rationale: fill === 'continue-seam' ? 'Continue a single edge supported on both sides of the mark.'
        : 'Reconstruct the moulding from matching cross-sections on both sides of the mark.',
    }),
    raster, crop: composited.patch, alpha, nativeReplay, score,
    writeScope: { matte, limit },
  });
}

async function recoverSmoothSurface(
  input: RunLayerCompetitionInput, crop: RgbCrop, flatDeclined: boolean,
): Promise<RenderedLayerCandidate | undefined> {
  const { matte, baseRaster, smoothSurface, signal } = input;
  const source = { fill: 'match-ring' } as const;
  const limit = input.writeLimit?.(source);
  if (!smoothSurface || !matte.reliable || !limit || signal?.aborted) return;
  const excluded = input.structuralExclusion ?? matte.alpha;
  if (excluded.length !== matte.alpha.length || matte.alpha.some((value, i) => value && !excluded[i])) return;
  // A full candidate list can omit match-ring. Keep its exact-flat witness ahead of smooth recovery.
  if (!flatDeclined && fillAgreedSurround(crop, excluded, limit)) return;
  const witness = fitSmoothSurface(crop, excluded, smoothSurface.evidence);
  if (!witness) return;
  const fill = renderSmoothSurface(crop, matte.alpha, limit, witness);
  if (!fill) return;
  const fillMatte = { ...matte, alpha: fill.alpha, edge: undefined };
  const composited = await renderLayerSource(source, crop, fillMatte, undefined, () => fill.crop, baseRaster, 'none');
  if (signal?.aborted) return;
  const score = scoreLayerCandidate({
    kind: 'removal', before: baseRaster, after: composited.raster, matte, writeLimit: limit,
    groundedMarkTargets: input.groundedMarkTargets, personMask: input.personMask,
    targetsPerson: input.targetsPerson, userPermissionMask: input.userPermissionMask,
  });
  if (!score.passedHardChecks) return;
  const candidate: RenderedLayerCandidate = Object.freeze({
    proposal: Object.freeze({
      id: `${input.layer.id}:smooth-surface`,
      label: CANDIDATE_LABELS[Math.min(input.proposals.length, CANDIDATE_LABELS.length - 1)]!,
      source, sourceKind: describeSourceKind(source), detail: 'none',
      rationale: 'Recover uninterrupted shading supported by the surrounding surface.',
    }),
    raster: composited.raster, crop: composited.patch, alpha: composited.alpha,
    nativeReplay: { kind: 'smooth-surface' as const, witness }, preserveCoverage: true,
    writeScope: { matte, limit },
    score,
  });
  smoothSurface.evidence?.('native-check');
  if (!smoothSurface.confirmNative(candidate)) return;
  smoothSurface.evidence?.('selected');
  return candidate;
}

/**
 * Scores on-device Sources for one patch layer through the pixel-lock composite. Distinct passing
 * candidates can share one contact sheet. Witnessed structural fills are evaluated locally.
 */
export async function runLayerCompetition(
  input: RunLayerCompetitionInput,
): Promise<LayerCompetitionResult | null> {
  const kind = classifyCompetitionKind(input.layer.source);
  if (!kind || input.proposals.length === 0 || input.matte.roi.width === 0 || input.matte.roi.height === 0) {
    return null;
  }

  const swatch = kind !== 'recolor' ? null
    : input.recolorTarget === undefined ? requestedRecolorTarget(input.goal) : input.recolorTarget;
  const rendered: RenderedLayerCandidate[] = [];
  const refused: RefusedLayerCandidate[] = [];
  let flatDeclined = false;
  const rgbCrop = sliceCrop(input.baseRaster, input.matte.roi);
  const results = await renderCompetingSources(input, rgbCrop, swatch);
  if (input.signal?.aborted) return null;
  const phaseConflict = kind === 'removal' && results.some(result =>
    'refused' in result && result.refused.sourceKind === 'inpaint:donor'
    && result.refused.reason === GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
  for (const result of results) {
    if (input.signal?.aborted) return null;
    if ('error' in result) throw result.error;
    if ('refused' in result) {
      refused.push(result.refused);
      continue;
    }
    let { proposal, composited } = result;
    const { matte, limit, localRemoval, targetLab } = result;
    const boundedFill = phaseConflict && proposal.sourceKind === 'fill:match-ring';
    if (boundedFill) {
      const crop = sliceCrop(input.baseRaster, input.matte.roi);
      const fill = fillAgreedSurround(crop, input.matte.alpha, limit);
      if (!fill) {
        flatDeclined = true;
        refused.push(Object.freeze({ proposal, sourceKind: proposal.sourceKind, reason: 'No flat surround agrees across the mark.' }));
        continue;
      }
      // Keep the sparse coverage for native replay. A fitted edge would extend the fill past those witnesses.
      proposal = Object.freeze({ ...proposal, detail: 'none' });
      const fillMatte = { ...input.matte, alpha: fill.alpha, edge: undefined };
      composited = await renderLayerSource(proposal.source, crop, fillMatte, undefined, () => fill.crop, input.baseRaster, 'none');
      if (input.signal?.aborted) return null;
    }
    const raster = !boundedFill && (limit || localRemoval)
      ? constrainMatteWrites(input.baseRaster, composited.raster, input.matte.roi, limit, localRemoval)
      : composited.raster;
    const score = scoreLayerCandidate({
      kind,
      before: input.baseRaster,
      after: raster,
      matte: layerSourceVerificationMatte(proposal.source, matte, swatch),
      groundedMarkTargets: input.groundedMarkTargets,
      writeLimit: limit,
      targetRgb: recolorReviewTarget(proposal.source, swatch),
      targetLab,
      personMask: input.personMask,
      targetsPerson: input.targetsPerson,
      userPermissionMask: input.userPermissionMask,
    });
    rendered.push(Object.freeze({
      proposal,
      raster,
      crop: composited.patch,
      alpha: composited.alpha,
      nativeReplay: composited.nativeReplay,
      nativeRoi: composited.nativeRoi,
      writeScope: { matte, limit },
      ...(boundedFill ? { preserveCoverage: true as const } : {}),
      score,
    }));
  }

  const passing = rendered.filter(c => c.score.passedHardChecks);
  const pool = passing.length > 0 ? passing : rendered;

  // Deduplicate byte-identical passing candidates so we never spend a reviewer call comparing identical pixels.
  const distinct: RenderedLayerCandidate[] = [];
  for (const cand of pool) {
    if (!distinct.some(prev => rastersIdenticalInRoi(prev.raster, cand.raster, input.matte.roi))) {
      distinct.push(cand);
    }
  }

  // Keep proposal order for exact score ties.
  const byMeasured = [...distinct].sort((a, b) => b.score.compositeScore - a.score.compositeScore);
  let winner: RenderedLayerCandidate | undefined = byMeasured[0];
  let boundaryFluxWitnesses: number | undefined;
  let usedReviewer = false;
  let contactSheet: CandidateContactSheetResult | null = null;
  let rankDecision: CandidateRankDecision | null = null;

  // When >= 2 distinct passing candidates survive and previews may be shared, show the reviewer ONE contact sheet.
  if (passing.length >= 2 && distinct.length >= 2 && input.sharePreviews && input.rankCandidates) {
    const labeled = distinct.slice(0, CANDIDATE_LABELS.length).map((cand, idx) => ({
      label: CANDIDATE_LABELS[idx]!,
      cand,
    }));
    contactSheet = buildCandidateContactSheet({
      before: input.baseRaster,
      matte: input.matte,
      candidates: labeled.map(item => ({
        id: item.cand.proposal.id,
        label: item.label,
        raster: item.cand.raster,
      })),
    });
    const summaries: CandidateRankSummary[] = labeled.map(item => {
      const layer = { ...input.layer, source: item.cand.proposal.source };
      const region = input.stage
        ? resolveProductReviewRegion(layer, input.stage.atlas, input.baseRaster, input.matte,
          input.intents ?? [{ layerId: layer.id, id: 'candidate-intent', say: input.intent }], input.goal, swatch)
        : null;
      return Object.freeze({
        label: item.label,
        candidateId: item.cand.proposal.id,
        sourceKind: item.cand.proposal.sourceKind,
        measuredScore: item.cand.score.compositeScore,
        summary: item.cand.score.summary,
        ...(region ? { productFacts: measureProductReview(input.baseRaster, item.cand.raster, layer.id, region) } : {}),
      });
    });
    try {
      const decision = await input.rankCandidates(Object.freeze({
        layerId: input.layer.id,
        intent: input.intent,
        contactSheet: contactSheet.sheet,
        cropNormRect: contactSheet.cropNormRect,
        candidates: Object.freeze(comparableProductFacts(summaries)),
      }));
      if (decision) {
        const picked = labeled.find(item => item.label === decision.winner);
        if (picked && picked.cand.score.passedHardChecks) {
          winner = picked.cand;
          usedReviewer = true;
          rankDecision = decision;
        }
      }
    } catch {
      // Fail safe to the highest measured-score passing candidate.
    }
  }

  // Keep the existing reviewer comparison intact. The local fit is a fallback for missing structure,
  // and does not add previews to the reviewer request or compete with an already continuous edge.
  if (kind === 'removal') {
    const seam = await competeStructuralFill(input, rgbCrop, winner, 'continue-seam');
    const rail = await competeStructuralFill(input, rgbCrop, seam ?? winner, 'extrude-rail');
    const continuation = rail ?? seam;
    if (input.signal?.aborted) return null;
    if (continuation) {
      winner = continuation;
      rankDecision = null;
      if (rendered.length === CANDIDATE_LABELS.length) rendered.pop();
      rendered.push(continuation);
    } else if (winner?.score.passedHardChecks && distinct.length > 1 && !contactSheet) {
      // A fitted seam or rail retains priority, as does a comparison shared with a reviewer.
      const witnesses = traceBoundaryFlux(input.baseRaster, input.matte);
      boundaryFluxWitnesses = witnesses.length;
      winner = pickBoundaryFluxDraft(winner, distinct, witnesses);
    } else if (!winner?.score.passedHardChecks && input.smoothSurface) {
      const recovery = await recoverSmoothSurface(input, rgbCrop, flatDeclined);
      if (input.signal?.aborted) return null;
      if (recovery) {
        winner = recovery;
        if (rendered.length === CANDIDATE_LABELS.length) rendered.pop();
        rendered.push(recovery);
      }
    }
  }
  if (!winner) return null;
  return Object.freeze({
    layerId: input.layer.id,
    kind,
    winner,
    candidates: Object.freeze(rendered),
    refused: Object.freeze(refused),
    usedReviewer,
    contactSheet,
    rankDecision,
    ...(boundaryFluxWitnesses !== undefined ? { boundaryFluxWitnesses } : {}),
  });
}

export interface CompeteGeneratedWithLocalInput {
  readonly taskKind: GeneratedDraftTaskKind;
  readonly before: Raster;
  readonly local: Raster;
  readonly generated: Raster;
  readonly matte: ResolvedMatte;
  readonly core?: Uint8Array;
  readonly landmarks?: readonly PixelRect[];
  readonly personMask?: Uint8Array | null;
  readonly targetsPerson?: boolean;
  readonly userPermissionMask?: Readonly<{ alpha: Uint8Array; size: Readonly<{ width: number; height: number }> }> | null;
  readonly floorMask?: Uint8Array;
  readonly compositeInteriorHfNcc?: number | null;
  readonly minImprovement?: number;
}

/**
 * Runtime head-to-head competition between a local draft and a generated draft:
 * keeps the local draft unless the generated one measurably beats it on truth-free signals
 * (boundary-edge flux continuity, surround structure/edge agreement, colour and physics grain
 * match, residual-ink, and hardware-integrity checks).
 */
export function selectGeneratedOverLocalDraft(
  input: CompeteGeneratedWithLocalInput,
): Readonly<{ readonly raster: Raster; readonly selection: GeneratedVsLocalSelection }> {
  const selection = evaluateGeneratedVsLocalDraft(input as EvaluateGeneratedVsLocalInput);
  return Object.freeze({
    raster: selection.winner === 'paid' ? input.generated : input.local,
    selection,
  });
}
