import {
  applyLayerBlend, atlasCoversReliablePersonHalf, limitLocalRemovalWrites, isLocalPersonRemovalSource, maskCoversPersonHalf, patchBlendDetail,
} from '@/lib/automation/generalImage/layerProgramRunner';
import { GENERAL_IMAGE_LAYER_PROGRAM_COPY as COPY } from '@/lib/automation/generalImage/layerProgramCopy';
import { parseSource } from '@/lib/automation/generalImage/layerProgramContract';
import { isStructuralRemovalFill } from '@/lib/automation/generalImage/structuralRemovalFill';
import { measureProductReview } from '@/lib/automation/generalImage/productReviewMeasurements';
import { recolorReviewTarget, resolveProductReviewRegion } from '@/lib/automation/generalImage/productReviewRegion';
import { physicalRecolorSettings, physicalRecolorWriteScope } from '@/lib/automation/generalImage/recolorLayer';
import { requestedRecolorTarget, type RecolorTarget } from '@/lib/automation/generalImage/targetColorResolver';
import { comparableProductFacts } from '@/lib/automation/generalImage/productReviewRanking';
import { layerSourceVerificationMatte, renderLayerSource, type CompositedLayerSource } from './layerSourceComposite';
import { detectOpenBevelRim } from './bevelRimCleanup';
import { computeRing, DEFAULT_MATTE_BAND_PX, projectWriteScope, resolveMatte } from '@/lib/automation/generalImage/matteExpr';
import { admitsDonorBevelRim, type BevelRimExclusion, admitBevelRim, constrainMatteWrites, groundedMarkWriteScope, protectedMarkWriteScope, limitWriteAlpha } from '@/lib/automation/generalImage/matteWriteScope';
import type { Size } from '@/lib/marketplace/types';
import type {
  CandidateLabel,
  CandidateRankDecision,
  CandidateRankerFn,
  CandidateRankSummary,
  DetailTransferMode,
  GroundedMarkTarget,
  GuidedPatchKeepOutcome,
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
  measureSeamDiscontinuity,
  sampleResolvedMatteBuffer,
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
import { shouldSkipSource, type SourcePriorFeatures, type SourcePriorTable } from './sourcePriorTable';
import { fillAgreedSurround, fitSmoothSurface, renderSmoothSurface, type SmoothSurfaceEvidence } from './fillSource';
import { componentLocalFill, componentLocalMaxPx, planComponentClusters } from './componentLocalFill';
import { guidedPatchFill, guidedPatchReplay } from './guidedPatchFill';
import { runSource as runLocalSource } from './runSource';
import { missesWitnessedSeam } from './seamContinuation';
import { missesWitnessedRail } from './railExtrusion';
import { corroboratesBoundaryFlux, measureBoundaryFlux, traceBoundaryFlux } from './boundaryFlux';
import {
  measureOuterMarkInk,
  RING_CONTAMINATION_FLUX_CEILING,
  traceOuterMarkInk,
  type OuterMarkInkMeasurement,
} from './outerMarkInk';
import { computePhotoPhysicsProfile } from '@/lib/automation/generalImage/photoPhysicsProfile';
import {
  evaluateGeneratedVsLocalDraft,
  type EvaluateGeneratedVsLocalInput,
  type GeneratedDraftTaskKind,
  type GeneratedVsLocalSelection,
} from './generatedDraftSelection';
import { buildRemovalSurroundModel, compareRemovalDrafts, measureRemovalDraftSignals, type RemovalSurroundModel } from './removalDraftSignals';
import {
  buildRehearsalDecoy, decideRehearsal, rehearsalTruthError, reportFinalistRehearsal, selectRehearsalWindows,
  type FinalistRehearsalEvent,
} from './finalistRehearsal';
import {
  GENERAL_IMAGE_DONOR_PHASE_REFUSAL,
  GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY,
  GeneralImageLayerSourceTransportError,
} from '@/lib/automation/generalImage/layerSourceProtocol';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Calibration and contracts — Declare the competition kinds, calibration and result shapes.
//   2. Candidate classification — Classify a source and decide whether its kind competes.
//   3. Proposing candidates — Propose and prune the candidate sources by prior.
//   4. Rendering competing sources — Render each proposed candidate into a scored layer.
//   5. Source-specific competitions — Run the structural, guided-patch and component-local competitions.
//   6. Physical ranking and finalists — Label, rank and review the rendered candidates; rehearse tied removal finalists.
//   7. Run competition — Run the whole competition and choose between generated and local drafts.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Calibration and contracts ─────────────────────────────────────────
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

export interface LayerCompetitionFinalists {
  readonly leader: RenderedLayerCandidate;
  readonly challenger: RenderedLayerCandidate;
  readonly matte: ResolvedMatte;
  readonly rank: (rankCandidates: CandidateRankerFn, signal?: AbortSignal) => Promise<LayerCompetitionResult | null>;
}

export interface LayerCompetitionResult {
  readonly fastPathTaken: boolean;
  readonly layerId: string;
  readonly kind: CandidateCompetitionKind;
  readonly winner: RenderedLayerCandidate;
  readonly candidates: readonly RenderedLayerCandidate[];
  readonly refused: readonly RefusedLayerCandidate[];
  readonly usedReviewer: boolean;
  readonly reviewerCalls: number;
  readonly contactSheet: CandidateContactSheetResult | null;
  readonly rankDecision: CandidateRankDecision | null;
  readonly boundaryFluxWitnesses?: number;
  readonly finalists?: LayerCompetitionFinalists;
  /** Set only when a decoy rehearsal decided a removal signal tie (`errors` are mean truth errors, leader first). */
  readonly finalistRehearsal?: FinalistRehearsalResult;
}

export interface FinalistRehearsalResult {
  readonly winner: 'leader' | 'challenger';
  readonly windows: number;
  readonly errors: readonly [number, number];
}

// ── 2. Candidate classification ──────────────────────────────────────────
/** True strictly for on-device Sources (never paid generative image-service Sources). */
export function isOnDeviceSource(source: Source): boolean {
  return !('generative' in source);
}

/** Maps an on-device `Source` to its competition kind, or `null` if not eligible for competition. */
export function classifyCompetitionKind(source: Source): CandidateCompetitionKind | null {
  if (!isOnDeviceSource(source)) return null;
  if ('asset' in source) return (source.fit === 'contain' || source.fit === 'mark') && !source.finish ? 'composite' : null;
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

function contractCarriesLamaCompetes(): boolean {
  return parseSource({ op: 'remove-mark', params: { left: 0, top: 0, right: 10_000, bottom: 10_000, lamaCompetes: true } }) !== null;
}

/**
 * The measured removal carries `lamaCompetes` only while an `inpaint:lama` candidate competes beside it (the worker
 * then skips its embedded LaMa). When pruning removes that candidate the flag is dropped, so the embedded LaMa runs.
 */
function withoutStaleLamaCompetes(candidate: ProposedLayerCandidate, lamaStays: boolean): ProposedLayerCandidate {
  if (lamaStays || !('op' in candidate.source) || candidate.source.op !== 'remove-mark') return candidate;
  const { lamaCompetes, ...params } = candidate.source.params as Record<string, unknown>;
  if (lamaCompetes === undefined) return candidate;
  return Object.freeze({ ...candidate, source: Object.freeze({ op: 'remove-mark' as const, params: Object.freeze(params) }) as Source });
}

// ── 3. Proposing candidates ──────────────────────────────────────────────
export interface ProposeCandidatesOptions {
  readonly inpaintDonorAvailable?: boolean;
  readonly inpaintLamaAvailable?: boolean;
  readonly markRemovalAvailable?: boolean;
  readonly refusedSourceKinds?: ReadonlySet<string>;
  readonly planCandidates?: readonly Source[];
  readonly prioritizeMeasuredRemoval?: boolean;
  readonly maxCandidates?: number;
  readonly personMask?: Uint8Array | null;
  readonly matte?: Pick<ResolvedMatte, 'roi' | 'alpha'>;
  readonly frameSize?: Size;
  /**
   * Evidence for leaving out local competitors that are refused or lose on this physical class. Absent: nothing is
   * pruned and the proposals are exactly what they were before priors existed.
   */
  readonly sourcePrior?: {
    readonly table: SourcePriorTable;
    readonly features: SourcePriorFeatures;
    readonly toolkitRevision: string;
  };
}

export interface PrunedLayerCandidates {
  /** What competition should spawn. */
  readonly proposals: readonly ProposedLayerCandidate[];
  /** Candidates left out on prior evidence (empty when no prior applied). */
  readonly skipped: readonly ProposedLayerCandidate[];
  /** The full, unpruned list: the fallback when every kept source refuses at run time. */
  readonly unpruned: readonly ProposedLayerCandidate[];
}

/** Candidates kept no matter what the priors say. */
export const PRIOR_PRUNE_MIN_CANDIDATES = 2;

/**
 * Applies source priors to an already-proposed list. Pure and conservative: the planned baseline is never dropped, at
 * least `PRIOR_PRUNE_MIN_CANDIDATES` stay (skipped ones return in original order to fill), and survivors are relabelled
 * A, B, C in order so the ranking sheet is contiguous.
 */
export function pruneCandidatesByPrior(
  candidates: readonly ProposedLayerCandidate[],
  prior: NonNullable<ProposeCandidatesOptions['sourcePrior']>,
  layerId: string,
): PrunedLayerCandidates {
  const baselineId = `${layerId}:baseline`;
  const skipIds = new Set<string>();
  for (const candidate of candidates) {
    if (candidate.id === baselineId) continue;
    const decision = shouldSkipSource(prior.table, {
      ...prior.features, sourceKind: candidate.sourceKind, toolkitRevision: prior.toolkitRevision,
    });
    if (decision.skip) skipIds.add(candidate.id);
  }
  let kept = candidates.filter(candidate => !skipIds.has(candidate.id));
  for (const candidate of candidates) {
    if (kept.length >= PRIOR_PRUNE_MIN_CANDIDATES) break;
    if (!skipIds.has(candidate.id)) continue;
    skipIds.delete(candidate.id);
    kept = candidates.filter(c => !skipIds.has(c.id));
  }
  if (skipIds.size === 0) return Object.freeze({ proposals: candidates, skipped: Object.freeze([]), unpruned: candidates });
  const lamaStays = kept.some(candidate => candidate.sourceKind === 'inpaint:lama');
  const relabelled = kept.map((candidate, i) => Object.freeze({
    ...withoutStaleLamaCompetes(candidate, lamaStays), label: CANDIDATE_LABELS[i]!,
  }));
  return Object.freeze({
    proposals: Object.freeze(relabelled),
    skipped: Object.freeze(candidates.filter(candidate => skipIds.has(candidate.id))),
    unpruned: candidates,
  });
}

/** `proposeLayerCandidates` plus the prior pruning (when `options.sourcePrior` is set) and what it left out. */
export function proposeLayerCandidatesPruned(
  layer: Extract<Layer, { kind: 'patch' }>,
  options: ProposeCandidatesOptions = {},
): PrunedLayerCandidates {
  const unpruned = proposeAllCandidates(layer, options);
  if (!options.sourcePrior) return Object.freeze({ proposals: unpruned, skipped: Object.freeze([]), unpruned });
  return pruneCandidatesByPrior(unpruned, options.sourcePrior, layer.id);
}

/**
 * Proposes 2–4 distinct on-device candidate Sources for a patch layer from the plan's baseline,
 * any plan-proposed variants, and the per-kind competition table. Never admits generative Sources.
 * With `options.sourcePrior`, local competitors the prior says are rarely useful are left out
 * (`proposeLayerCandidatesPruned` also returns them, for the all-refused fallback).
 */
export function proposeLayerCandidates(
  layer: Extract<Layer, { kind: 'patch' }>,
  options: ProposeCandidatesOptions = {},
): readonly ProposedLayerCandidate[] {
  return proposeLayerCandidatesPruned(layer, options).proposals;
}

function proposeAllCandidates(
  layer: Extract<Layer, { kind: 'patch' }>,
  options: ProposeCandidatesOptions,
): readonly ProposedLayerCandidate[] {
  const kind = classifyCompetitionKind(layer.source);
  if (!kind) return Object.freeze([]);
  const blocksLocalRemoval = options.personMask && options.matte
    && maskCoversPersonHalf(options.personMask, options.frameSize, options.matte.roi, options.matte.alpha);
  const cap = Math.max(2, Math.min(CANDIDATE_LABELS.length, Math.floor(options.maxCandidates ?? 4)));
  const refused = options.refusedSourceKinds ?? new Set<string>();
  const seen = new Set<string>();
  const out: ProposedLayerCandidate[] = [];

  const admitCandidate = (idSuffix: string, source: Source, rationale: string, detail: DetailTransferMode,
    label: CandidateLabel): ProposedLayerCandidate | null => {
    if (!isOnDeviceSource(source)) return null;
    if (blocksLocalRemoval && isLocalPersonRemovalSource(source)) return null;
    if ('asset' in layer.source) {
      if (!('asset' in source) || source.asset !== layer.source.asset || source.fit !== layer.source.fit
        || (source.fit !== 'contain' && source.fit !== 'mark')) return null;
      if ('box' in layer.source && layer.source.box) {
        const box = layer.source.box;
        if (!source.box || source.box.left !== box.left || source.box.right !== box.right
          || source.box.top !== box.top || source.box.bottom !== box.bottom) return null;
      }
    }
    const sk = describeSourceKind(source);
    if (refused.has(sk) || refused.has(`source:${sk}`)) return null;
    const fp = sourceFingerprint(source, detail);
    if (seen.has(fp)) return null;
    seen.add(fp);
    return Object.freeze({
      id: `${layer.id}:${idSuffix}`,
      label,
      source,
      detail,
      sourceKind: sk,
      rationale,
    });
  };
  const pushCandidate = (idSuffix: string, source: Source, rationale: string, detail: DetailTransferMode = layer.detail) => {
    if (out.length >= cap) return;
    const candidate = admitCandidate(idSuffix, source, rationale, detail, CANDIDATE_LABELS[out.length]!);
    if (candidate) out.push(candidate);
  };

  const measuredRemovalId = `${layer.id}:remove-mark`;
  const measuredRemovalSource = (lamaCompetes = false): Source => {
    const baseRemoveParams = 'op' in layer.source && layer.source.op === 'remove-mark'
      ? readParams(layer.source.params)
      : { left: 0, top: 0, right: 10_000, bottom: 10_000 };
    return Object.freeze({
      op: 'remove-mark' as const,
      params: Object.freeze({
        ...baseRemoveParams, inpaintQualified: options.inpaintLamaAvailable === true, ventGuard: false,
        ...(lamaCompetes ? { lamaCompetes: true } : {}),
      }),
    });
  };
  const measuredRemovalRationale = 'Measured mark removal / overlay unmix.';
  const pushMeasuredRemoval = () => {
    if (options.markRemovalAvailable !== false) {
      pushCandidate('remove-mark', measuredRemovalSource(), measuredRemovalRationale, 'none');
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
    const fill = Object.freeze({ fill: 'match-ring' as const });
    // The finish does not make a second repair candidate if the plan already supplies this fill.
    if (!seen.has(sourceFingerprint(fill, 'none'))) {
      pushCandidate('match-ring', fill, 'Surround-matched shading fill.', 'match-grain');
    }
    // Translucent ink is unmixed inside the measured removal before any inpainting, so beside LaMa it is the only
    // candidate that recovers the substrate seen through the ink. It takes the slot of the same-Source detail=none
    // re-render rather than being crowded out by the cap.
    const lamaCompetes = out.some(candidate => candidate.sourceKind === 'inpaint:lama');
    const reRender = out.findIndex(candidate => candidate.id === `${layer.id}:no-hf-detail`);
    if (lamaCompetes && reRender > 0 && options.markRemovalAvailable !== false
      && !out.some(candidate => candidate.id === measuredRemovalId)) {
      const replacement = admitCandidate('remove-mark', measuredRemovalSource(), measuredRemovalRationale, 'none', out[reRender]!.label);
      if (replacement) out[reRender] = replacement;
    }
    // The measured removal's embedded LaMa would only repeat the inpaint:lama candidate. The flag is attached after
    // every candidate is chosen (LaMa may be pushed after the measured removal), and only while the program contract
    // can carry it: the winning Source is re-parsed in repair, diff, point and program-memory turns.
    const measuredIndex = out.findIndex(candidate => candidate.id === measuredRemovalId);
    if (lamaCompetes && measuredIndex >= 0 && contractCarriesLamaCompetes()) {
      out[measuredIndex] = Object.freeze({ ...out[measuredIndex]!, source: measuredRemovalSource(true) });
    }
  } else if ('asset' in layer.source && (layer.source.fit === 'contain' || layer.source.fit === 'mark')) {
    pushCandidate('decal', Object.freeze({ ...layer.source, finish: 'decal' as const }), 'Decal finish with less substrate shading.');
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

// ── 4. Rendering competing sources ───────────────────────────────────────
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
  readonly cornerRepairWitness?: { readonly box: PixelRect } | null;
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
  /** When true, return the physical leader plus pending `finalists` without invoking `rankCandidates`. */
  readonly deferRanking?: boolean;
  readonly personMask?: Uint8Array | null;
  readonly bevelRimExclusion?: BevelRimExclusion;
  readonly section?: 'pre' | 'post';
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
  /** Observes each native Keep of a guided-patch winner (healed on native pixels, or why it resampled). */
  readonly guidedPatchKeep?: (outcome: GuidedPatchKeepOutcome) => void;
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
      workerAnswered?: true;
    }
  | { refused: RefusedLayerCandidate; interrupted?: GeneralImageLayerSourceTransportError; workerAnswered?: true }
  | { error: unknown };

/** Closed reason for a candidate whose worker connection dropped; the failure brief has no code for it. */
export const CANDIDATE_CONNECTION_INTERRUPTED = 'The image worker connection was interrupted for this candidate.';

/** Whether a refused candidate's reason is a dropped connection rather than a verdict on the Source. */
export const isTransientCandidateRefusal = (reason: string): boolean => reason === CANDIDATE_CONNECTION_INTERRUPTED;

/**
 * Whether a source call's outcome shows that the worker answered. Only positive evidence counts: the worker-sources
 * port tags a call whose worker reply it decoded (`markWorkerAnswered`), pixels or refusal. An untagged patch or
 * refusal came from this process (a smooth-surround op shortcut, a source the worker does not offer, an encode
 * failure), and a dropped connection is never an answer.
 */
function sourceCallAnswered(outcome: { patch: RgbCrop } | { error: unknown }): boolean {
  if ('error' in outcome) return outcome.error instanceof SourceUnavailableError && outcome.error.workerAnswered === true;
  return outcome.patch.workerAnswered === true;
}

type CompletedCandidateRender = Extract<CandidateRender, { composited: CompositedLayerSource }>;

function blocksLocalPersonCandidate(
  input: RunLayerCompetitionInput, source: Source, matte: ResolvedMatte, limit?: Uint8Array,
): boolean {
  if (!isLocalPersonRemovalSource(source)) return false;
  const { stage, baseRaster, personMask } = input;
  return (stage != null && atlasCoversReliablePersonHalf(stage.atlas, stage.grid, baseRaster, matte, limit))
    || (personMask != null && maskCoversPersonHalf(personMask, baseRaster, matte.roi, matte.alpha, limit));
}

async function renderCompetingSources(
  input: RunLayerCompetitionInput, rgbCrop: RgbCrop, swatch: RecolorTarget | null,
  tryCornerBaseline?: (render: CompletedCandidateRender) => Promise<boolean>,
): Promise<readonly CandidateRender[]> {
  if (input.signal?.aborted) return [];
  const proposals = input.proposals.filter(proposal => isOnDeviceSource(proposal.source));
  const stage = input.stage ? { ...input.stage, raster: input.baseRaster, recolorTarget: swatch } : undefined;
  const competitionSource = input.runSource.forCompetition?.(input.signal) ?? input.runSource;
  const runSource: RunSourceFn = (source, crop, alpha, band, sourceStage) =>
    competitionSource(source, crop, alpha, band, sourceStage, input.signal);
  const advertised = input.sandboxConcurrency ?? 1;
  const needsSurfaceEvidence = 'asset' in input.layer.source;
  // Donor retains the whole render grid. Avoid overlapping those buffers on native-size grids.
  const capacity = !needsSurfaceEvidence
    && input.baseRaster.width * input.baseRaster.height <= GENERAL_IMAGE_LIMITS.maxPixels
    && Number.isSafeInteger(advertised) && advertised > 0
    ? Math.min(advertised, GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY) : 1;
  const results: CandidateRender[] = [];
  let next = 0;
  let failed = false;

  async function renderNext(baselineOnly = false) {
    while (next < proposals.length && !failed && !input.signal?.aborted) {
      const index = next++;
      const proposal = proposals[index]!;
      let answered = false;
      const note = (outcome: Parameters<typeof sourceCallAnswered>[0]) => { answered ||= sourceCallAnswered(outcome); };
      const candidateSource: RunSourceFn = (...args) => {
        let pending: ReturnType<RunSourceFn>;
        try {
          pending = runSource(...args);
        } catch (error) {
          note({ error });
          throw error;
        }
        if (!(pending instanceof Promise)) {
          note({ patch: pending });
          return pending;
        }
        return pending.then(patch => { note({ patch }); return patch; }, (error: unknown) => { note({ error }); throw error; });
      };
      const answer = () => (answered ? { workerAnswered: true as const } : {});
      try {
        const settings = physicalRecolorSettings(proposal.source, swatch, Boolean(input.matte.edge));
        const scope = settings && stage && physicalRecolorWriteScope(input.layer, stage.atlas, settings.protectHardware);
        const removal = input.localRemovalScope?.(proposal.source);
        let limit = removal ? removal.limit : input.writeLimit?.(proposal.source);
        let matte = removal?.matte ?? input.matte;
        if (scope && stage) matte = { ...matte, alpha: limitWriteAlpha(matte.alpha, scope(stage.grid, matte.roi)) };
        const structural = 'fill' in proposal.source && isStructuralRemovalFill(proposal.source.fill);
        if (removal && limit && stage && matte.edge === 'open'
          && admitsDonorBevelRim(proposal.source, input.section ?? 'pre', stage.frame,
            competitionSource.workerDonorAvailable, input.bevelRimExclusion)) {
          const bevel = detectOpenBevelRim(rgbCrop, matte.alpha, matte.band);
          if (bevel) {
            let exclusions = input.writeLimit?.(proposal.source) ?? new Uint8Array(limit.length).fill(255);
            const host = 'op' in proposal.source && ['remove-mark', 'remove-corner-mark'].includes(proposal.source.op);
            for (const bound of [groundedMarkWriteScope(input.layer.where, input.layer.protect, stage.atlas, false),
              protectedMarkWriteScope(input.layer.where, stage.atlas, false, { admitHostSurface: host })]) {
              if (bound) exclusions = limitWriteAlpha(exclusions, bound(stage.grid, matte.roi));
            }
            if (input.userPermissionMask) {
              const user = input.userPermissionMask;
              exclusions = limitWriteAlpha(exclusions, projectWriteScope(user.alpha, user.size, input.baseRaster, matte.roi)
                .map(value => value === 255 ? 255 : 0));
            }
            if (input.bevelRimExclusion?.personMask && !input.bevelRimExclusion.targetsPerson(input.layer.where)) {
              exclusions = exclusions.map((value, i) => sampleResolvedMatteBuffer(input.bevelRimExclusion!.personMask!, input.matte.roi,
                matte.roi.x + i % matte.roi.width, matte.roi.y + Math.floor(i / matte.roi.width),
                input.baseRaster.width, input.baseRaster.height) > 0 ? 0 : value);
            }
            exclusions = limitLocalRemovalWrites({ ...input.layer, source: proposal.source }, matte,
              input.baseRaster, exclusions, input.userPermissionMask).limit ?? new Uint8Array(limit.length);
            limit = admitBevelRim(limit, bevel, input.structuralExclusion ?? input.matte.alpha, matte.band, exclusions);
          }
        }
        const asset = 'asset' in proposal.source;
        const assetScopeLimit = asset && matte.writeScope
          ? matte.writeScope(stage?.grid ?? 'working', matte.roi, undefined, false)
          : undefined;
        const matteLimit = asset ? assetScopeLimit : (settings || structural) ? limit : undefined;
        if (!removal && matteLimit) {
          const clamped = limitWriteAlpha(matte.alpha, matteLimit);
          const narrowed = asset && clamped.some((value, i) => value !== matte.alpha[i]);
          matte = {
            ...matte,
            alpha: clamped,
            ...(narrowed ? { band: computeRing(clamped, matte.roi.width, matte.roi.height, DEFAULT_MATTE_BAND_PX) } : {}),
          };
        }
        if (removal && limit && !matte.alpha.some(Boolean)) {
          throw new SourceUnavailableError(proposal.sourceKind, 'The mark has no writable pixels.');
        }
        if (blocksLocalPersonCandidate(input, proposal.source, matte, limit)) {
          throw new SourceUnavailableError(proposal.sourceKind, COPY.localPersonRemovalRefused);
        }
        // Rank the reconstructed surface before synthesis can make it look like preserved texture.
        const scoringProposal = proposal.sourceKind === 'fill:match-ring' && proposal.detail === 'match-grain'
          ? { ...proposal, detail: 'none' as const } : proposal;
        const expandedRim = removal && limit !== removal.limit;
        const native = input.renderNative && !expandedRim
          ? await input.renderNative(scoringProposal, matte, candidateSource, limit) : null;
        const layer = { ...input.layer, source: proposal.source, detail: scoringProposal.detail };
        const composited = native ?? await renderLayerSource(proposal.source, rgbCrop, matte, stage, candidateSource, input.baseRaster, patchBlendDetail(layer),
          undefined, input.structuralExclusion ?? input.matte.alpha);
        results[index] = { proposal, composited, matte, limit, localRemoval: Boolean(removal),
          targetLab: settings ? swatch?.lab : undefined, ...answer() };
      } catch (error) {
        if (error instanceof SourceUnavailableError) {
          results[index] = { refused: Object.freeze({
            proposal,
            sourceKind: error.sourceKind,
            reason: error.message,
          }), ...answer() };
        } else if (error instanceof GeneralImageLayerSourceTransportError && !input.signal?.aborted) {
          // Only the client's closed transport class is a candidate's own failure; anything else is a bug and stops the competition.
          results[index] = { refused: Object.freeze({
            proposal,
            sourceKind: proposal.sourceKind,
            reason: CANDIDATE_CONNECTION_INTERRUPTED,
          }), interrupted: error };
        } else {
          results[index] = { error };
          failed = true;
        }
      }
      if (baselineOnly) return;
      if (needsSurfaceEvidence && index === 0) {
        const probe = results[index]!;
        // Shading variants only apply when the first render fitted a plane. Corner swaps and
        // a clean-plate program can place the same artwork through a different source path.
        if (!('composited' in probe) || probe.composited.nativeReplay?.kind !== 'surface-asset') return;
      }
    }
  }

  const first = proposals[0];
  if (tryCornerBaseline && first?.label === 'A' && first.source === input.layer.source) {
    await renderNext(true);
    const baseline = results[0];
    if (input.signal?.aborted || (baseline && 'composited' in baseline && await tryCornerBaseline(baseline))) return results;
  }
  await Promise.all(Array.from({ length: Math.min(capacity, proposals.length - next) }, () => renderNext()));
  return results;
}

function hasUniformCornerPerimeter(raster: Raster, box: PixelRect): boolean {
  const channels: [number[], number[], number[]] = [[], [], []];
  const sample = (x: number, y: number) => {
    if (x < 0 || y < 0 || x >= raster.width || y >= raster.height) return true;
    const offset = (y * raster.width + x) * 4;
    if (raster.data[offset + 3] !== 255) return false;
    channels[0].push(raster.data[offset]!);
    channels[1].push(raster.data[offset + 1]!);
    channels[2].push(raster.data[offset + 2]!);
    return true;
  };
  const right = box.x + box.width, bottom = box.y + box.height;
  for (let x = box.x; x < right; x++) if (!sample(x, box.y - 1) || !sample(x, bottom)) return false;
  for (let y = box.y; y < bottom; y++) if (!sample(box.x - 1, y) || !sample(right, y)) return false;
  // Use the backdrop tolerance from repairGeneralImageCorner so a touching edge requires competition.
  return channels.every(values => {
    values.sort((a, b) => a - b);
    const median = values[Math.floor(values.length / 2)];
    return median !== undefined && median - values[0]! <= 18 && values[values.length - 1]! - median <= 18;
  });
}

function acceptsCornerBaseline(
  input: RunLayerCompetitionInput, candidate: RenderedLayerCandidate, box: PixelRect, qualityMatte: ResolvedMatte,
): boolean {
  const { score, raster: after, writeScope: { matte, limit } } = candidate;
  const before = input.baseRaster;
  const { width, height } = before;
  const right = box.x + box.width, bottom = box.y + box.height;
  // A working-grid witness cannot attest to a Source rendered separately on a native ROI.
  if (candidate.nativeRoi || !score.passedHardChecks || !matte.reliable
    || score.targetCoverage?.some(target => target.changedPixels < target.admittedPixels)
    || score.ringMatch?.residualInkChroma?.residualPixels
    || after.width !== width || after.height !== height
    || box.x < 0 || box.y < 0 || right > width || bottom > height || box.width <= 0 || box.height <= 0
    || !hasUniformCornerPerimeter(before, box)) return false;
  if (measureOuterMarkInk(before, after, qualityMatte, traceOuterMarkInk(before, qualityMatte)).residualPixels > 0) return false;

  const protect = input.layer.protect;
  if (protect && !input.stage) return false;
  const protectedMatte = protect && input.stage
    ? resolveMatte(protect, undefined, input.stage.atlas, input.stage.grid) : null;
  if (protectedMatte && !protectedMatte.reliable) return false;
  const sample = (mask: Uint8Array, roi: PixelRect, x: number, y: number) =>
    sampleResolvedMatteBuffer(mask, roi, x, y, width, height);
  for (let y = box.y; y < bottom; y++) {
    for (let x = box.x; x < right; x++) {
      if (protectedMatte && sample(protectedMatte.alpha, protectedMatte.roi, x, y) > 0) return false;
      if (limit && sample(input.matte.alpha, input.matte.roi, x, y) > 0 && sample(limit, matte.roi, x, y) === 0) return false;
    }
  }
  const permission = input.userPermissionMask;
  if (permission && (permission.size.width !== width || permission.size.height !== height
    || permission.alpha.length !== width * height)) return false;
  const person = input.personMask;
  let changed = false;
  for (let i = 0; i < width * height; i++) {
    const o = i * 4;
    if (before.data[o] === after.data[o] && before.data[o + 1] === after.data[o + 1]
      && before.data[o + 2] === after.data[o + 2] && before.data[o + 3] === after.data[o + 3]) continue;
    const x = i % width, y = Math.floor(i / width);
    if (x < box.x || x >= right || y < box.y || y >= bottom
      || (limit && sample(limit, matte.roi, x, y) === 0)
      || (permission && !permission.alpha[i])
      || (person && sample(person, input.matte.roi, x, y) > 0)) return false;
    changed = true;
  }
  return changed;
}

// ── 5. Source-specific competitions ──────────────────────────────────────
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
  if (blocksLocalPersonCandidate(input, source, matte, limit)) return;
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
  const constrained = limit ? constrainMatteWrites(baseRaster, composited.raster, matte.roi, alpha) : composited.raster;
  const raster = layer.blend ? applyLayerBlend(baseRaster, constrained, matte.roi, alpha, layer.blend, limit) : constrained;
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
  if (blocksLocalPersonCandidate(input, source, matte, limit)) return;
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
  const raster = input.layer.blend ? applyLayerBlend(baseRaster, composited.raster, fillMatte.roi, fill.alpha,
    input.layer.blend, limit) : composited.raster;
  const score = scoreLayerCandidate({
    kind: 'removal', before: baseRaster, after: raster, matte, writeLimit: limit,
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
    raster, crop: composited.patch, alpha: composited.alpha,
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
 * Frame-sized source exclusion for local texture synthesis: no source patch may copy the mark itself, a protected part
 * or a person. Null when a protected part cannot be resolved reliably.
 */
function removalSourceExclusion(input: RunLayerCompetitionInput): Uint8Array | null {
  return removalSourceExclusionParts(input)?.excluded ?? null;
}

/** `removalSourceExclusion` with its guarded part (protected parts and people, not the mark) kept apart, frame-sized. */
function removalSourceExclusionParts(
  input: RunLayerCompetitionInput,
): Readonly<{ excluded: Uint8Array; guarded: Uint8Array }> | null {
  const { width, height } = input.baseRaster;
  const roi = input.matte.roi;
  const protect = input.layer.protect;
  if (protect && !input.stage) return null;
  const protectedMatte = protect && input.stage ? resolveMatte(protect, undefined, input.stage.atlas, input.stage.grid) : null;
  if (protectedMatte && !protectedMatte.reliable) return null;
  const excludedFrame = new Uint8Array(width * height);
  const guarded = new Uint8Array(width * height);
  const raw = input.structuralExclusion ?? input.matte.alpha;
  for (let i = 0; i < roi.width * roi.height; i++) {
    if (raw[i] || input.matte.alpha[i]) excludedFrame[(roi.y + Math.floor(i / roi.width)) * width + roi.x + i % roi.width] = 1;
  }
  if (protectedMatte) {
    const box = protectedMatte.roi;
    for (let y = Math.max(0, box.y); y < Math.min(height, box.y + box.height); y++) {
      for (let x = Math.max(0, box.x); x < Math.min(width, box.x + box.width); x++) {
        if (sampleResolvedMatteBuffer(protectedMatte.alpha, box, x, y, width, height) <= 0) continue;
        excludedFrame[y * width + x] = 1;
        guarded[y * width + x] = 1;
      }
    }
  }
  const person = input.personMask;
  if (person) {
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        if (sampleResolvedMatteBuffer(person, roi, x, y, width, height) <= 0) continue;
        excludedFrame[y * width + x] = 1;
        guarded[y * width + x] = 1;
      }
    }
  }
  return Object.freeze({ excluded: excludedFrame, guarded });
}

/**
 * LaMa keeps a removal's shading but smooths the grain of wood, cardboard or fabric. When the rendered LaMa draft
 * measurably lost the surround's grain, this candidate keeps LaMa's shading and synthesizes the grain from the clean
 * surround. It rewrites only pixels LaMa itself fully wrote, so its write scope is LaMa's. Plain surrounds, a LaMa
 * draft that kept the grain, or no passing LaMa draft add nothing.
 */
function competeGuidedPatch(
  input: RunLayerCompetitionInput, rendered: readonly RenderedLayerCandidate[], qualityMatte: ResolvedMatte | undefined,
): RenderedLayerCandidate | undefined {
  const { layer, baseRaster, signal } = input;
  if (!input.matte.reliable || layer.blend || signal?.aborted) return;
  const lama = rendered.find(candidate => candidate.proposal.sourceKind === 'inpaint:lama' && candidate.score.passedHardChecks);
  if (!lama || lama.nativeRoi) return;
  const roi = input.matte.roi;
  const { crop: lamaCrop, raster: lamaRaster, alpha } = lama;
  if (lamaCrop.width !== roi.width || lamaCrop.height !== roi.height || alpha.length !== roi.width * roi.height) return;
  if (blocksLocalPersonCandidate(input, lama.proposal.source, lama.writeScope.matte, lama.writeScope.limit)) return;
  const exclusion = removalSourceExclusionParts(input);
  if (!exclusion) return;
  const { excluded: excludedFrame, guarded } = exclusion;
  // Only pixels LaMa fully replaced, and whose shown value is LaMa's own patch, are resynthesized.
  const { width } = baseRaster;
  const hole = new Uint8Array(alpha.length);
  for (let i = 0; i < alpha.length; i++) {
    if (alpha[i] !== 255) continue;
    const f = ((roi.y + Math.floor(i / roi.width)) * width + roi.x + i % roi.width) * 4;
    let changed = false, shown = true;
    for (let c = 0; c < 3; c++) {
      if (lamaRaster.data[f + c] !== baseRaster.data[f + c]) changed = true;
      if (lamaRaster.data[f + c] !== lamaCrop.data[i * 4 + c]) shown = false;
    }
    if (changed && shown) hole[i] = 255;
  }
  const outcome = guidedPatchFill(baseRaster, lamaRaster, roi, hole, { excludedFrame });
  if (!outcome.ok || signal?.aborted) return;
  const { result } = outcome;
  const raster = { width: lamaRaster.width, height: lamaRaster.height, data: lamaRaster.data.slice() };
  const crop = lamaCrop.data.slice();
  for (let i = 0; i < hole.length; i++) {
    if (!hole[i]) continue;
    const f = ((roi.y + Math.floor(i / roi.width)) * width + roi.x + i % roi.width) * 4;
    for (let c = 0; c < 3; c++) {
      raster.data[f + c] = result.crop.data[i * 4 + c]!;
      crop[i * 4 + c] = result.crop.data[i * 4 + c]!;
    }
  }
  const { matte, limit } = lama.writeScope;
  // The mark is what LaMa may write; protected parts and people stay guarded even where its alpha overlaps them.
  const mark = limit ? alpha.map((a, i) => limit[i] === 255 ? a : 0) : alpha;
  const replay = guidedPatchReplay(baseRaster, roi, hole, mark, excludedFrame, 1, guarded);
  const score = scoreLayerCandidate({
    kind: 'removal', before: baseRaster, after: raster, matte: layerSourceVerificationMatte(lama.proposal.source, matte, null),
    ...(qualityMatte ? { qualityMatte } : {}),
    groundedMarkTargets: input.groundedMarkTargets, writeLimit: limit,
    personMask: input.personMask, targetsPerson: input.targetsPerson, userPermissionMask: input.userPermissionMask,
  });
  if (!score.passedHardChecks) return;
  return Object.freeze({
    proposal: Object.freeze({
      id: `${layer.id}:guided-patch`,
      label: CANDIDATE_LABELS[Math.min(rendered.length, CANDIDATE_LABELS.length - 1)]!,
      source: lama.proposal.source, detail: 'none', sourceKind: lama.proposal.sourceKind,
      rationale: `Keep LaMa's shading and restore the surround grain (texture ${result.guideTextureRatio.toFixed(2)}`
        + ` -> ${result.fillTextureRatio.toFixed(2)} of the surround).`,
    }),
    raster, crop: Object.freeze({ ...lamaCrop, data: crop }), alpha, score,
    // Keep reruns the fill on native pixels; when it declines there, Keep resamples this patch as before.
    ...(replay ? { nativeReplay: { kind: 'guided-patch' as const, ...replay, ...(input.guidedPatchKeep ? { report: input.guidedPatchKeep } : {}) } } : {}),
    writeScope: { matte, limit },
  });
}

/**
 * ROI pixels whose nearest mask component (8-connected distance, ties to the first reached) is one of `left`: the
 * pixels a partial component-local fill hands to another candidate, its feather band included.
 */
function nearestLeftRegion(alpha: Uint8Array, left: Uint8Array, width: number, height: number): Uint8Array {
  const owner = new Int8Array(alpha.length).fill(-1);
  let frontier: number[] = [];
  for (let i = 0; i < alpha.length; i++) {
    if (!alpha[i]) continue;
    owner[i] = left[i] ? 1 : 0;
    frontier.push(i);
  }
  while (frontier.length > 0) {
    const next: number[] = [];
    for (const i of frontier) {
      const x = i % width, y = (i - x) / width;
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
          const j = ny * width + nx;
          if (owner[j] !== -1) continue;
          owner[j] = owner[i]!;
          next.push(j);
        }
      }
    }
    frontier = next;
  }
  return Uint8Array.from(owner, value => value === 1 ? 1 : 0);
}

/** Grounded-mark coverage as the fraction of admitted pixels changed; null when the score has none. */
function markCoverage(score: RenderedLayerCandidate['score']): number | null {
  const targets = score.targetCoverage;
  if (!targets || targets.length === 0) return null;
  let admitted = 0, changed = 0;
  for (const target of targets) {
    admitted += target.admittedPixels;
    changed += Math.min(target.changedPixels, target.admittedPixels);
  }
  return admitted > 0 ? changed / admitted : null;
}

/** Every grounded mark target changed on all its admitted pixels. False when the score measured none. */
function fullMarkCoverage(score: RenderedLayerCandidate['score']): boolean {
  const targets = score.targetCoverage;
  return !!targets && targets.length > 0 && targets.every(t => t.admittedPixels > 0 && t.changedPixels >= t.admittedPixels);
}

/**
 * The passing other candidate a partial component-local fill hands its large components to: most `left` pixels
 * changed from `frame`, then most grounded-mark coverage, then composite score. Undefined when none changes any.
 */
function pickLeftDonor(
  frame: Raster, roi: PixelRect, left: Uint8Array, rendered: readonly RenderedLayerCandidate[],
): RenderedLayerCandidate | undefined {
  const ranked = rendered
    .filter(c => c.score.passedHardChecks && !c.nativeRoi && c.crop.width === roi.width && c.crop.height === roi.height
      && c.alpha.length === roi.width * roi.height && c.raster.width === frame.width && c.raster.height === frame.height)
    .map(c => {
      let changed = 0;
      for (let i = 0; i < left.length; i++) {
        if (!left[i]) continue;
        const f = ((roi.y + Math.floor(i / roi.width)) * frame.width + roi.x + i % roi.width) * 4;
        if (c.raster.data[f] !== frame.data[f] || c.raster.data[f + 1] !== frame.data[f + 1]
          || c.raster.data[f + 2] !== frame.data[f + 2]) changed++;
      }
      return { c, changed, coverage: markCoverage(c.score) ?? -1 };
    })
    .filter(entry => entry.changed > 0)
    .sort((a, b) => b.changed - a.changed || b.coverage - a.coverage || b.c.score.compositeScore - a.c.score.compositeScore);
  return ranked[0]?.c;
}

/**
 * Scattered specks heal one cluster at a time from their own clean collar. Only a mask of two or more components with
 * at least one speck-sized gets this candidate; every other mask competes exactly as before. The speck limit follows
 * the speck detector's frame-relative size. Components larger than that keep the pixels of the passing other candidate
 * that changes the most of them (its feather band included); with no such candidate this one declines.
 */
async function competeComponentLocalFill(
  input: RunLayerCompetitionInput, crop: RgbCrop, rendered: readonly RenderedLayerCandidate[],
): Promise<RenderedLayerCandidate | undefined> {
  const { layer, baseRaster, signal } = input;
  const roi = input.matte.roi;
  const reach = { maxComponentPx: componentLocalMaxPx(baseRaster.width, baseRaster.height), partial: true } as const;
  if (!input.matte.reliable || signal?.aborted || !planComponentClusters(input.matte.alpha, roi.width, roi.height, 1, reach)) return;
  const source = { fill: 'match-ring' } as const;
  const removal = input.localRemovalScope?.(source);
  const limit = removal ? removal.limit : input.writeLimit?.(source);
  const matte = removal?.matte ?? (limit ? { ...input.matte, alpha: limitWriteAlpha(input.matte.alpha, limit) } : input.matte);
  const sameRoi = matte.roi.x === roi.x && matte.roi.y === roi.y && matte.roi.width === roi.width && matte.roi.height === roi.height;
  if (!sameRoi || (limit && limit.length !== matte.alpha.length) || !matte.alpha.some(Boolean)) return;
  if (blocksLocalPersonCandidate(input, source, matte, limit)) return;
  const excludedFrame = removalSourceExclusion(input);
  if (!excludedFrame) return;
  const fill = componentLocalFill(baseRaster, roi, matte.alpha, { excludedFrame, ...reach });
  if (!fill || signal?.aborted) return;
  // Large components: the passing other candidate that actually removes them (most left pixels changed, then most
  // grounded-mark coverage, then composite score), or no candidate. One that leaves them untouched never answers.
  const other = fill.left ? pickLeftDonor(baseRaster, roi, fill.left, rendered) : undefined;
  if (fill.left && !other) return;
  // A mixed patch never competes with (and so never outranks) a candidate that already removes every grounded mark.
  if (other && rendered.some(c => c.score.passedHardChecks && fullMarkCoverage(c.score))) return;
  const healMatte = fill.left ? { ...matte, alpha: matte.alpha.map((a, i) => fill.left![i] ? 0 : a) } : matte;
  const composited = await renderLayerSource(source, crop, healMatte, undefined, () => fill.crop, baseRaster, 'none');
  if (signal?.aborted) return;
  let alpha = limit ? composited.alpha.map((a, i) => limit[i] === 255 ? a : 0) : composited.alpha;
  const constrained = limit ? constrainMatteWrites(baseRaster, composited.raster, roi, alpha) : composited.raster;
  let raster = layer.blend ? applyLayerBlend(baseRaster, constrained, roi, alpha, layer.blend, limit) : constrained;
  let patch = composited.patch;
  let nativeReplay = composited.nativeReplay;
  let scoreMatte: ResolvedMatte = matte;
  if (fill.left && other) {
    const region = nearestLeftRegion(matte.alpha, fill.left, roi.width, roi.height);
    const data = raster.data.slice(), patchData = patch.data.slice();
    alpha = alpha.slice();
    for (let i = 0; i < region.length; i++) {
      if (!region[i]) continue;
      const f = ((roi.y + Math.floor(i / roi.width)) * baseRaster.width + roi.x + i % roi.width) * 4;
      for (let c = 0; c < 4; c++) {
        data[f + c] = other.raster.data[f + c]!;
        patchData[i * 4 + c] = other.crop.data[i * 4 + c]!;
      }
      alpha[i] = other.alpha[i]!;
    }
    raster = { ...raster, data };
    // No replay marker: Keep resamples this mixed patch, as it does for guided-patch fills.
    patch = Object.freeze({ width: roi.width, height: roi.height, roi: Object.freeze({ ...roi }), data: patchData });
    nativeReplay = undefined;
    scoreMatte = layerSourceVerificationMatte(other.proposal.source, matte, null);
  }
  const score = scoreLayerCandidate({
    kind: 'removal', before: baseRaster, after: raster, matte: scoreMatte,
    groundedMarkTargets: input.groundedMarkTargets, writeLimit: limit,
    personMask: input.personMask, targetsPerson: input.targetsPerson, userPermissionMask: input.userPermissionMask,
  });
  if (!score.passedHardChecks) return;
  return Object.freeze({
    proposal: Object.freeze({
      id: `${layer.id}:component-local`,
      label: CANDIDATE_LABELS[Math.min(input.proposals.length, CANDIDATE_LABELS.length - 1)]!,
      source, detail: 'none', sourceKind: describeSourceKind(source),
      rationale: `Heal ${fill.components} scattered specks in ${fill.clusters} clusters, each from its own clean surround.`
        + (other ? ` ${fill.leftComponents} larger mark(s) keep ${other.proposal.sourceKind}.` : ''),
    }),
    raster, crop: patch, alpha, nativeReplay, score,
    writeScope: { matte, limit },
  });
}

// ── 6. Physical ranking and finalists ────────────────────────────────────
/**
 * Candidates competed in beside the proposals (component-local, guided patch, structural and smooth recoveries) each
 * take the first label no proposal holds (rendered or refused) and no earlier extra took. With all four taken, the
 * weakest unpinned candidate (failing hard checks first, then lowest composite score, then latest) leaves the list and
 * frees its label. Returns null when every candidate already has a label of its own.
 */
export function uniqueCandidateLabels(
  rendered: readonly RenderedLayerCandidate[], proposals: readonly ProposedLayerCandidate[],
  refused: readonly RefusedLayerCandidate[], pinned: ReadonlySet<RenderedLayerCandidate>,
): Readonly<{ kept: readonly RenderedLayerCandidate[]; labels: ReadonlyMap<RenderedLayerCandidate, CandidateLabel> }> | null {
  const proposalIds = new Set(proposals.map(p => p.id));
  const isExtra = (c: RenderedLayerCandidate) => !proposalIds.has(c.proposal.id);
  const labels = new Map<RenderedLayerCandidate, CandidateLabel>();
  for (const c of rendered) if (!isExtra(c)) labels.set(c, c.proposal.label);
  const kept = [...rendered];
  const weakness = (c: RenderedLayerCandidate) => (c.score.passedHardChecks ? 0 : 1);
  for (const extra of rendered.filter(isExtra)) {
    const taken = new Set<string>([...refused.map(r => r.proposal.label), ...labels.values()]);
    let label = CANDIDATE_LABELS.find(l => !taken.has(l));
    if (!label) {
      const pool = kept.filter(c => !pinned.has(c) && (c === extra || labels.has(c)));
      let weakest = undefined as RenderedLayerCandidate | undefined;
      for (const c of pool) {
        if (!weakest || weakness(c) > weakness(weakest)
          || (weakness(c) === weakness(weakest) && c.score.compositeScore <= weakest.score.compositeScore)) weakest = c;
      }
      if (!weakest) continue;
      kept.splice(kept.indexOf(weakest), 1);
      if (weakest === extra) continue;
      label = labels.get(weakest)!;
      labels.delete(weakest);
    }
    labels.set(extra, label);
  }
  const changed = kept.length !== rendered.length || kept.some(c => labels.has(c) && labels.get(c) !== c.proposal.label);
  return changed ? Object.freeze({ kept: Object.freeze(kept), labels }) : null;
}

interface PhysicalCandidate {
  readonly candidate: RenderedLayerCandidate;
  readonly penalty: number;
  readonly axes: readonly number[];
  readonly outerInkResidualPixels: number;
}

const MAX_CHALLENGER_INK_FRACTION_EXCESS = 0.02;

function rankPhysicalCandidates(input: RunLayerCompetitionInput, candidates: readonly RenderedLayerCandidate[],
  kind: CandidateCompetitionKind, noiseFloor: number, qualityMatte?: ResolvedMatte,
) {
  const { baseRaster } = input;
  const matte = qualityMatte ?? input.matte;
  const witnesses = traceBoundaryFlux(baseRaster, matte);
  const outerInkTrace = kind === 'removal' ? traceOuterMarkInk(baseRaster, matte) : null;
  const outerInkByCandidate = new Map<RenderedLayerCandidate, OuterMarkInkMeasurement>();
  if (outerInkTrace) {
    for (const candidate of candidates) {
      outerInkByCandidate.set(candidate, measureOuterMarkInk(baseRaster, candidate.raster, matte, outerInkTrace));
    }
  }
  const basePenalty = (candidate: RenderedLayerCandidate) =>
    (candidate.score.compositeScore > 0 ? 1 / candidate.score.compositeScore - 1 : Number.POSITIVE_INFINITY)
    + (outerInkByCandidate.get(candidate)?.penalty ?? 0);
  const byMeasured = [...candidates].sort((a, b) => {
    const diff = basePenalty(a) - basePenalty(b);
    return diff !== 0 ? diff : b.score.compositeScore - a.score.compositeScore;
  });
  const insertion = 'asset' in input.layer.source;
  const baseline = insertion ? candidates[0] : byMeasured[0];
  const baselineOuterInk = baseline ? outerInkByCandidate.get(baseline) : undefined;
  const baselineFlux = baseline && measureBoundaryFlux(baseline.raster, witnesses, noiseFloor);
  const ranked = candidates.map(candidate => {
    const { score } = candidate;
    const outerInk = outerInkByCandidate.get(candidate);
    const outerInkPenalty = outerInk?.penalty ?? 0;
    const flux = candidate === baseline && baselineFlux ? baselineFlux
      : measureBoundaryFlux(candidate.raster, witnesses, noiseFloor);
    const seam = insertion
      ? measureSeamDiscontinuity(baseRaster, candidate.raster, matte, noiseFloor)
      : score.seam;
    const ring = score.ringMatch;
    const seamExcess = Math.max(seam.boundaryExcess?.mean ?? seam.meanAddedStep, ring?.unchangedRingExcess ?? 0);
    // Do not let boundary flux override a clean draft with one that preserves mark ink, or when
    // the immediate matte collar itself sits on unmasked mark ink.
    const fluxBlockedByInk = outerInkTrace !== null && (
      outerInkTrace.ringContamination >= RING_CONTAMINATION_FLUX_CEILING
      || (outerInk?.fraction ?? 0) > (baselineOuterInk?.fraction ?? 0) + MAX_CHALLENGER_INK_FRACTION_EXCESS
    );
    const corroborated = !fluxBlockedByInk && baselineFlux && flux.penalty < baselineFlux.penalty
      && corroboratesBoundaryFlux(witnesses, baselineFlux, flux);
    // Only removal is expected to reconstruct interrupted structure. A graphic can legitimately introduce an edge.
    // Uncorroborated challengers cannot undercut baseline flux, but still pay their own worse flux so broken edges stay visible.
    const useFlux = kind === 'removal' && baselineFlux && (candidate === baseline || corroborated);
    const fluxPenalty = kind !== 'removal' || !baselineFlux ? 0
      : useFlux ? flux.penalty : Math.max(baselineFlux.penalty, flux.penalty);
    const fluxAxis = kind === 'removal' && baselineFlux ? flux.penalty : 0;
    const speckle = score.speckle.meanSpeckleExcess ?? Math.max(0, score.speckle.meanAddedSpeckle - noiseFloor);
    const ink = ring?.residualInkChroma;
    const axes = insertion ? [seamExcess] : [
      fluxAxis, outerInkPenalty, seamExcess, Math.max(0, seam.p95AddedStep - noiseFloor), speckle,
      ...(ring ? [ring.colorOffset, ring.gradientRatioError, ring.chromaResidual,
        ink ? ink.residualPixels / ink.sourcePixels : 0] : []),
      ...(score.recolor ? [score.recolor.medianTargetDeltaE, score.recolor.targetChromaError,
        score.recolor.rimHaloFraction, 1 - score.recolor.coverageFraction] : []),
      ...(score.composite ? [score.composite.excessShiftFraction, 1 - score.composite.contactGradientScore] : []),
    ];
    const penalty = insertion ? seamExcess / 14 : basePenalty(candidate) + fluxPenalty;
    return {
      candidate, penalty, axes, outerInkResidualPixels: outerInk?.residualPixels ?? 0,
    } satisfies PhysicalCandidate;
  }).sort((a, b) => a.penalty - b.penalty);
  return { ranked, witnesses: witnesses.length };
}

function leadsOnEveryAxis(leader: PhysicalCandidate, challenger: PhysicalCandidate): boolean {
  const { score } = leader.candidate;
  if (score.targetCoverage?.some(target => target.changedPixels < target.admittedPixels)
    || score.ringMatch?.residualInkChroma?.residualPixels || leader.outerInkResidualPixels > 0
    || leader.penalty >= challenger.penalty
    || leader.penalty > 0.75 * challenger.penalty || leader.axes.length !== challenger.axes.length) return false;
  return leader.axes.every((axis, i) => axis === 0 || axis <= 0.75 * challenger.axes[i]!);
}

const inkPixels = (entry: PhysicalCandidate) =>
  (entry.candidate.score.ringMatch?.residualInkChroma?.residualPixels ?? 0) + entry.outerInkResidualPixels;

/** Proposal kinds whose fill inside the hole never reads the hole, so a decoy hole can rehearse them. */
const REHEARSABLE_KINDS: ReadonlySet<string> = new Set(['inpaint:donor', 'inpaint:lama', 'fill:match-ring']);

/** Rehearsal renders per tie: two finalists on two windows. */
const REHEARSAL_MAX_RENDERS = 4;

function rehearsable(input: RunLayerCompetitionInput, candidate: RenderedLayerCandidate): boolean {
  const { proposal } = candidate;
  const scoringDetail = proposal.sourceKind === 'fill:match-ring' && proposal.detail === 'match-grain' ? 'none' : proposal.detail;
  return REHEARSABLE_KINDS.has(proposal.sourceKind) && scoringDetail === 'none' && !candidate.preserveCoverage
    && input.proposals.some(entry => entry.id === proposal.id && entry.source === proposal.source);
}

/**
 * Breaks a removal signal tie at $0 by rehearsal (`finalistRehearsal.ts`): the finalists' hole is cut into up to two
 * clean windows of the same surface on a decoy raster, each finalist's own Source fills them, and the fills are scored
 * against the real pixels. Undecided (`null`) for any finalist that is not a donor, LaMa or match-ring proposal, with no
 * stage, fewer than two windows, a Source refusal or a dropped connection (never recorded as a candidate refusal), or
 * mixed errors. Any other error is thrown.
 */
async function rehearseRemovalFinalists(
  input: RunLayerCompetitionInput, leader: PhysicalCandidate, challenger: PhysicalCandidate, model: RemovalSurroundModel,
): Promise<FinalistRehearsalResult | 'aborted' | null> {
  const started = Date.now();
  const finalists = [leader.candidate, challenger.candidate] as const;
  let sourceCalls = 0;
  const report = (outcome: FinalistRehearsalEvent['outcome'], extra: Partial<FinalistRehearsalEvent> = {}) => reportFinalistRehearsal({
    route: input.deferRanking ? 'defer' : 'rank', leaderKind: finalists[0].proposal.sourceKind,
    challengerKind: finalists[1].proposal.sourceKind, outcome, native: finalists.some(f => f.nativeRoi !== undefined),
    targetRingMeanRgb: model.ringMeanRgb, sourceCalls, ms: Date.now() - started, ...extra,
  });
  const [lm, cm] = finalists.map(f => f.writeScope.matte);
  const { stage } = input;
  if (!stage || !finalists.every(f => rehearsable(input, f)) || lm!.alpha.length !== cm!.alpha.length
    || lm!.roi.x !== cm!.roi.x || lm!.roi.y !== cm!.roi.y || lm!.roi.width !== cm!.roi.width || lm!.roi.height !== cm!.roi.height) {
    report('ineligible');
    return null;
  }
  const { roi } = lm!;
  const hole = lm!.alpha.map((value, i) => Math.max(value, cm!.alpha[i]!));
  const scored = lm!.alpha.map((value, i) => Math.min(value, cm!.alpha[i]!));
  const ring = lm!.band.map((value, i) => Math.max(value, cm!.band[i]!));
  const { windows } = selectRehearsalWindows({
    raster: input.baseRaster, roi, alpha: hole, band: ring,
    targets: [{ roi: input.matte.roi, alpha: input.matte.alpha }, { roi, alpha: hole }],
    ringMeanRgb: model.ringMeanRgb, bandGradMed: model.bandGradMed, bandPx: DEFAULT_MATTE_BAND_PX,
    groundedBoxes: input.groundedMarkTargets?.map(target => target.roi), personMask: input.personMask,
    userPermissionMask: input.userPermissionMask,
  });
  if (windows.length < 2 || !scored.some(Boolean)) {
    report('no-windows', { windows });
    return null;
  }
  const decoy = buildRehearsalDecoy(input.baseRaster, [
    { roi: input.matte.roi, alpha: input.matte.alpha }, { roi, alpha: hole }, ...windows.map(w => ({ roi: w.roi, alpha: hole })),
  ]);
  const decoyStage = { ...stage, raster: decoy, recolorTarget: null };
  const competitionSource = input.runSource.forCompetition?.(input.signal) ?? input.runSource;
  const runSource: RunSourceFn = (source, crop, alpha, band, sourceStage) => {
    sourceCalls++;
    return competitionSource(source, crop, alpha, band, sourceStage, input.signal);
  };
  const advertised = input.sandboxConcurrency ?? 1;
  const capacity = input.baseRaster.width * input.baseRaster.height <= GENERAL_IMAGE_LIMITS.maxPixels
    && Number.isSafeInteger(advertised) && advertised > 0 ? Math.min(advertised, GENERAL_IMAGE_LAYER_SOURCE_CONCURRENCY) : 1;
  const jobs = finalists.flatMap((finalist, f) => windows.map((window, w) => ({ finalist, f, window, w })))
    .slice(0, REHEARSAL_MAX_RENDERS);
  const errors = [windows.map(() => NaN), windows.map(() => NaN)] as [number[], number[]];
  let next = 0, unavailable = false, failure = null as { error: unknown } | null;
  const work = async () => {
    while (next < jobs.length && !unavailable && !failure && !input.signal?.aborted) {
      const { finalist, f, window, w } = jobs[next++]!;
      const { writeScope: _scope, grounding: _grounding, silhouetteProtection: _protection, ...matte } = finalist.writeScope.matte;
      const shifted: ResolvedMatte = { ...matte, roi: window.roi };
      try {
        const composited = await renderLayerSource(finalist.proposal.source, sliceCrop(decoy, window.roi), shifted, decoyStage,
          runSource, decoy, 'none');
        errors[f]![w] = rehearsalTruthError(composited.raster, input.baseRaster, window.roi, scored);
      } catch (error) {
        if (error instanceof SourceUnavailableError || error instanceof GeneralImageLayerSourceTransportError) unavailable = true;
        else failure = { error };
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(capacity, jobs.length) }, work));
  if (input.signal?.aborted) {
    report('aborted', { windows });
    return 'aborted';
  }
  if (failure) throw failure.error;
  if (unavailable) {
    report('unavailable', { windows });
    return null;
  }
  const decision = decideRehearsal(errors[0], errors[1]);
  // The ink guard of the signal decision stays: a challenger keeping more residual mark ink never wins.
  const outcome = decision === 'challenger' && inkPixels(challenger) > inkPixels(leader) ? null : decision;
  report(outcome ?? 'undecided', { windows, errors });
  if (!outcome) return null;
  const mean = (values: readonly number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  return Object.freeze({ winner: outcome, windows: windows.length, errors: Object.freeze([mean(errors[0]), mean(errors[1])] as const) });
}

/**
 * Contested removal finalists are first decided at $0 from removal draft signals, so the same inputs keep the same
 * draft without a model call. The challenger replaces the measured leader only when `compareRemovalDrafts` prefers it
 * and it keeps no more residual mark ink than the leader. A signal tie is rehearsed on decoy windows
 * (`rehearseRemovalFinalists`); only a tie the rehearsal cannot decide (`null`) goes on to the pairwise ranker.
 */
async function chooseRemovalFinalist(
  input: RunLayerCompetitionInput, leader: PhysicalCandidate, challenger: PhysicalCandidate, sigmaFlat: number | null,
): Promise<Readonly<{ winner: RenderedLayerCandidate; rehearsal?: FinalistRehearsalResult }> | 'aborted' | null> {
  const { baseRaster, matte } = input;
  const model = buildRemovalSurroundModel(baseRaster, matte);
  const sigma = sigmaFlat ?? 1;
  const measure = (entry: PhysicalCandidate) => measureRemovalDraftSignals(baseRaster, entry.candidate.raster, matte, model, sigma);
  const { challengerWins, decidedBy } = compareRemovalDrafts(measure(leader), measure(challenger));
  if (decidedBy === 'tie') {
    const rehearsal = await rehearseRemovalFinalists(input, leader, challenger, model);
    if (rehearsal === 'aborted' || rehearsal === null) return rehearsal;
    return { winner: rehearsal.winner === 'challenger' ? challenger.candidate : leader.candidate, rehearsal };
  }
  return { winner: challengerWins && inkPixels(challenger) <= inkPixels(leader) ? challenger.candidate : leader.candidate };
}

function finalistDisagreement(before: Raster, left: Raster, right: Raster, roi: PixelRect) {
  const histogram = new Uint32Array(256);
  let count = 0, peak = -1, x = roi.x, y = roi.y;
  for (let py = roi.y; py < roi.y + roi.height; py++) {
    for (let px = roi.x; px < roi.x + roi.width; px++) {
      const i = (py * before.width + px) * 4;
      const alphaDelta = Math.abs(left.data[i + 3]! - right.data[i + 3]!);
      const opacity = Math.min(left.data[i + 3]!, right.data[i + 3]!) / 255;
      let changed = before.data[i + 3] !== left.data[i + 3] || before.data[i + 3] !== right.data[i + 3];
      let max = alphaDelta, sum = alphaDelta;
      for (let c = 0; c < 3; c++) {
        changed ||= before.data[i + c] !== left.data[i + c] || before.data[i + c] !== right.data[i + c];
        const delta = opacity * Math.abs(left.data[i + c]! - right.data[i + c]!);
        max = Math.max(max, delta);
        sum += delta;
      }
      if (!changed) continue;
      histogram[Math.ceil(max)]!++;
      count++;
      if (sum > peak) { peak = sum; x = px; y = py; }
    }
  }
  const belowFour = histogram[0]! + histogram[1]! + histogram[2]! + histogram[3]!;
  return { x, y, nearIdentical: belowFour >= Math.ceil(0.95 * count) };
}

async function reviewFinalists(
  input: RunLayerCompetitionInput,
  leader: PhysicalCandidate,
  challenger: PhysicalCandidate,
  precomputedDisagreement?: Readonly<{ x: number; y: number; nearIdentical: boolean }>,
) {
  const rankCandidates = input.rankCandidates;
  if (!rankCandidates || !input.sharePreviews || leadsOnEveryAxis(leader, challenger)) return null;
  const disagreement = precomputedDisagreement
    ?? finalistDisagreement(input.baseRaster, leader.candidate.raster, challenger.candidate.raster, input.matte.roi);
  if (disagreement.nearIdentical) return null;
  let calls = 0;
  const ask = async (left: PhysicalCandidate, right: PhysicalCandidate) => {
    const finalists = [left, right].map(({ candidate: cand, penalty }, idx) => ({ label: CANDIDATE_LABELS[idx]!, cand, penalty }));
    const sheet = buildCandidateContactSheet({
      before: input.baseRaster, matte: input.matte, disagreementAt: disagreement,
      candidates: finalists.map(({ cand, label }) => ({ id: cand.proposal.id, label, raster: cand.raster })),
    });
    const summaries: CandidateRankSummary[] = finalists.map(({ cand, label, penalty }) => {
      const layer = { ...input.layer, source: cand.proposal.source };
      const swatch = input.recolorTarget === undefined ? requestedRecolorTarget(input.goal) : input.recolorTarget;
      const region = input.stage
        ? resolveProductReviewRegion(layer, input.stage.atlas, input.baseRaster, input.matte,
          input.intents ?? [{ layerId: layer.id, id: 'candidate-intent', say: input.intent }], input.goal, swatch)
        : null;
      return Object.freeze({
        label, candidateId: cand.proposal.id, sourceKind: cand.proposal.sourceKind,
        measuredScore: 1 / (1 + penalty), summary: cand.score.summary,
        ...(region ? { productFacts: measureProductReview(input.baseRaster, cand.raster, layer.id, region) } : {}),
      });
    });
    let decision: CandidateRankDecision | null = null;
    if (!input.signal?.aborted) {
      calls++;
      try {
        decision = await rankCandidates(Object.freeze({
          layerId: input.layer.id, intent: input.intent, contactSheet: sheet.sheet, cropNormRect: sheet.cropNormRect,
          candidates: Object.freeze(comparableProductFacts(summaries)), pairwise: true,
        }));
      } catch {
        // A declined or failed comparison leaves the physical leader in place.
      }
    }
    return { sheet, decision };
  };

  const first = await ask(leader, challenger);
  const decision = first.decision;
  const fallback = { winner: leader.candidate, decision: null, sheet: first.sheet };
  if (decision?.ranking.length !== 2 || decision.ranking[0] !== decision.winner) return { ...fallback, calls };
  if (decision.winner === 'A' && decision.ranking[1] === 'B') return { ...fallback, decision, calls };
  if (decision.winner !== 'B' || decision.ranking[1] !== 'A' || input.signal?.aborted) return { ...fallback, calls };
  const swapped = await ask(challenger, leader);
  if (swapped.decision?.winner !== 'A' || swapped.decision.ranking.length !== 2
    || swapped.decision.ranking[0] !== 'A' || swapped.decision.ranking[1] !== 'B') return { ...fallback, calls };
  // Keep the returned labels bound to the first sheet. A rejection also needs agreement in both orders.
  const { rejected, ...confirmed } = decision;
  return { winner: challenger.candidate, sheet: first.sheet, calls,
    decision: { ...confirmed, ...(rejected?.includes('A') && swapped.decision.rejected?.includes('B') ? { rejected: ['A' as const] } : {}) } };
}

// ── 7. Run competition ───────────────────────────────────────────────────
/**
 * Scores on-device Sources for one patch layer through the pixel-lock composite. Distinct passing
 * finalists can be compared in both orders; removal finalists reach that comparison only on a signal tie
 * in `chooseRemovalFinalist`.
 * Witnessed structural fills are evaluated locally.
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
  const grainFinishes = new Map<RenderedLayerCandidate, () => RenderedLayerCandidate>();
  let flatDeclined = false;
  const rgbCrop = sliceCrop(input.baseRaster, input.matte.roi);
  const bevelAlpha = kind === 'removal' && input.matte.edge === 'open'
    ? detectOpenBevelRim(rgbCrop, input.matte.alpha, input.matte.band)
    : null;
  const bevelQualityMatte: ResolvedMatte | undefined = bevelAlpha
    ? {
        ...input.matte,
        alpha: bevelAlpha,
        band: computeRing(bevelAlpha, rgbCrop.width, rgbCrop.height, DEFAULT_MATTE_BAND_PX),
      }
    : undefined;
  const makeCandidate = (
    result: CompletedCandidateRender, proposal = result.proposal, composite = result.composited, boundedFill = false,
  ): RenderedLayerCandidate => {
    const { matte, limit, localRemoval, targetLab } = result;
    const constrained = !boundedFill && (limit || localRemoval)
      ? constrainMatteWrites(input.baseRaster, composite.raster, input.matte.roi, limit, localRemoval)
      : composite.raster;
    const raster = input.layer.blend && !composite.nativeRoi
      ? applyLayerBlend(input.baseRaster, constrained, matte.roi, limitWriteAlpha(matte.alpha, composite.alpha), input.layer.blend, limit)
      : constrained;
    return Object.freeze({
      proposal,
      raster,
      crop: composite.patch,
      alpha: composite.alpha,
      nativeReplay: composite.nativeReplay,
      nativeRoi: composite.nativeRoi,
      writeScope: { matte, limit },
      ...(boundedFill ? { preserveCoverage: true as const } : {}),
      score: scoreLayerCandidate({
        kind: 'asset' in proposal.source ? 'cutout' : kind,
        before: input.baseRaster,
        after: raster,
        matte: layerSourceVerificationMatte(proposal.source, matte, swatch),
        ...(bevelQualityMatte && !boundedFill ? { qualityMatte: bevelQualityMatte } : {}),
        groundedMarkTargets: input.groundedMarkTargets,
        writeLimit: limit,
        targetRgb: recolorReviewTarget(proposal.source, swatch),
        targetLab,
        personMask: input.personMask,
        targetsPerson: input.targetsPerson,
        userPermissionMask: input.userPermissionMask,
      }),
    });
  };
  const structuralFill = async (winner: RenderedLayerCandidate | undefined) => {
    const seam = await competeStructuralFill(input, rgbCrop, winner, 'continue-seam');
    const rail = await competeStructuralFill(input, rgbCrop, seam ?? winner, 'extrude-rail');
    return rail ?? seam;
  };
  let probedBaseline = null as { render: CompletedCandidateRender; candidate: RenderedLayerCandidate } | null;
  let fastPathTaken = false;
  const witness = input.cornerRepairWitness;
  const results = await renderCompetingSources(input, rgbCrop, swatch,
    witness && 'op' in input.layer.source && input.layer.source.op === 'remove-corner-mark'
      ? async render => {
          const candidate = makeCandidate(render);
          probedBaseline = { render, candidate };
          if (!acceptsCornerBaseline(input, candidate, witness.box, bevelQualityMatte ?? input.matte)) return false;
          // A viable continuation still needs the normal removal ranking and recovery path.
          fastPathTaken = !(await structuralFill(candidate));
          return fastPathTaken;
        }
      : undefined);
  if (input.signal?.aborted) return null;
  const phaseConflict = kind === 'removal' && results.some(result =>
    'refused' in result && result.refused.sourceKind === 'inpaint:donor'
    && result.refused.reason === GENERAL_IMAGE_DONOR_PHASE_REFUSAL);
  // A dropped connection is rethrown when no candidate rendered, or when no candidate's source call was answered
  // beyond this process: an in-process fill rendering beside dropped workers is an outage, not a winner.
  let interrupted = null as GeneralImageLayerSourceTransportError | null;
  for (const result of results) if ('refused' in result) interrupted ??= result.interrupted ?? null;
  if (interrupted && !results.some(result => 'error' in result)
    && (!results.some(result => 'composited' in result) || !results.some(result => 'workerAnswered' in result))) {
    throw interrupted;
  }
  for (const result of results) {
    if (input.signal?.aborted) return null;
    if ('error' in result) throw result.error;
    if ('refused' in result) {
      refused.push(result.refused);
      continue;
    }
    let { proposal, composited } = result;
    const { limit } = result;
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
    const deferGrain = proposal.sourceKind === 'fill:match-ring' && proposal.detail === 'match-grain';
    const candidate = probedBaseline?.render === result ? probedBaseline.candidate
      : makeCandidate(result, deferGrain ? Object.freeze({ ...proposal, detail: 'none' }) : proposal, composited, boundedFill);
    const finish = composited.withMatchedGrain;
    if (deferGrain && finish && candidate.score.passedHardChecks) {
      let finished: RenderedLayerCandidate | undefined;
      grainFinishes.set(candidate, () => {
        if (finished) return finished;
        const grained = makeCandidate(result, proposal, finish(), boundedFill);
        finished = grained.score.passedHardChecks ? grained : candidate;
        return finished;
      });
    }
    rendered.push(candidate);
  }

  // A donor phase refusal limits every fill to verified flat surfaces, so no synthesis competes there.
  if (kind === 'removal' && !fastPathTaken && !phaseConflict) {
    const local = await competeComponentLocalFill(input, rgbCrop, rendered);
    if (input.signal?.aborted) return null;
    if (local) rendered.push(local);
    const guided = competeGuidedPatch(input, rendered, bevelQualityMatte);
    if (guided) rendered.push(guided);
  }

  const passing = rendered.filter(c => c.score.passedHardChecks);
  const pool = passing.length > 0 ? passing : rendered;

  const sigmaFlat = fastPathTaken ? null : computePhotoPhysicsProfile(input.baseRaster).sigmaFlat;
  const physical = fastPathTaken ? { ranked: [], witnesses: 0 }
    : rankPhysicalCandidates(input, pool, kind, sigmaFlat ?? 0, bevelQualityMatte);
  const finalists: PhysicalCandidate[] = [];
  // Deduplicate after scoring, so every candidate is measured and a duplicate cannot crowd out a challenger.
  for (const entry of physical.ranked) {
    if (finalists.some(other => rastersIdenticalInRoi(other.candidate.raster, entry.candidate.raster, input.matte.roi))) continue;
    finalists.push(entry);
    if (finalists.length === 2) break;
  }
  const [leader, challenger] = finalists;
  let winner = fastPathTaken ? rendered[0] : leader?.candidate;
  let structuralWinner = false;

  if (kind === 'removal' && !fastPathTaken) {
    const continuation = await structuralFill(winner);
    if (input.signal?.aborted) return null;
    const recovery = continuation ?? (!winner?.score.passedHardChecks && input.smoothSurface
      ? await recoverSmoothSurface(input, rgbCrop, flatDeclined) : undefined);
    if (input.signal?.aborted) return null;
    if (recovery) {
      winner = recovery;
      structuralWinner = true;
      if (rendered.length === CANDIDATE_LABELS.length) rendered.pop();
      rendered.push(recovery);
    }
  }
  const pinned = new Set([winner, leader?.candidate, challenger?.candidate]
    .filter((c): c is RenderedLayerCandidate => c !== undefined));
  const unique = uniqueCandidateLabels(rendered, input.proposals, refused, pinned);
  const relabelled = new Map<RenderedLayerCandidate, RenderedLayerCandidate>();
  const withLabel = (candidate: RenderedLayerCandidate, key: RenderedLayerCandidate) => {
    const label = unique?.labels.get(key);
    if (!label || label === candidate.proposal.label) return candidate;
    let out = relabelled.get(candidate);
    if (!out) {
      out = Object.freeze({ ...candidate, proposal: Object.freeze({ ...candidate.proposal, label }) });
      relabelled.set(candidate, out);
    }
    return out;
  };
  const frozenCandidates = Object.freeze(unique ? unique.kept.map(c => withLabel(c, c)) : rendered);
  const frozenRefused = Object.freeze(refused);
  const buildResult = (
    chosenWinner: RenderedLayerCandidate,
    finalReview: Awaited<ReturnType<typeof reviewFinalists>> | null,
    pendingFinalists?: LayerCompetitionFinalists,
    rehearsal?: FinalistRehearsalResult,
  ): LayerCompetitionResult => {
    const shownWinner = withLabel(chosenWinner, chosenWinner);
    const winner = withLabel(grainFinishes.get(chosenWinner)?.() ?? chosenWinner, chosenWinner);
    return Object.freeze({
      layerId: input.layer.id,
      kind,
      fastPathTaken,
      winner,
      candidates: winner === shownWinner ? frozenCandidates
        : Object.freeze(frozenCandidates.map(candidate => candidate === shownWinner ? winner : candidate)),
      refused: frozenRefused,
      usedReviewer: finalReview?.decision != null,
      reviewerCalls: finalReview?.calls ?? 0,
      contactSheet: finalReview?.sheet ?? null,
      rankDecision: finalReview?.decision ?? null,
      boundaryFluxWitnesses: physical.witnesses,
      ...(pendingFinalists ? { finalists: pendingFinalists } : {}),
      ...(rehearsal ? { finalistRehearsal: rehearsal } : {}),
    });
  };

  const canRank = !structuralWinner && Boolean(leader?.candidate.score.passedHardChecks && challenger)
    && input.sharePreviews && !leadsOnEveryAxis(leader!, challenger!);
  const disagreement = canRank
    ? finalistDisagreement(input.baseRaster, leader!.candidate.raster, challenger!.candidate.raster, input.matte.roi)
    : null;
  const contested = disagreement !== null && !disagreement.nearIdentical;

  const signalWinner = contested && leader && challenger && kind === 'removal' && (input.rankCandidates || input.deferRanking)
    ? await chooseRemovalFinalist(input, leader, challenger, sigmaFlat) : null;
  if (signalWinner === 'aborted') return null;
  if (signalWinner) return buildResult(signalWinner.winner, null, undefined, signalWinner.rehearsal);

  if (contested && leader && challenger) {
    const rank = async (
      rankCandidates: CandidateRankerFn,
      signal?: AbortSignal,
    ): Promise<LayerCompetitionResult | null> => {
      const rankSignal = signal ?? input.signal;
      if (rankSignal?.aborted) return null;
      const finalReview = await reviewFinalists(
        { ...input, rankCandidates, signal: rankSignal },
        leader,
        challenger,
        disagreement,
      );
      if (rankSignal?.aborted) return null;
      const rankedWinner = finalReview ? finalReview.winner : winner;
      if (!rankedWinner) return null;
      return buildResult(rankedWinner, finalReview);
    };

    if (input.deferRanking) {
      if (!winner) return null;
      return buildResult(winner, null, Object.freeze({
        leader: leader.candidate,
        challenger: challenger.candidate,
        matte: input.matte,
        rank,
      }));
    }

    if (input.rankCandidates) {
      return rank(input.rankCandidates, input.signal);
    }
  }

  if (input.signal?.aborted) return null;
  if (!winner) return null;
  return buildResult(winner, null);
}

/**
 * Runs deferred order-balanced pairwise ranking on contested finalists produced by `runLayerCompetition({ deferRanking: true })`.
 * Returns the original result unchanged when no contested finalists are pending.
 */
export async function rankLayerCompetitionFinalists(
  result: LayerCompetitionResult,
  rankCandidates: CandidateRankerFn,
  signal?: AbortSignal,
): Promise<LayerCompetitionResult | null> {
  if (signal?.aborted) return null;
  if (!result.finalists) return result;
  return result.finalists.rank(rankCandidates, signal);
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
