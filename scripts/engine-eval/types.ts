import type { GeneralImagePreview, GeneralImagePublication, GeneralImageRoundTrajectory, PaidRescueOperand, PaidRescueTraceEvent } from '@/lib/automation/generalImage/types';
import type { GeneralImageUpstreamFailureReason } from '@/lib/automation/generalImage/types';
import type { PartAtlasPartMeta, ReframeSpec } from '@/lib/automation/generalImage/layerProgramTypes';
import type { EvalFollowupDelta, EvalMeasure, EvalMeasureResult } from './measures';

export interface EvalBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface EvalCropBox extends EvalBox {
  readonly label: string;
}

export interface PreservationCropLocation {
  readonly label: string;
  readonly source: EvalBox;
  readonly result: EvalBox;
}

export type EvalApprovedArea =
  | 'engine-finds-it'
  | Readonly<{
      readonly kind: 'boxes';
      readonly boxes: readonly EvalBox[];
    }>;

export interface EvalRubricCheck {
  readonly id: string;
  readonly check: string;
}

export const EVAL_TASK_SETS = ['hard', 'everyday', 'ladder', 'followup'] as const;
export type EvalTaskSet = typeof EVAL_TASK_SETS[number];
export type EvalTaskSplit = 'dev' | 'heldout';
export type EvalSplitSelection = EvalTaskSplit | 'all';

export interface EvalFollowupFixture {
  readonly resultPath: string;
  readonly sha256: string;
  readonly originalGoal: string;
  readonly primaryMeasure: string;
}

export interface EvalTaskDefinition {
  readonly id: string;
  readonly status: 'frontier' | 'quarantined';
  readonly quarantineReason?: string;
  readonly category: 'composite' | 'overlay-text' | 'old-badge' | 'upscale' | 'color-variant'
    | 'background' | 'framing' | 'exposure' | 'straighten' | 'catalogue' | 'mark-removal';
  readonly set?: EvalTaskSet;
  readonly split?: EvalTaskSplit;
  readonly difficulty?: 'easy' | 'medium' | 'hard';
  readonly measures?: readonly EvalMeasure[];
  readonly followup?: EvalFollowupFixture;
  readonly photoPaths: readonly string[];
  /** Optional local reference photos attached and disclosed to the image service (ADR 0164). */
  readonly referencePhotoPaths?: readonly string[];
  readonly prompt: string;
  readonly approvedArea: EvalApprovedArea;
  /** Target area used to measure outside-target pixel deltas when approvedArea is "engine-finds-it". */
  readonly evaluationTargetBoxes?: readonly EvalBox[];
  readonly cropBoxes: readonly EvalCropBox[];
  /** Native source rectangles for close inspection by the bench judge. */
  readonly preservationCrops?: readonly EvalCropBox[];
  readonly paidCallCap: number;
  readonly rubric: readonly EvalRubricCheck[];
  readonly notes?: string;
}

export interface EvalTaskFile {
  readonly version: 1;
  readonly defaultPhotoRoot: string;
  readonly tasks: readonly EvalTaskDefinition[];
}

export interface BudgetLedgerEntry {
  readonly callId: string;
  readonly taskRunId: string;
  readonly kind: 'image-edit' | 'image-variants' | 'judge';
  readonly callWeight?: number;
  readonly holdMicros: number;
  readonly settledMicros: number | null;
  readonly status: 'held' | 'settled' | 'fail-closed' | 'released';
  readonly startedAt: string;
  readonly finishedAt: string | null;
  readonly note?: string;
}

export interface BudgetLedgerSnapshot {
  readonly budgetMicros: number;
  readonly settledMicros: number;
  readonly heldMicros: number;
  readonly entries: readonly BudgetLedgerEntry[];
}

export interface RecordedModelUsage {
  readonly inputTokens: number;
  readonly outputTokens: number;
  readonly cachedInputTokens: number;
  readonly cacheWriteTokens: number;
  readonly estimatedCostMicros: number;
}

export interface RecordedProviderUsageSummary extends RecordedModelUsage {
  readonly turns: number;
}

export interface RecordedPlannerTurn {
  readonly proposalDiagnostics?: readonly import('@/lib/automation/generalImage/proposalDiagnostic').GeneralImageProposalDiagnostic[];
  readonly proposalDiagnostic?: import('@/lib/automation/generalImage/proposalDiagnostic').GeneralImageProposalDiagnostic;
  readonly turnIndex: number;
  readonly role: 'planner' | 'critic';
  readonly route: string;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly provider?: string | null;
  readonly model: string | null;
  readonly usage?: RecordedModelUsage | null;
  readonly proposalKind: string | null;
  readonly layerProgramMode?: 'plan' | 'review' | 'repair' | 'diff' | 'point';
  readonly layerProgramFile?: string;
  readonly layerProgramRank?: Readonly<{
    winner: string;
    ranking: readonly string[];
    reason: string;
    candidateLabels: readonly string[];
    instructions: string | null;
  }>;
  readonly startingProgram?: Readonly<{
    templateId: string;
    name: string;
    matchScore: number;
  }>;
  readonly typedPlan?: true;
  readonly boundedVerification?: true;
  readonly operations?: readonly string[];
  readonly explanation: string | null;
  readonly summary: string | null;
  readonly prompt: string | null;
  readonly program: string | null;
  readonly verificationChecks?: readonly import('@/lib/automation/generalImage/boundedVerification').GeneralImageVerificationCheck[];
  readonly reviewedCandidateIds?: readonly string[];
  readonly criticCropViews?: readonly Readonly<{
    assetId: string;
    role: GeneralImagePreview['role'];
    crop: NonNullable<GeneralImagePreview['crop']>;
  }>[];
  readonly verdict: string | null;
  readonly issues: readonly string[];
  readonly metRequirementIds: readonly string[];
  readonly unmetRequirementIds: readonly string[];
  readonly targetRegionId: string | null;
  readonly maskAssetId: string | null;
  readonly inspectViewsCount: number;
  readonly branchCheck?: Readonly<{ requiredPairs: number; observedPairs: number; confidence: 'low' | 'medium' | 'high' | null }>;
  readonly error: string | null;
}

export interface RecordedRegionItem {
  readonly id: string;
  readonly coverage: number;
  readonly score: number | null;
  readonly scoreKind: string | null;
  readonly bounds: EvalBox;
  readonly maskFile: string | null;
}

export interface RecordedRegionCall {
  readonly callIndex: number;
  readonly kind: 'region' | 'region-chain';
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly operation: unknown;
  readonly outcome: unknown;
  readonly regions: readonly RecordedRegionItem[];
  readonly error: string | null;
}

export interface RecordedExperimentCall {
  readonly callIndex: number;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly targetRegionId: string | null;
  readonly maskRegionIds: readonly string[];
  readonly program: string;
  readonly startFrom?: 'source' | 'REPAIR' | 'previous-candidate';
  readonly hasLocalRepairInput?: boolean;
  readonly localRepairParentKind?: string | null;
  readonly repairScope?: string | null;
  readonly openFindingBoxesCount?: number;
  readonly outcomeKind: string | null;
  readonly summary: string | null;
  readonly measurements: Readonly<Record<string, number>> | null;
  readonly error: string | null;
}

export type RecordedImagePricingBasis = 'reported' | 'estimated' | 'not-billed' | 'not-sent' | 'fail-closed';

export interface RecordedImageEditCall {
  readonly callIndex: number;
  readonly kind: 'image-edit' | 'image-variants';
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly budgetWaitMs?: number;
  readonly prompt: string;
  readonly hasMask: boolean;
  readonly maskOrigin: string | null;
  readonly targetRegionId: string | null;
  readonly targetRects: readonly EvalBox[] | null;
  readonly hasReference: boolean;
  readonly approvedReferenceDigests?: readonly string[] | null;
  readonly hasWorkingInput: boolean;
  readonly hasRepairInput: boolean;
  readonly reservedMicros: number;
  readonly chargedMicros: number | null;
  readonly costStatus: string | null;
  readonly usageStatus?: string | null;
  readonly pricingBasis?: RecordedImagePricingBasis | null;
  readonly pricingDetails?: string;
  readonly usage: unknown;
  readonly summary: string | null;
  readonly measurements: Readonly<Record<string, number>> | null;
  readonly localCritic: unknown;
  readonly blockedByBench: string | null;
  readonly upstreamFailure?: GeneralImageUpstreamFailureReason | null;
  readonly error: string | null;
}

export interface RecordedDeliveryGateCall {
  readonly callIndex: number;
  readonly startedAtMs: number;
  readonly durationMs: number;
  readonly pass: boolean | null;
  readonly failures: readonly string[];
  readonly notes: readonly string[];
  readonly metrics: unknown;
  readonly error: string | null;
}

export interface RecordedCandidate {
  readonly id: string;
  readonly file: string;
  readonly width: number;
  readonly height: number;
  readonly hardChecks: string;
  readonly review: string;
  readonly measuredRoute?: 'typed' | 'device-framing' | 'device-background';
  readonly reviewSummary: string | null;
  readonly deliveryGateNotes: readonly string[];
  readonly measurement: unknown;
  readonly verifiedFacts: unknown;
}

export interface PixelDiffMetrics {
  readonly totalPixels: number;
  readonly changedGt0: number;
  readonly changedGt2: number;
  readonly changedGt5: number;
  readonly changedGt15: number;
  readonly meanAbsDelta: number;
  readonly maxDelta: number;
  readonly pctGt0: number;
  readonly pctGt2: number;
  readonly pctGt5: number;
  readonly pctGt15: number;
}

export interface OutsideChangeReport {
  readonly basis: 'approved-boxes' | 'evaluation-target-boxes' | 'engine-region-mask' | 'whole-image';
  readonly wholeImage: PixelDiffMetrics;
  readonly insideTarget: PixelDiffMetrics | null;
  readonly outsideTarget: PixelDiffMetrics | null;
  readonly outsideEngineMask: PixelDiffMetrics | null;
}

export interface JudgeCheckVerdict {
  readonly id: string;
  readonly pass: boolean;
  readonly reason: string;
}

export interface JudgeResult {
  readonly provider?: 'codex-cli';
  readonly usageStatus?: 'subscription';
  /** Native rectangles passed to the judge transport, in attachment-pair order. */
  readonly sentPreservationCrops?: readonly PreservationCropLocation[];
  readonly model: string;
  readonly overallPass: boolean;
  readonly checks: readonly JudgeCheckVerdict[];
  readonly summary: string;
  readonly inputTokens: number | null;
  readonly outputTokens: number | null;
  readonly cachedInputTokens?: number | null;
  readonly settledMicros: number;
  readonly durationMs: number;
  readonly error: string | null;
  readonly candidateEvidence?: Readonly<{
    mode: 'development' | 'qualification';
    measures: readonly JudgeCheckVerdict[];
    gemini: CandidateJudgeCall | null;
    sol: CandidateJudgeCall | null;
  }>;
  readonly reusedFrom?: Readonly<{
    source: 'baseline' | 'repeat';
    runKey: string;
    imageHash: string;
  }>;
}

export interface CandidateJudgeCall {
  readonly model: string;
  readonly cacheHit: boolean;
  readonly durationMs: number;
  readonly usage: Pick<RecordedModelUsage, 'inputTokens' | 'outputTokens' | 'cachedInputTokens'> | null;
  readonly checks: readonly Readonly<{ id: string; label: 'pass' | 'fail' | 'uncertain'; reason: string }>[];
}

export interface RecordedLayerProgramLayer {
  readonly id: string;
  readonly section: 'pre' | 'post';
  readonly kind: 'adjust' | 'patch';
  readonly sourceKind: string | null;
  readonly sourceParams?: unknown;
  readonly adjustmentType: string | null;
  readonly detail: string | null;
}

export interface RecordedLayerProgramAttempt {
  readonly attemptId: string;
  readonly layerId: string;
  readonly rung: string;
  readonly sourceKind: string;
  readonly outcome: string;
  readonly reason?: string;
}

export interface RecordedLayerProgramSummary {
  readonly intentCount: number;
  readonly layers: readonly RecordedLayerProgramLayer[];
  readonly reframeKind: ReframeSpec['kind'] | null;
  readonly attempts: readonly RecordedLayerProgramAttempt[];
}

export interface RecordedLayerProgramDoubt {
  readonly layerId: string;
  readonly primitive: string;
  readonly about: string;
  readonly from: string;
  readonly gating: boolean;
  readonly note: string;
}

export interface RecordedLayerProgramVerdict {
  readonly state: 'clean' | 'look' | 'partial';
  readonly doubts: readonly RecordedLayerProgramDoubt[];
  readonly productConcerns?: readonly string[];
}

export interface RecordedLayerProgramTurnCapture {
  readonly turnIndex: number;
  readonly mode: 'plan' | 'repair' | 'diff' | 'final';
  /** The program the host applied for this turn (after any repair-ladder rewrite). */
  readonly file: string;
  /**
   * Plan turns only: the planner's own parsed reply, before the host rebound the turn to what it applied
   * (`programs/<turn>.reply.json`). Absent on older captures and when the reply could not be written.
   */
  readonly replyFile?: string;
  /**
   * Plan turns only: the image-service facts of the request the planner was sent, stamped when the turn was asked.
   * Absent on older captures (the replay then infers them; see `plannerReplay.ts`).
   */
  readonly planRequest?: RecordedPlanRequestStamp;
}

/** What a plan turn's request said about the image service: what the planner was offered, not what the task spent. */
export interface RecordedPlanRequestStamp {
  /** The request's `imageServicesAllowed`. */
  readonly imageServicesAllowed: boolean;
  /** Whether the plan scene carried `generativeEditAvailable` (a worker image service was ready). */
  readonly generativeEditAvailable: boolean;
  /** The plan context's `refusedRungs` (live refuses `source:generative` when the first plan may not generate). */
  readonly refusedRungs: readonly string[];
}

export interface RecordedLayerMatteCapture {
  readonly authoredFile?: string;
  readonly authoredRoi?: EvalBox;
  readonly layerId: string;
  readonly section: 'pre' | 'post';
  readonly file: string;
  readonly roi: EvalBox;
  readonly workingSize: Readonly<{ width: number; height: number }>;
  readonly reliable: boolean;
  readonly edge?: 'open' | 'bounded';
}

export interface RecordedCompetitionRankPick {
  readonly turnIndex: number;
  readonly layerId: string | null;
  readonly winner: string;
  readonly winnerSourceKind: string | null;
  readonly ranking: readonly string[];
  readonly candidateLabels: readonly string[];
  readonly candidateSourceKinds: Readonly<Record<string, string>>;
  readonly reason: string;
}

export const FROZEN_ATLAS_MASK_LIMITS = {
  maxParts: 32, maxCompressedBytesPerPart: 131_072, maxTotalCompressedBytes: 524_288,
} as const;

export interface RecordedFrozenAtlasMask {
  readonly encoding: 'deflate-alpha8-base64';
  readonly width: number;
  readonly height: number;
  readonly byteLength: number;
  readonly data: string;
}

export interface RecordedFrozenAtlasMeta {
  readonly schemaVersion: 1;
  readonly workingSize: Readonly<{ width: number; height: number }>;
  readonly listPartMeta: readonly PartAtlasPartMeta[];
  readonly listEdgeProtectedParts: readonly string[];
  readonly partMasks: Readonly<Record<string, RecordedFrozenAtlasMask>>;
  readonly omittedMaskPartIds?: readonly string[];
}

export interface RecordedFrozenReplayCapture {
  readonly programTurnIndex?: number;
  readonly atlasMetaFile?: string;
  readonly programs: readonly RecordedLayerProgramTurnCapture[];
  readonly mattes: readonly RecordedLayerMatteCapture[];
  readonly rankPicks: readonly RecordedCompetitionRankPick[];
}

export interface EvalTaskRunRecord {
  readonly schemaVersion: 1;
  readonly runKey: string;
  readonly modelRefusal?: Readonly<{ role: 'planner' | 'critic' | 'judge'; kind: 'transient' | 'refused' }>;
  readonly taskId: string;
  readonly runTag: string | null;
  /** Archived pre-no-glass receipts may carry the retired "glass" category until dropped on load. */
  readonly category: EvalTaskDefinition['category'] | 'glass';
  readonly set?: EvalTaskSet;
  readonly difficulty?: EvalTaskDefinition['difficulty'];
  readonly batchMember?: number;
  readonly batchSize?: number;
  readonly catalogue?: Readonly<{
    methodDigest: string;
    authorCalls: number;
    authoringMs: number;
    localMs: number | null;
    disposition: 'local' | 'exception';
    failures: readonly string[];
  }>;
  readonly measures?: readonly EvalMeasureResult[];
  readonly followup?: Readonly<{
    readonly originalPhoto: string;
    readonly originalFile: string;
    readonly firstResultSha256: string;
    readonly scores: EvalFollowupDelta | null;
  }>;
  readonly firstDraftMs?: number | null;
  readonly operationRoute?: {
    readonly route: 'measured' | 'fall-through' | 'cannot' | 'device';
    readonly operations: readonly string[];
    readonly removal?: string;
  };
  readonly firstDraftKind?: 'progressive' | 'selected' | null;
  readonly onDeviceFrame?: true;
  readonly finalMs?: number | null;
  readonly dryRun: boolean;
  readonly startedAt: string;
  readonly finishedAt: string;
  readonly sourcePhoto: string;
  readonly referencePhotos?: readonly string[];
  readonly sentApprovedReferenceDigests?: readonly string[];
  readonly sourceWidth: number;
  readonly sourceHeight: number;
  readonly workingWidth: number;
  readonly workingHeight: number;
  readonly prompt: string;
  readonly approvedArea: EvalApprovedArea;
  readonly paidCallCap: number;
  readonly imageHoldMicrosPerCall: number;
  readonly hostPythonSha256?: Readonly<Record<string, string>>;
  readonly plannerProvider: string | null;
  readonly plannerModel: string | null;
  readonly criticProvider?: string | null;
  readonly criticModel?: string | null;
  readonly modelUsageByProvider?: Readonly<Record<string, RecordedProviderUsageSummary>>;
  readonly modelServiceTier?: 'default' | 'fast' | null;
  readonly plannerTurnTimeoutSec?: number | null;
  readonly imageProvider: string | null;
  readonly imageModel: string | null;
  readonly finalPhase: string;
  readonly terminalReason: string | null;
  readonly finalSummary: string | null;
  readonly deliveryBasis: string | null;
  readonly selectedCandidateId: string | null;
  readonly resultFile: string | null;
  readonly resultWidth: number | null;
  readonly resultHeight: number | null;
  readonly sourceFile: string;
  readonly effectiveMaskFile: string | null;
  readonly firstResultMs: number | null;
  readonly totalMs: number;
  readonly paidImageCalls: number;
  readonly settledImageMicros: number;
  readonly heldImageMicros: number;
  readonly modelCalls: number;
  readonly experimentsCount: number;
  readonly regionCallsCount: number;
  readonly wholePhotoPauses: readonly Readonly<{ atMs: number; turnCount: number; text: string }>[];
  readonly autonomousAnswers: readonly Readonly<{ atMs: number; question: string; answer: string }>[];
  readonly cappedReason: string | null;
  readonly plannerTurns: readonly RecordedPlannerTurn[];
  readonly layerProgram?: RecordedLayerProgramSummary;
  readonly layerProgramVerdict?: RecordedLayerProgramVerdict;
  readonly paidRescueTrace?: readonly PaidRescueTraceEvent[];
  readonly paidRescueApplicabilitySummary?: 'no-removal-layers' | 'removal-not-member' | 'admitted'
    | `member-blocked:${PaidRescueOperand | 'canCompareCleanPlate' | 'rescueAdmission' | 'removalEvidence'}`;
  readonly capturedReplay?: RecordedFrozenReplayCapture;
  readonly layerProgramKeep?: GeneralImagePublication['status'];
  readonly layerProgramProgrammaticKeep?: GeneralImagePublication['status'];
  readonly roundTrajectory?: GeneralImageRoundTrajectory;
  readonly roundDrafts?: readonly Readonly<{ round: number; candidateId: string; file: string; review: RecordedCandidate['review'] }>[];
  readonly experimentBranches?: readonly Readonly<{ intentEpoch: number; index: number; arrivedAtMs: number; outcomeKind: string; program: string }>[];
  readonly regions: readonly RecordedRegionCall[];
  readonly experiments: readonly RecordedExperimentCall[];
  readonly imageEdits: readonly RecordedImageEditCall[];
  readonly deliveryGateResults: readonly RecordedDeliveryGateCall[];
  readonly candidates: readonly RecordedCandidate[];
  readonly outsideChange: OutsideChangeReport | null;
  readonly judge: JudgeResult | null;
  readonly judgeFinishedAt?: string;
  readonly judgeProvider?: 'gemini' | 'codex-cli' | 'agy-cli';
  readonly judgeSharesCriticModel?: boolean;
  readonly error: string | null;
}
