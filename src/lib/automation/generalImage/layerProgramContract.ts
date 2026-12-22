import { countNoun } from '@/lib/shell/copyFormat';
import { GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID } from './collection/collectionReferenceTypes';
import { GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID } from './localRepairInputTypes';
import { GENERAL_IMAGE_REPAIR_ASSET_ID } from './repairInputTypes';
import { parseBlendSpec, sameBlendSpec } from './blendSpec';
import { isStructuralRemovalFill } from './structuralRemovalFill';
import { isPaidPatchKind } from './paidPatchPrompt';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { isExactDataRecord } from '@/lib/automation/guards';
import { isRecord } from '@/lib/guards';
import { MAX_PROJECT_DIMENSION } from '@/lib/dimensions';
import type { Size } from '@/lib/marketplace/types';
import type { AdjustmentOpType, AdjustmentParamValue, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
import { FRAME_EXTENSION_PART, isFrameExtensionMatte } from './frameExtensionMatte';
import { groundCompositeFrameRefusal } from './groundCompositeFrame';
import type {
  Attempt,
  AttemptOutcome,
  CandidateLabel,
  CandidateRankDecision,
  DetailTransferMode,
  DeltaReviewContext,
  FindingResolution,
  Doubt,
  DoubtAbout,
  DoubtOrigin,
  Layer,
  LayerIntent,
  LayerProgram,
  MatteExpr,
  NamedPartQuery,
  NormPoint,
  NormRect,
  OperationKind,
  PartId,
  PartQuery,
  PartRef,
  PixelRect,
  Primitive,
  ReframeSpec,
  ReviewGroundingPick,
  ReviewGroundingQuestion,
  Rgb,
  Source,
} from './layerProgramTypes';
import {
  GENERAL_IMAGE_LOCAL_SKILL_VARIANTS,
  GENERAL_IMAGE_OPERATION_CORNERS,
  GENERAL_IMAGE_LAYER_OPERATIONS,
  GENERAL_IMAGE_OPERATIONS,
  GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS,
  GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES,
  type OperationCorner,
} from './operationRegistry';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';
import { isPerspectiveToneLayer, perspectiveProgramScopeAllowed, type PerspectiveCompoundRequest } from './perspectiveStraightenRequest';
import {
  candidateRankResponseSchema,
  CANDIDATE_LABELS,
  parseCandidateRankResponse,
  parseReviewModelResponse,
  reviewDefectArraySchema,
  type ReviewModelFinding,
} from './reviewContract';
import { UPSCALE_MODEL_SCALE } from '@/lib/automation/core/upscaleLimits';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Wire constants, parameter rules, and types — Limits, op bounds, and wire payloads for LayerProgram turns.
//   2. Payload parsers — Strict closed-schema parsing for matte expressions, sources, layers, contexts, and replies.
//   3. Admission checks — Authoritative capability, scene-reference, and consent admission enforcement.
//   4. Finite JSON schema builder — Provider-neutral JSON schema construction for the five stateless turn modes.
// Search for "── N." to jump.

// ── 1. Wire constants, parameter rules, and types ───────────────────────────
/** Feature header advertised on `/v1/status` by workers that support the LayerProgram contract. */
export const GENERAL_IMAGE_LAYER_PROGRAM_HEADER = 'X-Gimpshop-Layer-Program' as const;
export const GENERAL_IMAGE_SCENE_OVERLAY_ASSET_ID = 'scene-numbered-parts' as const;
export const GENERAL_IMAGE_LAYER_PROGRAM_FEATURE = 'layer-program-v1' as const;
export const GENERAL_IMAGE_LAYER_RANK_HEADER = 'X-Gimpshop-Layer-Candidate-Ranking' as const;
export const GENERAL_IMAGE_LAYER_RANK_FEATURE = 'layer-candidate-ranking-v1' as const;
export const GENERAL_IMAGE_REPAIR_FINDINGS_HEADER = 'X-Gimpshop-Layer-Repair-Findings' as const;
export const GENERAL_IMAGE_REPAIR_FINDINGS_FEATURE = 'layer-repair-findings-v1' as const;
/** Machine-made internal reference assets never count as person-supplied artwork to place. */
export const GENERAL_IMAGE_MACHINE_REFERENCE_ASSET_IDS: ReadonlySet<string> = new Set([
  GENERAL_IMAGE_REPAIR_ASSET_ID,
  GENERAL_IMAGE_REPAIR_PARENT_ASSET_ID,
  GENERAL_IMAGE_COLLECTION_REFERENCE_ASSET_ID,
  'edit_result',
]);
export function isPersonSuppliedGeneralImageReference(asset: Readonly<{ id: string; role: string }>): boolean {
  return asset.role === 'reference' && !GENERAL_IMAGE_MACHINE_REFERENCE_ASSET_IDS.has(asset.id);
}

export const GENERAL_IMAGE_LAYER_PROGRAM_LIMITS = /*#__PURE__*/ Object.freeze({
  maxIntents: 12,
  maxIntentChars: 240,
  maxQueries: 12,
  maxNounChars: 120,
  maxPreLayers: 8,
  maxPostLayers: 8,
  maxReplacementLayers: 4,
  maxMatteDepth: 3,
  maxMatteTerms: 6,
  maxRingPx: 64,
  maxAttempts: 32,
  maxDoubts: 16,
  maxRepairFindings: 64,
  maxGenerativePromptChars: 1600,
  maxGenerativeRefs: 4,
  maxSummaryChars: 400,
  maxReasonChars: 400,
  maxSceneParts: 32,
  maxQualifiedMethods: 2,
  maxPointCandidates: 8,
  maxGroundingQuestions: 4,
  maxRefusedRungs: 32,
  // One review carries bounded intent, open checks for every layer, and the native crop index.
  maxReviewInstructionChars: 20_000,
});

/** Tone-only adjustment subset used when KT5 narrowing is requested. */
export const LAYER_PROGRAM_TONE_ADJUST_OPS = /*#__PURE__*/ Object.freeze([
  'exposure',
  'brightness-contrast',
  'shadows-highlights',
  'color-temperature',
  'vibrance',
] as const satisfies readonly AdjustmentOpType[]);

/** Non-destructive adjustment ops the planner schema offers in LayerProgram `adjust` layers. */
export const LAYER_PROGRAM_ADJUST_OPS = /*#__PURE__*/ Object.freeze([
  'exposure',
  'brightness-contrast',
  'shadows-highlights',
  'color-temperature',
  'vibrance',
  'levels',
  'hue-saturation',
  'color-balance',
  'clarity',
  'sharpen',
  'unsharp-mask',
  'gaussian-blur',
  'vignette',
  'black-white',
  'desaturate',
] as const satisfies readonly AdjustmentOpType[]);

/** Artistic ops no longer offered to the planner; saved programs and replies that carry them still parse. */
export const LAYER_PROGRAM_LEGACY_ADJUST_OPS = /*#__PURE__*/ Object.freeze([
  'sepia',
  'posterize',
  'threshold',
  'invert-perceptual',
] as const satisfies readonly AdjustmentOpType[]);

/** Every adjust op a LayerProgram parses: the offered set plus the legacy artistic ops. */
export const LAYER_PROGRAM_PARSED_ADJUST_OPS: readonly LayerProgramAdjustOp[] = /*#__PURE__*/ Object.freeze([
  ...LAYER_PROGRAM_ADJUST_OPS,
  ...LAYER_PROGRAM_LEGACY_ADJUST_OPS,
]);

export type LayerProgramAdjustOp = typeof LAYER_PROGRAM_ADJUST_OPS[number] | typeof LAYER_PROGRAM_LEGACY_ADJUST_OPS[number];

/** `hue-saturation` range names in the editor's array order (index 0 is the master range). */
const HUE_SATURATION_RANGES = /*#__PURE__*/ Object.freeze(['all', 'reds', 'yellows', 'greens', 'cyans', 'blues', 'magentas']);

type ScalarParamRule =
  | Readonly<{ kind: 'number'; min: number; max: number }>
  | Readonly<{ kind: 'integer'; min: number; max: number }>
  | Readonly<{ kind: 'choice'; values: readonly string[] }>;

/** Exact parameter bounds mirrored from `src/engine/ops/registry.ts` (no engine/WebGL import in worker). */
export const LAYER_PROGRAM_ADJUST_PARAM_RULES: Readonly<Record<LayerProgramAdjustOp, Readonly<Record<string, ScalarParamRule>>>> = /*#__PURE__*/ Object.freeze({
  exposure: Object.freeze({
    exposure: Object.freeze({ kind: 'number', min: -8, max: 8 }),
    blackLevel: Object.freeze({ kind: 'number', min: -0.25, max: 0.95 }),
  }),
  'brightness-contrast': Object.freeze({
    brightness: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    contrast: Object.freeze({ kind: 'number', min: -1, max: 1 }),
  }),
  'shadows-highlights': Object.freeze({
    shadows: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    highlights: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    radius: Object.freeze({ kind: 'number', min: 0, max: 1500 }),
  }),
  'color-temperature': Object.freeze({
    temperature: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    tint: Object.freeze({ kind: 'number', min: -1, max: 1 }),
  }),
  vibrance: Object.freeze({
    vibrance: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    saturation: Object.freeze({ kind: 'number', min: -1, max: 1 }),
  }),
  // Flat planner scalars; parseAdjustmentNodeValue compiles them into the editor's own levels map and range arrays.
  levels: Object.freeze({
    blackPoint: Object.freeze({ kind: 'number', min: 0, max: 0.5 }),
    midtone: Object.freeze({ kind: 'number', min: 0.25, max: 4 }),
    whitePoint: Object.freeze({ kind: 'number', min: 0.5, max: 1 }),
  }),
  'hue-saturation': Object.freeze({
    range: Object.freeze({ kind: 'choice', values: HUE_SATURATION_RANGES }),
    hue: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    saturation: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    lightness: Object.freeze({ kind: 'number', min: -1, max: 1 }),
  }),
  'color-balance': Object.freeze({
    shadowsTemp: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    shadowsTint: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    midtonesTemp: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    midtonesTint: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    highlightsTemp: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    highlightsTint: Object.freeze({ kind: 'number', min: -1, max: 1 }),
  }),
  clarity: Object.freeze({
    amount: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    radius: Object.freeze({ kind: 'number', min: 1, max: 64 }),
  }),
  sharpen: Object.freeze({
    stdDev: Object.freeze({ kind: 'number', min: 0.24, max: 4 }),
    scale: Object.freeze({ kind: 'number', min: 0, max: 3 }),
    threshold: Object.freeze({ kind: 'number', min: 0, max: 1 }),
  }),
  'unsharp-mask': Object.freeze({
    stdDev: Object.freeze({ kind: 'number', min: 0, max: 40 }),
    scale: Object.freeze({ kind: 'number', min: 0, max: 10 }),
    threshold: Object.freeze({ kind: 'number', min: 0, max: 1 }),
  }),
  'gaussian-blur': Object.freeze({
    stdDevX: Object.freeze({ kind: 'number', min: 0, max: 300 }),
    stdDevY: Object.freeze({ kind: 'number', min: 0, max: 300 }),
  }),
  vignette: Object.freeze({
    amount: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    midpoint: Object.freeze({ kind: 'number', min: 0, max: 1 }),
    roundness: Object.freeze({ kind: 'number', min: -1, max: 1 }),
    feather: Object.freeze({ kind: 'number', min: 0, max: 1 }),
  }),
  'black-white': Object.freeze({
    red: Object.freeze({ kind: 'number', min: -2, max: 3 }),
    yellow: Object.freeze({ kind: 'number', min: -2, max: 3 }),
    green: Object.freeze({ kind: 'number', min: -2, max: 3 }),
    cyan: Object.freeze({ kind: 'number', min: -2, max: 3 }),
    blue: Object.freeze({ kind: 'number', min: -2, max: 3 }),
    magenta: Object.freeze({ kind: 'number', min: -2, max: 3 }),
  }),
  sepia: Object.freeze({
    amount: Object.freeze({ kind: 'number', min: 0, max: 1 }),
  }),
  desaturate: Object.freeze({
    mode: Object.freeze({ kind: 'choice', values: Object.freeze(['luminance', 'luma', 'lightness', 'average', 'value']) }),
  }),
  posterize: Object.freeze({
    levels: Object.freeze({ kind: 'integer', min: 1, max: 64 }),
  }),
  threshold: Object.freeze({
    low: Object.freeze({ kind: 'number', min: 0, max: 1 }),
    high: Object.freeze({ kind: 'number', min: 0, max: 1 }),
  }),
  'invert-perceptual': Object.freeze({}),
});

export interface LayerProgramWirePart {
  readonly pick?: number;
  readonly id: PartId;
  readonly kind: string;
  readonly label: string;
  readonly box: NormRect;
  readonly reliable: boolean;
  readonly surfaceKind?: string;
  /** Measured mean luma 0..255 of the part (read-only fact for tone and exposure deltas); absent on kinds where a mean means nothing. */
  readonly luma?: number;
  /** Measured mean RGB of the part; present exactly when `luma` is. */
  readonly rgb?: Rgb;
  /** Present only when the scene model measured a repeating texture (a flat fill cannot match it). */
  readonly periodic?: true;
  /** Present only when the scene model measured specular reflections. */
  readonly reflective?: true;
}

export interface LayerProgramWireQualifiedMethod {
  readonly methodId: string;
  readonly name: string;
  readonly summary: string;
}

export interface LayerProgramWireScene {
  readonly native: Size;
  readonly working: Size;
  readonly backdrop: 'plain' | 'transparent' | 'uncertain';
  readonly subject: PixelRect | null;
  readonly tilt: number | null;
  readonly corners: readonly OperationCorner[];
  readonly logoReference: boolean;
  readonly toneReference?: true;
  readonly upscale: boolean;
  readonly perspective?: true;
  readonly perspectiveCompound?: PerspectiveCompoundRequest;
  readonly hasUserMask?: true;
  readonly markRemoval?: true;
  readonly localSkills?: 'evaluation' | 'qualified';
  readonly localSkillSegmentation?: true;
  readonly semanticSegmentation?: true;
  readonly inpaintDonorAvailable?: true;
  readonly inpaintLamaAvailable?: true;
  readonly generativeEditAvailable?: true;
  /** JPEG artefacts measured on native pixels (compressionRepair.ts); present only when measured, never shown to the planner. */
  readonly compressionArtefacts?: true;
  readonly parts: readonly LayerProgramWirePart[];
  readonly qualifiedMethods?: readonly LayerProgramWireQualifiedMethod[];
}

export interface LayerProgramPointCandidate {
  readonly pick: number;
  readonly label: string;
  readonly box: NormRect;
}

export interface LayerProgramRepairFinding {
  readonly findingId: string;
  readonly targetLayerId: string;
  readonly doubt: Doubt;
  readonly triedRungs?: readonly string[];
  readonly failedSources?: readonly string[];
}

/** Closed failure vocabulary of `repair.failureBrief` (built by failureBrief.ts), in tie-break priority order. */
export const FAILURE_BRIEF_CODES = Object.freeze([
  'paid-cap-reached',
  'paid-unavailable',
  'matte-missed-target',
  'no-supported-removal',
  'no-same-photo-donor',
  'repeating-pattern',
  'contour-retained',
  'blocky-texture',
  'surface-off',
  'seam-step',
  'tonal-ring',
  'hardware-inventory-changed',
  'outside-matte-drift',
  'person-protected',
  'no-improvement',
] as const);
export type FailureBriefCode = typeof FAILURE_BRIEF_CODES[number];

/** Closed source families an entry can name. Critic findings use `review`; paid dispatch gates use `generative`. */
export const FAILURE_BRIEF_SOURCES = Object.freeze([
  'op:remove-mark',
  'inpaint:donor',
  'inpaint:lama',
  'fill:match-ring',
  'generative',
  'fill',
  'inpaint',
  'op',
  'asset',
  'reframe',
  'host',
  'model',
  'query',
  'worker',
  'review',
] as const);
export type FailureBriefSource = typeof FAILURE_BRIEF_SOURCES[number];

/** Fixed avoid line per code: the only prose a brief carries. */
export const FAILURE_BRIEF_AVOID: Readonly<Record<FailureBriefCode, string>> = Object.freeze({
  'paid-cap-reached': 'One paid call already ran; no second paid call this task.',
  'paid-unavailable': 'Paid generation is off here; use local sources.',
  'matte-missed-target': 'The matte missed part of the target; add a find query near it.',
  'no-supported-removal': 'Do not retry remove-mark on this matte; try lama or donor.',
  'no-same-photo-donor': 'No verified repeat exists in this photo; do not retry donor.',
  'repeating-pattern': 'A repeating pattern runs under the mark; local inpaint smears it.',
  'contour-retained': 'The target outline still shows; widen the matte, not the fill.',
  'blocky-texture': 'The fill looks flat or blocky; use a textured source.',
  'surface-off': 'The surface still looks off (blur, haze, glare); try another source.',
  'seam-step': 'The fill leaves a seam step; change source or matte edge.',
  'tonal-ring': 'The fill tone differs from the surround; do not refill as is.',
  'hardware-inventory-changed': 'Protected detail changed; exclude it from the matte.',
  'outside-matte-drift': 'The edit spilled outside the matte; tighten the matte.',
  'person-protected': 'People are protected; do not edit them.',
  'no-improvement': 'This repair did not improve the draft; do not repeat it.',
});

export interface FailureBriefEntry {
  readonly source: FailureBriefSource;
  readonly code: FailureBriefCode;
  readonly count: number;
  readonly avoid: string;
}

export const FAILURE_BRIEF_MAX_ENTRIES = 3;
/** Count shown per entry is clamped so the serialised size has a fixed bound. */
export const FAILURE_BRIEF_MAX_COUNT = 9;

export interface LayerProgramRepairContext {
  readonly targetLayerId: string;
  readonly doubt: Doubt;
  readonly failedSources?: readonly string[];
  readonly openFindingId?: string;
  readonly openFindings?: readonly LayerProgramRepairFinding[];
  readonly triedRungs: readonly string[];
  readonly frozenLayerIds: readonly string[];
  readonly replayLayerIds: readonly string[];
  /** What already failed on this task (failureBrief.ts), 1..3 closed-table entries; absent when nothing has. */
  readonly failureBrief?: readonly FailureBriefEntry[];
}

export interface LayerProgramPointContext {
  readonly queryId: PartId;
  readonly query: PartQuery;
  readonly candidatePicks: readonly LayerProgramPointCandidate[];
}

export interface LayerProgramSteerContext {
  readonly direction: string;
  readonly steerEpoch: number;
}

export interface LayerProgramReviewContext {
  readonly instructions: string;
  readonly allowedLayerIds: readonly string[];
  readonly candidateLabels?: readonly CandidateLabel[];
  readonly candidateRejections?: true;
  readonly deltaReview?: DeltaReviewContext;
  readonly groundingQuestions?: readonly ReviewGroundingQuestion[];
}

export interface LayerProgramStartingProgramInfo {
  readonly templateId: string;
  readonly name: string;
  readonly summary: string;
  readonly matchScore: number;
  readonly matchedRoles: readonly string[];
}

export type GeneralImageLayerProgramMode = 'plan' | 'point' | 'repair' | 'diff' | 'review';

export interface GeneralImageLayerProgramContext {
  readonly mode: GeneralImageLayerProgramMode;
  readonly scene: LayerProgramWireScene;
  readonly narrowAdjustSubset?: true;
  readonly refusedRungs: readonly string[];
  readonly currentProgram?: LayerProgram;
  /** Optional proven near-match program retrieved from program memory at Plan so the planner edits it via diff. */
  readonly startingProgram?: LayerProgram;
  readonly startingProgramInfo?: LayerProgramStartingProgramInfo;
  readonly repair?: LayerProgramRepairContext;
  readonly point?: LayerProgramPointContext;
  readonly steer?: LayerProgramSteerContext;
  readonly review?: LayerProgramReviewContext;
}

/** Why the planner will not do one asked part while it still does the rest. */
export type LayerProgramDeclinedKind = 'unsafe' | 'no-capability' | 'contradiction';
export const LAYER_PROGRAM_DECLINED_KINDS: readonly LayerProgramDeclinedKind[] = /*#__PURE__*/ Object.freeze(['unsafe', 'no-capability', 'contradiction']);
export const LAYER_PROGRAM_DECLINED_LIMITS = /*#__PURE__*/ Object.freeze({ maxEntries: 4, maxChars: 200 });

/** One asked part the plan leaves out: `say` names the part as a verb phrase, `reason` says why. */
export type LayerProgramDeclinedPart = Readonly<{ say: string; reason: string; kind: LayerProgramDeclinedKind }>;

export const LAYER_PROGRAM_COVERAGE_LIMITS = /*#__PURE__*/ Object.freeze({ maxEntries: 16, maxChars: 240 });

/** One part of the request in the person's own words, and what answers it: an intent id, `declined-N` (1-based) or `keep`. */
export type LayerProgramCoverageEntry = Readonly<{ quote: string; by: string }>;

export type GeneralImageLayerProgramPlanReply = Readonly<{
  kind: 'layer-program-plan';
  intent: readonly LayerIntent[];
  queries: readonly NamedPartQuery[];
  pre: readonly Layer[];
  reframe: ReframeSpec | null;
  post: readonly Layer[];
  summary: string;
  /** Present only when the planner declined at least one asked part; absent keeps the reply identical to a plan without it. */
  declined?: readonly LayerProgramDeclinedPart[];
  /** The planner's account of the whole request; absent from planners and saved replies that predate it (goalCoverage.ts). */
  coverage?: readonly LayerProgramCoverageEntry[];
}>;

export type GeneralImageLayerProgramRepairReply = Readonly<{
  kind: 'layer-program-repair';
  targetLayerId: string;
  queries: readonly NamedPartQuery[];
  replacementLayers: readonly Layer[];
  reframe: ReframeSpec | null;
  summary: string;
}>;

export type LayerProgramRepairOperation = Pick<GeneralImageLayerProgramRepairReply, 'queries' | 'replacementLayers' | 'reframe'>;

export type LayerProgramFeasibility =
  | Readonly<{ findingId: string; decision: 'cannot'; reason: string }>
  | Readonly<{ findingId: string; decision: 'fix-with-operation'; operation: LayerProgramRepairOperation }>;

export type GeneralImageLayerProgramRepairFindingsReply = Readonly<{
  kind: 'layer-program-repair-findings';
  decisions: readonly LayerProgramFeasibility[];
  summary: string;
}>;

export type GeneralImageLayerProgramDiffReply = Readonly<{
  kind: 'layer-program-diff';
  intent: readonly LayerIntent[];
  queries: readonly NamedPartQuery[];
  removeLayerIds: readonly string[];
  upsertPre: readonly Layer[];
  reframe: ReframeSpec | null;
  keepReframe: boolean;
  upsertPost: readonly Layer[];
  summary: string;
}>;

export type GeneralImageLayerProgramPointReply = Readonly<{
  kind: 'layer-program-point';
  queryId: PartId;
  selectedPick: number | null;
  near: NormRect | null;
  summary: string;
}>;

export type GeneralImageLayerProgramCannotMeetReply = Readonly<{
  kind: 'layer-program-cannot-meet';
  layerId: string | null;
  reason: string;
  deliverBestDraft: boolean;
  summary: string;
  /**
   * The planner's own judgement that the request needs new photographic pixels the offered on-device Sources cannot make.
   * Offered only on a plan turn whose image service is configured but whose generative Source was not admitted
   * (`layerProgramOffersNeedsNewPixels`); the host decides whether to re-plan with it (plannerGenerativeAdmission.ts).
   */
  needsNewPixels?: Readonly<{ reason: string }>;
}>;

/**
 * Whether a turn's reply may carry `needsNewPixels`: a plan turn whose scene has the image service but whose generative
 * Source was withheld. Every other context keeps main's cannot-meet schema, prompt and admission unchanged.
 */
export function layerProgramOffersNeedsNewPixels(
  context: Pick<GeneralImageLayerProgramContext, 'mode' | 'scene' | 'refusedRungs'> | undefined,
): boolean {
  return context?.mode === 'plan' && context.scene.generativeEditAvailable === true
    && context.refusedRungs.includes('source:generative');
}

export type GeneralImageLayerProgramReviewReply = Readonly<{
  kind: 'layer-program-review';
  findings: readonly ReviewModelFinding[];
  resolutions?: readonly FindingResolution[];
  groundingPicks?: readonly ReviewGroundingPick[];
  summary?: string;
}>;

export type GeneralImageLayerProgramReply =
  | GeneralImageLayerProgramPlanReply
  | GeneralImageLayerProgramRepairReply
  | GeneralImageLayerProgramRepairFindingsReply
  | GeneralImageLayerProgramDiffReply
  | GeneralImageLayerProgramPointReply
  | GeneralImageLayerProgramReviewReply
  | Readonly<{ kind: 'layer-program-rank'; decision: CandidateRankDecision }>
  | GeneralImageLayerProgramCannotMeetReply;

const LIMIT = GENERAL_IMAGE_LAYER_PROGRAM_LIMITS;
const ID_RE = /^[a-zA-Z0-9_][a-zA-Z0-9._:-]{0,79}$/;
const SHA256_RE = /^[a-f0-9]{64}$/;
const PRIMITIVES: readonly Primitive[] = ['edit-effect', 'seam', 'protected-detail', 'surface', 'composition', 'intent'];
const DOUBT_ABOUTS: readonly DoubtAbout[] = ['where', 'what', 'intent'];
const DOUBT_ORIGINS: readonly DoubtOrigin[] = ['measured', 'review'];
const ATTEMPT_OUTCOMES: readonly AttemptOutcome[] = ['applied', 'refused', 'superseded', 'cannot-meet'];
const DETAIL_MODES: readonly DetailTransferMode[] = ['none', 'preserve-hf', 'match-grain'];
const OPERATION_KINDS = Object.keys(GENERAL_IMAGE_LAYER_OPERATIONS) as OperationKind[];

const nonEmptyText = (v: unknown, max: number): v is string =>
  typeof v === 'string' && v.trim().length > 0 && v.length <= max;

const safeId = (v: unknown): v is string => typeof v === 'string' && ID_RE.test(v);

const safeInt = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;

const finiteNum = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;

// ── 2. Payload parsers ────────────────────────────────────────────────────
/**
 * Reads a plan's optional `declined` list. Absent or null (the strict-envelope spelling of absent) and an empty list read as
 * none (`undefined`); a malformed list is `null`. `describeDeclinedRejection` names the field for the same inputs.
 */
function parseDeclinedParts(value: unknown): readonly LayerProgramDeclinedPart[] | undefined | null {
  if (value === undefined || value === null) return undefined;
  if (describeDeclinedRejection(value) !== null) return null;
  const rows = readDenseDataArray(value, LAYER_PROGRAM_DECLINED_LIMITS.maxEntries)!;
  if (rows.length === 0) return undefined;
  return Object.freeze(rows.map(row => {
    const entry = row as Record<string, unknown>;
    return Object.freeze({ say: entry.say as string, reason: entry.reason as string, kind: entry.kind as LayerProgramDeclinedKind });
  }));
}

/**
 * Reads a plan's optional `coverage` list. It is bookkeeping about the plan, never a reason to refuse one: a malformed list
 * reads as absent and a malformed or overlong entry is dropped, so its words come up as not addressed.
 */
function parseCoverage(value: unknown): readonly LayerProgramCoverageEntry[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const { maxEntries, maxChars } = LAYER_PROGRAM_COVERAGE_LIMITS;
  return Object.freeze(value.slice(0, maxEntries).flatMap((row: unknown) => {
    const entry = readExactDataRecord(row, { required: ['quote', 'by'] });
    return entry && nonEmptyText(entry.quote, maxChars) && safeId(entry.by) ? [Object.freeze({ quote: entry.quote, by: entry.by })] : [];
  }));
}

function describeDeclinedRejection(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const { maxEntries, maxChars } = LAYER_PROGRAM_DECLINED_LIMITS;
  const rows = readDenseDataArray(value, maxEntries);
  if (!rows) return `declined must be a list of at most ${maxEntries} entries`;
  for (let i = 0; i < rows.length; i++) {
    const entry = readExactDataRecord(rows[i], { required: ['say', 'reason', 'kind'] });
    if (!entry) return `declined[${i}] must have exactly say, reason and kind`;
    if (!nonEmptyText(entry.say, maxChars)) return `declined[${i}].say must be 1..${maxChars} chars`;
    if (!nonEmptyText(entry.reason, maxChars)) return `declined[${i}].reason must be 1..${maxChars} chars`;
    if (typeof entry.kind !== 'string' || !(LAYER_PROGRAM_DECLINED_KINDS as readonly string[]).includes(entry.kind)) {
      return `declined[${i}].kind must be one of ${LAYER_PROGRAM_DECLINED_KINDS.join(', ')}`;
    }
  }
  return null;
}

function parseSize(value: unknown): Size | null {
  const v = readExactDataRecord(value, { required: ['width', 'height'] });
  if (!v || !safeInt(v.width, 1, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 1, MAX_PROJECT_DIMENSION)) return null;
  return Object.freeze({ width: v.width, height: v.height });
}

function parsePixelRect(value: unknown): PixelRect | null {
  const v = readExactDataRecord(value, { required: ['x', 'y', 'width', 'height'] });
  if (!v || !safeInt(v.x, 0, MAX_PROJECT_DIMENSION) || !safeInt(v.y, 0, MAX_PROJECT_DIMENSION)
    || !safeInt(v.width, 1, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 1, MAX_PROJECT_DIMENSION)) return null;
  return Object.freeze({ x: v.x, y: v.y, width: v.width, height: v.height });
}

export function parseNormRect(value: unknown): NormRect | null {
  const v = readExactDataRecord(value, { required: ['left', 'top', 'right', 'bottom'] });
  if (!v || !safeInt(v.left, 0, GENERAL_IMAGE_REMOVAL_GRID) || !safeInt(v.top, 0, GENERAL_IMAGE_REMOVAL_GRID)
    || !safeInt(v.right, 0, GENERAL_IMAGE_REMOVAL_GRID) || !safeInt(v.bottom, 0, GENERAL_IMAGE_REMOVAL_GRID)) return null;
  if (v.left >= v.right || v.top >= v.bottom) return null;
  return Object.freeze({ left: v.left, top: v.top, right: v.right, bottom: v.bottom });
}

function parseRgb(value: unknown): Rgb | null {
  const arr = readDenseDataArray(value, 3);
  if (!arr || arr.length !== 3 || !safeInt(arr[0], 0, 255) || !safeInt(arr[1], 0, 255) || !safeInt(arr[2], 0, 255)) return null;
  return Object.freeze([arr[0], arr[1], arr[2]] as const);
}

export function parsePartRef(value: unknown): PartRef | null {
  if (!isExactDataRecord(value)) return null;
  if (Object.hasOwn(value, 'pick')) {
    const v = readExactDataRecord(value, { required: ['pick'] });
    return v && safeInt(v.pick, 1, LIMIT.maxSceneParts) ? Object.freeze({ pick: v.pick }) : null;
  }
  const v = readExactDataRecord(value, { required: ['part'] });
  return v && safeId(v.part) ? Object.freeze({ part: v.part }) : null;
}

export function parsePartQuery(value: unknown): PartQuery | null {
  if (!isExactDataRecord(value)) return null;
  switch (value.kind) {
    case 'find': {
      const v = readExactDataRecord(value, { required: ['kind', 'noun', 'count'], optional: ['within', 'near'] });
      if (!v || !nonEmptyText(v.noun, LIMIT.maxNounChars) || (v.count !== 'one' && v.count !== 'all')) return null;
      const within = v.within === undefined || v.within === null ? undefined : parsePartRef(v.within);
      if (v.within !== undefined && v.within !== null && !within) return null;
      const near = v.near === undefined || v.near === null ? undefined : parseNormRect(v.near);
      if (v.near !== undefined && v.near !== null && !near) return null;
      return Object.freeze({
        kind: 'find' as const,
        noun: v.noun,
        count: v.count,
        ...(within ? { within } : {}),
        ...(near ? { near } : {}),
      });
    }
    case 'mark-stroke': {
      const v = readExactDataRecord(value, { required: ['kind', 'near'] });
      const near = v ? parseNormRect(v.near) : null;
      return v && near ? Object.freeze({ kind: 'mark-stroke' as const, near }) : null;
    }
    case 'overlay-strokes': {
      const v = readExactDataRecord(value, { required: ['kind', 'near'] });
      const near = v ? parseNormRect(v.near) : null;
      return v && near ? Object.freeze({ kind: 'overlay-strokes' as const, near }) : null;
    }
    case 'auto-people': {
      const v = readExactDataRecord(value, { required: ['kind'] });
      return v ? Object.freeze({ kind: 'auto-people' as const }) : null;
    }
    case 'auto-hardware':
    case 'interior-holes': {
      const v = readExactDataRecord(value, { required: ['kind', 'inside'] });
      const inside = v ? parsePartRef(v.inside) : null;
      return v && inside ? Object.freeze({ kind: value.kind, inside }) : null;
    }
    case 'person-selection': {
      const v = readExactDataRecord(value, { required: ['kind', 'regionKey'] });
      return v && safeId(v.regionKey) ? Object.freeze({ kind: 'person-selection' as const, regionKey: v.regionKey }) : null;
    }
    case 'capability-mask': {
      const v = readExactDataRecord(value, { required: ['kind', 'capabilityId'] });
      return v && safeId(v.capabilityId) ? Object.freeze({ kind: 'capability-mask' as const, capabilityId: v.capabilityId }) : null;
    }
    case 'sam-points': {
      const v = readExactDataRecord(value, { required: ['kind', 'foreground', 'background'], optional: ['box', 'within', 'label'] });
      if (!v) return null;
      const foreground = parseNormPoints(v.foreground);
      const background = parseNormPoints(v.background);
      const box = optionalField(v.box, parseNormRect);
      const within = optionalField(v.within, parsePartRef);
      if (!foreground || !background || box === null || within === null) return null;
      if (v.label !== undefined && v.label !== null && !nonEmptyText(v.label, LIMIT.maxNounChars)) return null;
      // SAM needs something to aim at: a click inside the target or a seed box.
      if (foreground.length === 0 && !box) return null;
      return Object.freeze({
        kind: 'sam-points' as const,
        foreground,
        background,
        ...(box ? { box } : {}),
        ...(within ? { within } : {}),
        ...(typeof v.label === 'string' ? { label: v.label } : {}),
      });
    }
    case 'scattered-defects': {
      const v = readExactDataRecord(value, { required: ['kind'], optional: ['surface', 'polarity', 'near'] });
      if (!v) return null;
      const surface = optionalField(v.surface, parsePartRef);
      const near = optionalField(v.near, parseNormRect);
      if (surface === null || near === null) return null;
      if (v.polarity !== undefined && v.polarity !== null && v.polarity !== 'light' && v.polarity !== 'dark') return null;
      return Object.freeze({
        kind: 'scattered-defects' as const,
        ...(surface ? { surface } : {}),
        ...(v.polarity === 'light' || v.polarity === 'dark' ? { polarity: v.polarity } : {}),
        ...(near ? { near } : {}),
      });
    }
    case 'attached-shadow': {
      const v = readExactDataRecord(value, { required: ['kind', 'of'] });
      const of = v ? parsePartRef(v.of) : null;
      return of ? Object.freeze({ kind: 'attached-shadow' as const, of }) : null;
    }
    case 'color-region': {
      const v = readExactDataRecord(value, { required: ['kind', 'seed', 'near'], optional: ['within', 'tolerance'] });
      if (!v) return null;
      const seed = parseNormPoint(v.seed);
      const near = parseNormRect(v.near);
      const within = optionalField(v.within, parsePartRef);
      if (!seed || !near || within === null) return null;
      // The seed names the colour to match, so it must sit inside the box the match may write.
      if (seed[0] < near.left || seed[0] > near.right || seed[1] < near.top || seed[1] > near.bottom) return null;
      if (v.tolerance !== undefined && v.tolerance !== null
        && !safeInt(v.tolerance, COLOR_REGION_TOLERANCE.min, COLOR_REGION_TOLERANCE.max)) return null;
      return Object.freeze({
        kind: 'color-region' as const,
        seed,
        near,
        ...(within ? { within } : {}),
        ...(typeof v.tolerance === 'number' ? { tolerance: v.tolerance } : {}),
      });
    }
    default:
      return null;
  }
}

/** Absent or null is `undefined`; a present value that does not parse is `null`. */
function optionalField<T>(value: unknown, parse: (value: unknown) => T | null): T | undefined | null {
  return value === undefined || value === null ? undefined : parse(value);
}

function parseNormPoint(value: unknown): NormPoint | null {
  const pair = readDenseDataArray(value, 2);
  if (!pair || pair.length !== 2 || !safeInt(pair[0], 0, GENERAL_IMAGE_REMOVAL_GRID)
    || !safeInt(pair[1], 0, GENERAL_IMAGE_REMOVAL_GRID)) return null;
  return Object.freeze([pair[0], pair[1]] as const);
}

function parseNormPoints(value: unknown): readonly NormPoint[] | null {
  const items = readDenseDataArray(value, SAM_POINTS_PER_SIDE);
  if (!items) return null;
  const points = items.map(parseNormPoint);
  return points.every(point => point !== null) ? Object.freeze(points as NormPoint[]) : null;
}

/** Clicks per side of a `sam-points` query; both sides together stay within SAM 3.1's 16-prompt cap. */
const SAM_POINTS_PER_SIDE = 8;
/** DeltaE00 tolerance of a `color-region` query: default, and the wire's bounds. */
export const COLOR_REGION_TOLERANCE = Object.freeze({ default: 10, min: 2, max: 30 });

/**
 * Host-composed mattes (repair rungs, unions) keep the outward ring only, so the repair ladder runs as before inner
 * rings existed; a layer's where and protect from the wire or a stored program also take the inner ring.
 */
export function parseMatteExpr(value: unknown, depth = 0, onDepthLimit?: () => void): MatteExpr | null {
  return parseMatteExprWith(value, depth, onDepthLimit, false);
}

/**
 * Trusted-program parse options. `allowRect` admits the `{ rect }` leaf, which only a host-compiled program (saved role
 * method, recorded automation) carries; model replies and the wire context never pass it, so they still refuse it.
 */
export type LayerProgramParseOptions = Readonly<{ allowRect?: boolean }>;

/** A layer's `where` or `protect`: also admits the inner ring (negative px), which shrinks a matte by |px|. */
export function parseLayerMatteExpr(
  value: unknown, depth = 0, onDepthLimit?: () => void, options: LayerProgramParseOptions = {},
): MatteExpr | null {
  return parseMatteExprWith(value, depth, onDepthLimit, true, options.allowRect === true);
}

const isRectEdge = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= 10_000;

function parseMatteExprWith(
  value: unknown, depth: number, onDepthLimit: (() => void) | undefined, innerRings: boolean, allowRect = false,
): MatteExpr | null {
  if (depth > LIMIT.maxMatteDepth) {
    onDepthLimit?.();
    return null;
  }
  if (!isExactDataRecord(value)) return null;
  if (Object.hasOwn(value, 'rect')) {
    const v = allowRect ? readExactDataRecord(value, { required: ['rect'] }) : null;
    const box = v ? readExactDataRecord(v.rect, { required: ['left', 'top', 'right', 'bottom'] }) : null;
    if (!box || !isRectEdge(box.left) || !isRectEdge(box.top) || !isRectEdge(box.right) || !isRectEdge(box.bottom)
      || box.left >= box.right || box.top >= box.bottom) return null;
    return Object.freeze({ rect: Object.freeze({ left: box.left, top: box.top, right: box.right, bottom: box.bottom }) });
  }
  if (Object.hasOwn(value, 'pick') || Object.hasOwn(value, 'part')) return parsePartRef(value);
  if (Object.hasOwn(value, 'union')) {
    const v = readExactDataRecord(value, { required: ['union'] });
    const items = v ? readDenseDataArray(v.union, LIMIT.maxMatteTerms) : null;
    if (!items || items.length < 1) return null;
    const parsed = items.map(item => parseMatteExprWith(item, depth + 1, onDepthLimit, innerRings, allowRect));
    return parsed.every(item => item !== null) ? Object.freeze({ union: Object.freeze(parsed as MatteExpr[]) }) : null;
  }
  if (Object.hasOwn(value, 'intersect')) {
    const v = readExactDataRecord(value, { required: ['intersect'] });
    const items = v ? readDenseDataArray(v.intersect, LIMIT.maxMatteTerms) : null;
    if (!items || items.length < 1) return null;
    const parsed = items.map(item => parseMatteExprWith(item, depth + 1, onDepthLimit, innerRings, allowRect));
    return parsed.every(item => item !== null) ? Object.freeze({ intersect: Object.freeze(parsed as MatteExpr[]) }) : null;
  }
  if (Object.hasOwn(value, 'minus')) {
    const v = readExactDataRecord(value, { required: ['minus'] });
    const pair = v ? readDenseDataArray(v.minus, 2) : null;
    if (!pair || pair.length !== 2) return null;
    const left = parseMatteExprWith(pair[0], depth + 1, onDepthLimit, innerRings, allowRect);
    const right = parseMatteExprWith(pair[1], depth + 1, onDepthLimit, innerRings, allowRect);
    return left && right ? Object.freeze({ minus: Object.freeze([left, right] as const) }) : null;
  }
  if (Object.hasOwn(value, 'ring')) {
    const v = readExactDataRecord(value, { required: ['ring', 'px'] });
    const inner = v ? parseMatteExprWith(v.ring, depth + 1, onDepthLimit, innerRings, allowRect) : null;
    // A negative px is the inner ring (`matteExpr.computeRing`): `{ ring: A, px: -k }` is the band k px inside A.
    return v && inner && safeInt(v.px, innerRings ? -LIMIT.maxRingPx : 1, LIMIT.maxRingPx) && v.px !== 0
      ? Object.freeze({ ring: inner, px: v.px }) : null;
  }
  if (Object.hasOwn(value, 'holesOf')) {
    const v = readExactDataRecord(value, { required: ['holesOf'] });
    const inner = v ? parseMatteExprWith(v.holesOf, depth + 1, onDepthLimit, innerRings, allowRect) : null;
    return inner ? Object.freeze({ holesOf: inner }) : null;
  }
  if (Object.hasOwn(value, 'not')) {
    const v = readExactDataRecord(value, { required: ['not'] });
    const inner = v ? parseMatteExprWith(v.not, depth + 1, onDepthLimit, innerRings, allowRect) : null;
    return inner ? Object.freeze({ not: inner }) : null;
  }
  return null;
}

type OperationParamRule =
  | { readonly type: 'integer'; readonly minimum: number; readonly maximum: number }
  | { readonly type: 'number'; readonly minimum: number; readonly maximum: number }
  | { readonly type: 'string'; readonly enum: readonly string[] }
  | { readonly type: 'boolean' };

// Bounded tuning parameters attached by on-device competition (`compete.ts`) and host repair (`layerProgramRepair.ts`)
// that must survive `parseLayerProgram` round-trips in `repair`, `diff`, `point`, and program-memory turns.
const LAYER_PROGRAM_OPTIONAL_OP_PARAMS: Partial<Record<OperationKind, Readonly<Record<string, OperationParamRule>>>> = {
  'recolor-surface': {
    ...GENERAL_IMAGE_LOCAL_SKILL_VARIANTS['recolor-surface'],
    protectHardware: { type: 'boolean' },
    unmixEdges: { type: 'boolean' },
  },
  'ground-composite': GENERAL_IMAGE_LOCAL_SKILL_VARIANTS['ground-composite'],
  'remove-mark': {
    inpaintQualified: { type: 'boolean' },
    ventGuard: { type: 'boolean' },
    // Set by compete only when inpaint:lama competes on the same layer, so remove-mark skips its embedded LaMa.
    lamaCompetes: { type: 'boolean' },
  },
  'cutout-background': {
    edgeSoftness: { type: 'number', minimum: 0, maximum: 2 },
  },
  'match-reference-look': { backdropOnly: { type: 'boolean' } },
};

function validOperationParamValue(rule: OperationParamRule, val: unknown): boolean {
  if (rule.type === 'integer') return safeInt(val, rule.minimum, rule.maximum);
  if (rule.type === 'number') return finiteNum(val, rule.minimum, rule.maximum);
  if (rule.type === 'boolean') return typeof val === 'boolean';
  return typeof val === 'string' && rule.enum.includes(val);
}

// Programs saved before masked-tone asked for exposureMilliEv carry the v2 box, luma and direction; they still parse.
const LEGACY_MASKED_TONE_PARAMS = GENERAL_IMAGE_OPERATIONS['masked-tone'].parameters;

function parseOperationParams(op: OperationKind, raw: unknown): Readonly<Record<string, unknown>> | null {
  const legacyMaskedTone = op === 'masked-tone' && isExactDataRecord(raw) && Object.hasOwn(raw, 'targetLuma');
  const parameters = (legacyMaskedTone
    ? LEGACY_MASKED_TONE_PARAMS : GENERAL_IMAGE_LAYER_OPERATIONS[op].parameters) as Readonly<Record<string, OperationParamRule>>;
  const keys = Object.keys(parameters);
  const defaults: Readonly<Record<string, unknown>> | undefined =
    op === 'studio-shadow' ? GENERAL_IMAGE_STUDIO_SHADOW_DEFAULTS : undefined;
  const optionalRules: Readonly<Record<string, OperationParamRule>> | undefined = legacyMaskedTone
    ? GENERAL_IMAGE_LOCAL_SKILL_VARIANTS['masked-tone'] : LAYER_PROGRAM_OPTIONAL_OP_PARAMS[op];
  const optionalKeys = optionalRules ? Object.keys(optionalRules) : [];
  const v = readExactDataRecord(raw, {
    required: defaults ? [] : keys,
    ...(defaults ? { optional: keys } : optionalKeys.length > 0 ? { optional: optionalKeys } : {}),
  });
  if (!v) return null;
  const out: Record<string, unknown> = {};
  for (const key of keys) {
    const rule = parameters[key]!;
    const val = Object.hasOwn(v, key) ? v[key] : defaults?.[key];
    if (!validOperationParamValue(rule, val)) return null;
    out[key] = val;
  }
  if (optionalRules) {
    for (const key of optionalKeys) {
      if (!Object.hasOwn(v, key)) continue;
      const val = v[key];
      if (!validOperationParamValue(optionalRules[key]!, val)) return null;
      out[key] = val;
    }
  }
  return Object.freeze(out);
}

export function parseSource(value: unknown): Source | null {
  if (!isExactDataRecord(value)) return null;
  if (Object.hasOwn(value, 'fill')) {
    const v = readExactDataRecord(value, { required: ['fill'] });
    if (!v) return null;
    if (v.fill === 'transparent' || v.fill === 'match-ring' || isStructuralRemovalFill(v.fill)) return Object.freeze({ fill: v.fill });
    const color = parseRgb(v.fill);
    return color ? Object.freeze({ fill: color }) : null;
  }
  if (Object.hasOwn(value, 'op')) {
    const v = readExactDataRecord(value, { required: ['op', 'params'] });
    if (!v || typeof v.op !== 'string' || !OPERATION_KINDS.includes(v.op as OperationKind)) return null;
    const op = v.op as OperationKind;
    const params = parseOperationParams(op, v.params);
    return params ? Object.freeze({ op, params }) : null;
  }
  if (Object.hasOwn(value, 'inpaint')) {
    const v = readExactDataRecord(value, { required: ['inpaint'] });
    return v && (v.inpaint === 'donor' || v.inpaint === 'lama') ? Object.freeze({ inpaint: v.inpaint }) : null;
  }
  if (Object.hasOwn(value, 'asset')) {
    const v = readExactDataRecord(value, { required: ['asset', 'fit'], optional: ['opacity', 'finish', 'box'] });
    if (!v || !safeId(v.asset)) return null;
    if (v.fit === 'native') {
      if (v.finish !== undefined || v.box !== undefined || typeof v.opacity !== 'number' || !Number.isFinite(v.opacity) || v.opacity < 1 || v.opacity > 100) return null;
      return Object.freeze({ asset: v.asset, fit: v.fit, opacity: v.opacity });
    }
    if ((v.fit !== 'contain' && v.fit !== 'mark' && v.fit !== 'corner-inset') || v.opacity !== undefined) return null;
    const rawFinish = v.finish === null ? undefined : v.finish;
    const rawBox = v.box === null ? undefined : v.box;
    if (v.fit === 'corner-inset') {
      if (rawFinish !== undefined || rawBox !== undefined) return null;
      return Object.freeze({ asset: v.asset, fit: v.fit });
    }
    if (rawFinish !== undefined && rawFinish !== 'print' && rawFinish !== 'decal') return null;
    const box = rawBox !== undefined ? parseNormRect(rawBox) : undefined;
    if (rawBox !== undefined && !box) return null;
    return Object.freeze({
      asset: v.asset,
      fit: v.fit,
      ...(rawFinish !== undefined ? { finish: rawFinish } : {}),
      ...(box ? { box } : {}),
    });
  }
  if (Object.hasOwn(value, 'generative')) {
    const v = readExactDataRecord(value, { required: ['generative'] });
    const gen = v ? readExactDataRecord(v.generative, { required: ['prompt', 'refs'], optional: ['kind', 'defectKind'] }) : null;
    const refs = gen ? readDenseDataArray(gen.refs, LIMIT.maxGenerativeRefs) : null;
    if (!gen || !nonEmptyText(gen.prompt, LIMIT.maxGenerativePromptChars) || !refs || !refs.every(safeId)) return null;
    if (gen.kind !== undefined && !isPaidPatchKind(gen.kind)) return null;
    if (gen.defectKind !== undefined && (gen.kind !== 'surgical-repair' || !nonEmptyText(gen.defectKind, 80))) return null;
    return Object.freeze({
      generative: Object.freeze({
        prompt: gen.prompt,
        refs: Object.freeze([...refs]),
        ...(gen.kind !== undefined ? { kind: gen.kind } : {}),
        ...(typeof gen.defectKind === 'string' ? { defectKind: gen.defectKind } : {}),
      }),
    });
  }
  return null;
}

const LEVELS_CHANNELS = ['value', 'red', 'green', 'blue', 'alpha'] as const;
type CompiledAdjustOp = 'levels' | 'hue-saturation' | 'color-balance';
const isCompiledAdjustOp = (op: string): op is CompiledAdjustOp =>
  op === 'levels' || op === 'hue-saturation' || op === 'color-balance';

function identityLevelsChannel(): LevelsChannelState {
  return { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true };
}

/** Compiles the planner's flat scalars into the editor's own parameters, so preview and native Keep read one node. */
function compileFlatAdjustParams(op: CompiledAdjustOp, flat: Readonly<Record<string, AdjustmentParamValue>>): Record<string, AdjustmentParamValue> {
  const num = (key: string, fallback: number) => typeof flat[key] === 'number' ? flat[key] as number : fallback;
  if (op === 'levels') {
    const levels = Object.fromEntries(LEVELS_CHANNELS.map(channel => [channel, identityLevelsChannel()])) as LevelsMap;
    levels.value = { ...levels.value, lowInput: num('blackPoint', 0), highInput: num('whitePoint', 1), gamma: num('midtone', 1) };
    return { levels };
  }
  if (op === 'hue-saturation') {
    const index = Math.max(0, HUE_SATURATION_RANGES.indexOf(typeof flat.range === 'string' ? flat.range : 'all'));
    const band = (key: string) => HUE_SATURATION_RANGES.map((_, i) => i === index ? num(key, 0) : 0);
    return { hue: band('hue'), saturation: band('saturation'), lightness: band('lightness') };
  }
  // Warmer adds red and removes blue; a positive tint is magenta (the same sense as color-temperature).
  const zones = ['shadows', 'midtones', 'highlights'] as const;
  return {
    cyanRed: zones.map(zone => num(`${zone}Temp`, 0)),
    magentaGreen: zones.map(zone => 0 - num(`${zone}Tint`, 0) || 0),
    yellowBlue: zones.map(zone => 0 - num(`${zone}Temp`, 0) || 0),
    preserveLuminosity: true,
  };
}

const unitArray = (value: unknown, length: number): value is number[] =>
  Array.isArray(value) && value.length === length && value.every(item => finiteNum(item, -1, 1));

function compiledLevelsChannel(value: unknown): value is LevelsChannelState {
  const v = readExactDataRecord(value, { required: ['lowInput', 'highInput', 'gamma', 'lowOutput', 'highOutput', 'clampInput', 'clampOutput'] });
  return !!v && finiteNum(v.lowInput, 0, 1) && finiteNum(v.highInput, 0, 1) && finiteNum(v.gamma, 0.05, 10)
    && finiteNum(v.lowOutput, 0, 1) && finiteNum(v.highOutput, 0, 1)
    && typeof v.clampInput === 'boolean' && typeof v.clampOutput === 'boolean';
}

/**
 * A node already compiled by this parser (a saved or echoed program) re-parses to the same parameters. The editor's
 * optional `space` (levels) and `overlap` (hue-saturation) are kept when present: Ask steering writes them.
 */
function parseCompiledAdjustParams(op: CompiledAdjustOp, raw: unknown): Record<string, AdjustmentParamValue> | null {
  if (op === 'levels') {
    const v = readExactDataRecord(raw, { required: ['levels'], optional: ['space'] });
    const map = v && readExactDataRecord(v.levels, { required: [...LEVELS_CHANNELS] });
    if (!map || !LEVELS_CHANNELS.every(channel => compiledLevelsChannel(map[channel]))) return null;
    if (v.space !== undefined && v.space !== 'perceptual' && v.space !== 'linear') return null;
    return {
      levels: Object.fromEntries(LEVELS_CHANNELS.map(channel => [channel, { ...(map[channel] as LevelsChannelState) }])) as LevelsMap,
      ...(v.space !== undefined ? { space: v.space } : {}),
    };
  }
  if (op === 'hue-saturation') {
    const v = readExactDataRecord(raw, { required: ['hue', 'saturation', 'lightness'], optional: ['overlap'] });
    if (!v || !unitArray(v.hue, 7) || !unitArray(v.saturation, 7) || !unitArray(v.lightness, 7)) return null;
    if (v.overlap !== undefined && !finiteNum(v.overlap, 0, 1)) return null;
    return {
      hue: [...v.hue], saturation: [...v.saturation], lightness: [...v.lightness],
      ...(v.overlap !== undefined ? { overlap: v.overlap as number } : {}),
    };
  }
  const v = readExactDataRecord(raw, { required: ['cyanRed', 'magentaGreen', 'yellowBlue', 'preserveLuminosity'] });
  if (!v || !unitArray(v.cyanRed, 3) || !unitArray(v.magentaGreen, 3) || !unitArray(v.yellowBlue, 3)
    || typeof v.preserveLuminosity !== 'boolean') return null;
  return { cyanRed: [...v.cyanRed], magentaGreen: [...v.magentaGreen], yellowBlue: [...v.yellowBlue], preserveLuminosity: v.preserveLuminosity };
}

function isCompiledAdjustParams(op: CompiledAdjustOp, raw: unknown): boolean {
  if (!isExactDataRecord(raw)) return false;
  return op === 'levels' ? Object.hasOwn(raw, 'levels')
    : op === 'hue-saturation' ? Array.isArray(raw.hue) : Object.hasOwn(raw, 'cyanRed');
}

function parseAdjustmentNodeValue(
  value: unknown,
  allowedOps: readonly LayerProgramAdjustOp[] = LAYER_PROGRAM_PARSED_ADJUST_OPS,
): Readonly<{ type: AdjustmentOpType; params: Readonly<Record<string, AdjustmentParamValue>>; opacity?: number }> | null {
  const v = readExactDataRecord(value, { required: ['type', 'params'], optional: ['opacity'] });
  if (!v || typeof v.type !== 'string' || !(allowedOps as readonly string[]).includes(v.type)) return null;
  if (v.opacity !== undefined && v.opacity !== null && !finiteNum(v.opacity, 0, 1)) return null;
  const op = v.type as LayerProgramAdjustOp;
  const opacity = typeof v.opacity === 'number' ? { opacity: v.opacity } : {};
  if (isCompiledAdjustOp(op) && isCompiledAdjustParams(op, v.params)) {
    const compiled = parseCompiledAdjustParams(op, v.params);
    return compiled ? Object.freeze({ type: op, params: Object.freeze(compiled), ...opacity }) : null;
  }
  const rules = LAYER_PROGRAM_ADJUST_PARAM_RULES[op];
  const rawParams = readExactDataRecord(v.params, { required: [], optional: Object.keys(rules) });
  if (!rawParams) return null;
  const parsedParams: Record<string, AdjustmentParamValue> = {};
  for (const [key, val] of Object.entries(rawParams)) {
    // A strict schema sends every declared parameter; null means the operation default.
    if (val === null) continue;
    const rule = rules[key];
    if (!rule) return null;
    if (rule.kind === 'number') {
      if (!finiteNum(val, rule.min, rule.max)) return null;
      parsedParams[key] = val;
    } else if (rule.kind === 'integer') {
      if (!safeInt(val, rule.min, rule.max)) return null;
      parsedParams[key] = val;
    } else {
      if (typeof val !== 'string' || !rule.values.includes(val)) return null;
      parsedParams[key] = val;
    }
  }
  return Object.freeze({
    type: op,
    params: Object.freeze(isCompiledAdjustOp(op) ? compileFlatAdjustParams(op, parsedParams) : parsedParams),
    ...opacity,
  });
}

export function parseLayer(
  value: unknown,
  allowedAdjustOps: readonly LayerProgramAdjustOp[] = LAYER_PROGRAM_PARSED_ADJUST_OPS,
  options: LayerProgramParseOptions = {},
): Layer | null {
  if (!isExactDataRecord(value)) return null;
  if (value.kind === 'adjust') {
    const v = readExactDataRecord(value, { required: ['id', 'kind', 'where', 'node'], optional: ['protect'] });
    if (!v || !safeId(v.id)) return null;
    const where = parseLayerMatteExpr(v.where, 0, undefined, options);
    const protect = v.protect === undefined || v.protect === null ? undefined : parseLayerMatteExpr(v.protect, 0, undefined, options);
    const node = parseAdjustmentNodeValue(v.node, allowedAdjustOps);
    if (!where || (v.protect !== undefined && v.protect !== null && !protect) || !node) return null;
    return Object.freeze({
      id: v.id,
      kind: 'adjust' as const,
      where,
      ...(protect ? { protect } : {}),
      node,
    });
  }
  if (value.kind === 'patch') {
    const v = readExactDataRecord(value, { required: ['id', 'kind', 'where', 'source', 'detail'], optional: ['protect', 'over', 'blend'] });
    if (!v || !safeId(v.id)) return null;
    const where = parseLayerMatteExpr(v.where, 0, undefined, options);
    const protect = v.protect === undefined || v.protect === null ? undefined : parseLayerMatteExpr(v.protect, 0, undefined, options);
    const over = v.over === undefined || v.over === null ? undefined : safeId(v.over) ? v.over : null;
    const source = parseSource(v.source);
    const blend = v.blend === undefined || v.blend === null ? undefined : parseBlendSpec(v.blend);
    if (blend === null || !where || (v.protect !== undefined && v.protect !== null && !protect) || over === null || !source
      || typeof v.detail !== 'string' || !DETAIL_MODES.includes(v.detail as DetailTransferMode)) return null;
    return Object.freeze({
      id: v.id,
      kind: 'patch' as const,
      where,
      ...(protect ? { protect } : {}),
      ...(over ? { over } : {}),
      source,
      detail: v.detail as DetailTransferMode,
      ...(blend ? { blend: Object.freeze(blend) } : {}),
    });
  }
  return null;
}

function parseFrameExpansion(value: unknown): import('./layerProgramTypes').LayerFrameExpansion | null {
  const v = readExactDataRecord(value, { required: ['left', 'top', 'right', 'bottom'] });
  return v && safeInt(v.left, 0, MAX_PROJECT_DIMENSION) && safeInt(v.top, 0, MAX_PROJECT_DIMENSION)
    && safeInt(v.right, 0, MAX_PROJECT_DIMENSION) && safeInt(v.bottom, 0, MAX_PROJECT_DIMENSION)
    && v.left + v.top + v.right + v.bottom > 0
    ? Object.freeze({ left: v.left, top: v.top, right: v.right, bottom: v.bottom }) : null;
}

const FRAME_OPTIONAL_KEYS = ['subject', 'expand', 'mirror', 'keepReadable'];
const FRAME_MIRROR_AXES = ['horizontal', 'vertical'] as const;
const MAX_KEEP_READABLE_PARTS = 8;
const KEEP_READABLE_KINDS: ReadonlySet<string> = new Set(['mark', 'text', 'label', 'logo']);
const MIRROR_FRAME_ONLY_REJECTION = 'mirror only goes on a frame reframe; crop, straighten, perspective and upscale cannot be mirrored';

/** Absent (or null) mirror keys give an empty result, so an unmirrored frame parses to main's exact object. */
function parseFrameMirror(mirror: unknown, keepReadable: unknown):
  Readonly<{ mirror?: 'horizontal' | 'vertical'; keepReadable?: readonly PartId[] }> | null {
  const axis = mirror === undefined || mirror === null ? undefined
    : FRAME_MIRROR_AXES.find(value => value === mirror) ?? null;
  if (axis === null) return null;
  if (keepReadable === undefined || keepReadable === null) return axis ? { mirror: axis } : {};
  const ids = readDenseDataArray(keepReadable, MAX_KEEP_READABLE_PARTS);
  if (!axis || !ids || ids.length === 0 || !ids.every(safeId) || new Set(ids).size !== ids.length) return null;
  return { mirror: axis, keepReadable: Object.freeze([...ids]) };
}

function describeFrameMirrorRejection(mirror: unknown, keepReadable: unknown): string | null {
  if (parseFrameMirror(mirror, keepReadable)) return null;
  if (mirror !== undefined && mirror !== null && !FRAME_MIRROR_AXES.some(value => value === mirror)) {
    return 'reframe.mirror must be "horizontal" or "vertical"';
  }
  if (mirror === undefined || mirror === null) return 'reframe.keepReadable needs reframe.mirror; it only keeps text readable in a mirrored frame';
  return `reframe.keepReadable must list 1 to ${MAX_KEEP_READABLE_PARTS} different part ids`;
}

/**
 * A mirrored frame flips the photo before it is framed. Layers after the frame are placed through the same flip (the
 * runner mirrors parts and permission before the frame warp); a keepReadable part must be a known mark, text, label
 * or logo clear of the product, because its unflipped pixels are copied to the mirrored place.
 */
function mirrorAdmitted(
  reframe: ReframeSpec | null,
  knownParts: ReadonlySet<PartId>,
  scene: LayerProgramWireScene,
  onRejection?: (reason: string) => void,
): boolean {
  if (reframe?.kind !== 'frame' || !reframe.mirror) return true;
  const reject = (reason: string) => { onRejection?.(reason); return false; };
  const products = scene.parts.filter(part => part.kind === 'product' && part.reliable);
  for (const id of reframe.keepReadable ?? []) {
    const part = scene.parts.find(candidate => candidate.id === id);
    if (!part && !knownParts.has(id)) return reject(`keepReadable names unknown part ${id}`);
    if (part && !KEEP_READABLE_KINDS.has(part.kind)) {
      return reject(`keepReadable part ${id} is a ${part.kind}; only marks, text, labels and logos are kept readable`);
    }
    if (part && products.some(product => normRectsOverlap(product.box, part.box))) {
      return reject(`keepReadable part ${id} overlaps the product; keeping it unflipped would move product pixels`);
    }
  }
  return true;
}

function normRectsOverlap(a: NormRect, b: NormRect): boolean {
  return a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
}

export function parseReframeSpec(value: unknown): ReframeSpec | null {
  if (!isExactDataRecord(value)) return null;
  switch (value.kind) {
    case 'frame': {
      const v = readExactDataRecord(value, { required: ['kind', 'width', 'height', 'square', 'margin', 'marginPixels', 'padding'], optional: FRAME_OPTIONAL_KEYS });
      if (!v || !safeInt(v.width, 0, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 0, MAX_PROJECT_DIMENSION) || typeof v.square !== 'boolean') return null;
      const mirror = parseFrameMirror(v.mirror, v.keepReadable);
      if (!mirror) return null;
      const margin = v.margin === null ? null : finiteNum(v.margin, 0, 0.49) ? v.margin : undefined;
      const marginPixels = v.marginPixels === null ? null : safeInt(v.marginPixels, 0, MAX_PROJECT_DIMENSION) ? v.marginPixels : undefined;
      if (margin === undefined || marginPixels === undefined) return null;
      const subject = v.subject === undefined || v.subject === null ? undefined : parseMatteExpr(v.subject);
      if (v.subject !== undefined && v.subject !== null && !subject) return null;
      const padding = v.padding === 'transparent' || v.padding === 'auto' ? v.padding : parseRgb(v.padding);
      if (!padding) return null;
      const expand = v.expand === undefined || v.expand === null ? null : parseFrameExpansion(v.expand);
      if (v.expand != null && (!expand || subject || v.width !== 0 || v.height !== 0
        || v.square || margin !== null || marginPixels !== null)) return null;
      return Object.freeze({
        kind: 'frame' as const,
        width: v.width,
        height: v.height,
        square: v.square,
        margin,
        marginPixels,
        ...(subject ? { subject } : {}),
        ...(expand ? { expand } : {}),
        padding,
        ...(mirror.mirror ? { mirror: mirror.mirror } : {}),
        ...(mirror.keepReadable ? { keepReadable: mirror.keepReadable } : {}),
      });
    }
    case 'crop': {
      const v = readExactDataRecord(value, { required: ['kind', 'box', 'width', 'height', 'margin', 'padding'], optional: ['native'] });
      if (!v || !safeInt(v.width, 0, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 0, MAX_PROJECT_DIMENSION)
        || (v.width === 0) !== (v.height === 0) || !finiteNum(v.margin, 0, 0.49)
        || (v.native !== undefined && v.native !== null && typeof v.native !== 'boolean')) return null;
      const box = parseNormRect(v.box);
      const padding = v.padding === 'refuse' || v.padding === 'auto' ? v.padding : parseRgb(v.padding);
      if (!box || !padding) return null;
      return Object.freeze({ kind: 'crop', box, width: v.width, height: v.height,
        ...(v.native === true ? { native: true } : {}), margin: v.margin, padding });
    }
    case 'straighten': {
      const v = readExactDataRecord(value, { required: ['kind', 'width', 'height', 'rotationDegrees'] });
      if (!v || !safeInt(v.width, 0, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 0, MAX_PROJECT_DIMENSION)) return null;
      const rotationDegrees = v.rotationDegrees === null
        ? null
        : finiteNum(v.rotationDegrees, -GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES)
          ? v.rotationDegrees
          : undefined;
      if (rotationDegrees === undefined) return null;
      return Object.freeze({ kind: 'straighten' as const, width: v.width, height: v.height, rotationDegrees });
    }
    case 'perspective': {
      const v = readExactDataRecord(value, { required: ['kind', 'width', 'height'] });
      if (!v || !safeInt(v.width, 0, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 0, MAX_PROJECT_DIMENSION)
        || (v.width === 0) !== (v.height === 0)) return null;
      return Object.freeze({ kind: 'perspective', width: v.width, height: v.height });
    }
    case 'upscale': {
      const v = readExactDataRecord(value, { required: ['kind', 'scale', 'width', 'height'] });
      if (!v || !finiteNum(v.scale, 1, UPSCALE_MODEL_SCALE)
        || !safeInt(v.width, 0, MAX_PROJECT_DIMENSION) || !safeInt(v.height, 0, MAX_PROJECT_DIMENSION)) return null;
      return Object.freeze({ kind: 'upscale' as const, scale: v.scale, width: v.width, height: v.height });
    }
    default:
      return null;
  }
}

function parseLayerIntents(value: unknown): readonly LayerIntent[] | null {
  const arr = readDenseDataArray(value, LIMIT.maxIntents);
  if (!arr) return null;
  const seen = new Set<string>();
  const out: LayerIntent[] = [];
  for (const item of arr) {
    const v = readExactDataRecord(item, { required: ['id', 'say', 'layerId'] });
    if (!v || !safeId(v.id) || seen.has(v.id) || !nonEmptyText(v.say, LIMIT.maxIntentChars) || !safeId(v.layerId)) return null;
    seen.add(v.id);
    out.push(Object.freeze({ id: v.id, say: v.say, layerId: v.layerId }));
  }
  return Object.freeze(out);
}

function parseNamedPartQueries(value: unknown): readonly NamedPartQuery[] | null {
  const arr = readDenseDataArray(value, LIMIT.maxQueries);
  if (!arr) return null;
  const seen = new Set<string>();
  const out: NamedPartQuery[] = [];
  for (const item of arr) {
    const v = readExactDataRecord(item, { required: ['id', 'query'] });
    const query = v ? parsePartQuery(v.query) : null;
    if (!v || !safeId(v.id) || seen.has(v.id) || !query) return null;
    seen.add(v.id);
    out.push(Object.freeze({ id: v.id, query }));
  }
  return Object.freeze(out);
}

function parseAttempts(value: unknown): readonly Attempt[] | null {
  const arr = readDenseDataArray(value, LIMIT.maxAttempts);
  if (!arr) return null;
  const out: Attempt[] = [];
  for (const item of arr) {
    const v = readExactDataRecord(item, {
      required: ['attemptId', 'layerId', 'rung', 'sourceKind', 'outcome'],
      optional: ['reason', 'costMicros', 'inputDigest', 'replacementLayerIds'],
    });
    if (!v || !safeId(v.attemptId) || !safeId(v.layerId) || !nonEmptyText(v.rung, 120) || !nonEmptyText(v.sourceKind, 80)
      || typeof v.outcome !== 'string' || !ATTEMPT_OUTCOMES.includes(v.outcome as AttemptOutcome)) return null;
    if (v.reason !== undefined && !nonEmptyText(v.reason, LIMIT.maxReasonChars)) return null;
    if (v.costMicros !== undefined && !safeInt(v.costMicros, 0, 100_000_000)) return null;
    if (v.inputDigest !== undefined && (typeof v.inputDigest !== 'string' || !SHA256_RE.test(v.inputDigest))) return null;
    const replacements = v.replacementLayerIds === undefined ? undefined : readDenseDataArray(v.replacementLayerIds, LIMIT.maxReplacementLayers);
    if (replacements === null || replacements && (!replacements.length || !replacements.every(safeId)
      || new Set(replacements).size !== replacements.length || v.outcome !== 'applied')) return null;
    out.push(Object.freeze({
      attemptId: v.attemptId,
      layerId: v.layerId,
      rung: v.rung,
      sourceKind: v.sourceKind,
      outcome: v.outcome as AttemptOutcome,
      ...(typeof v.reason === 'string' ? { reason: v.reason } : {}),
      ...(typeof v.costMicros === 'number' ? { costMicros: v.costMicros } : {}),
      ...(typeof v.inputDigest === 'string' ? { inputDigest: v.inputDigest } : {}),
      ...(replacements ? { replacementLayerIds: Object.freeze(replacements.filter(safeId)) } : {}),
    }));
  }
  return Object.freeze(out);
}

export function parseDoubt(value: unknown): Doubt | null {
  const v = readExactDataRecord(value, { required: ['layerId', 'primitive', 'about', 'box', 'from', 'gating', 'note'] });
  if (!v || !safeId(v.layerId)
    || typeof v.primitive !== 'string' || !PRIMITIVES.includes(v.primitive as Primitive)
    || typeof v.about !== 'string' || !DOUBT_ABOUTS.includes(v.about as DoubtAbout)
    || typeof v.from !== 'string' || !DOUBT_ORIGINS.includes(v.from as DoubtOrigin)
    || typeof v.gating !== 'boolean' || !nonEmptyText(v.note, LIMIT.maxReasonChars)) return null;
  const box = v.box === null ? null : parseNormRect(v.box);
  if (v.box !== null && !box) return null;
  return Object.freeze({
    layerId: v.layerId,
    primitive: v.primitive as Primitive,
    about: v.about as DoubtAbout,
    box,
    from: v.from as DoubtOrigin,
    gating: v.gating,
    note: v.note,
  });
}

function collectRects(expr: MatteExpr, out: NormRect[]): NormRect[] {
  if ('rect' in expr) out.push(expr.rect);
  else if ('union' in expr) for (const item of expr.union) collectRects(item, out);
  else if ('intersect' in expr) for (const item of expr.intersect) collectRects(item, out);
  else if ('minus' in expr) for (const item of expr.minus) collectRects(item, out);
  else if ('ring' in expr) collectRects(expr.ring, out);
  else if ('holesOf' in expr) collectRects(expr.holesOf, out);
  else if ('not' in expr) collectRects(expr.not, out);
  return out;
}

/**
 * Every `{ rect }` leaf in a layer's `where`/`protect`. The reframe subject is not read: `parseReframeSpec` never admits
 * a rect, so a program with one there is refused by every parse and cannot reach a host re-parse.
 */
export function layerProgramRectLeaves(program: LayerProgram): readonly NormRect[] {
  const out: NormRect[] = [];
  for (const layer of [...program.pre, ...program.post]) {
    collectRects(layer.where, out);
    if (layer.protect) collectRects(layer.protect, out);
  }
  return out;
}

/**
 * True when a layer's `where`/`protect` holds a `{ rect }` leaf. Model replies never parse with a rect, so a program
 * carrying one was compiled on-device (role method, recorded automation): its host re-parses may pass `allowRect`,
 * and a program without one keeps refusing it.
 */
export function layerProgramCarriesRect(program: LayerProgram): boolean {
  return layerProgramRectLeaves(program).length > 0;
}

/** Parses a whole program; pass `{ allowRect: true }` only for a host-compiled program (see `LayerProgramParseOptions`). */
export function parseLayerProgram(value: unknown, options: LayerProgramParseOptions = {}): LayerProgram | null {
  const v = readExactDataRecord(value, {
    required: ['programId', 'sourceSha256', 'steerEpoch', 'intent', 'queries', 'pre', 'reframe', 'post', 'attempts'],
  });
  if (!v || !safeId(v.programId) || typeof v.sourceSha256 !== 'string' || !SHA256_RE.test(v.sourceSha256)
    || !safeInt(v.steerEpoch, 0, 10_000)) return null;
  const intent = parseLayerIntents(v.intent);
  const queries = parseNamedPartQueries(v.queries);
  const rawPre = readDenseDataArray(v.pre, LIMIT.maxPreLayers);
  const rawPost = readDenseDataArray(v.post, LIMIT.maxPostLayers);
  const attempts = parseAttempts(v.attempts);
  if (!intent || !queries || !rawPre || !rawPost || !attempts) return null;
  const pre = rawPre.map(item => parseLayer(item, undefined, options));
  const post = rawPost.map(item => parseLayer(item, undefined, options));
  const reframe = v.reframe === null ? null : parseReframeSpec(v.reframe);
  if (pre.some(l => l === null) || post.some(l => l === null) || (v.reframe !== null && !reframe)) return null;
  const program = Object.freeze({
    programId: v.programId,
    sourceSha256: v.sourceSha256,
    steerEpoch: v.steerEpoch,
    intent,
    queries,
    pre: Object.freeze(pre as Layer[]),
    reframe,
    post: Object.freeze(post as Layer[]),
    attempts,
  });
  return perspectiveProgramScopeAllowed(program) ? program : null;
}

/** Describe a rejected host program using field names and limits only. */
export function describeLayerProgramRejection(program: LayerProgram): string {
  if (!parseLayerIntents(program.intent)) return 'Invalid intent list.';
  if (!parseNamedPartQueries(program.queries)) return 'Invalid part query list.';
  if (!parseAttempts(program.attempts)) return 'Invalid repair attempt list.';
  for (const section of ['pre', 'post'] as const) {
    if (program[section].length > (section === 'pre' ? LIMIT.maxPreLayers : LIMIT.maxPostLayers)) {
      return `${section} exceeds the layer limit.`;
    }
    for (const [index, layer] of program[section].entries()) {
      for (const field of ['where', 'protect'] as const) {
        const matte = layer[field];
        if (!matte) continue;
        let tooDeep = false;
        if (!parseLayerMatteExpr(matte, 0, () => { tooDeep = true; })) {
          return `${section}[${index}].${field} ${tooDeep ? `exceeds matte depth ${LIMIT.maxMatteDepth}` : 'contains an invalid matte'}.`;
        }
      }
      if (!parseLayer(layer)) return `${section}[${index}] contains an invalid layer.`;
    }
  }
  if (program.reframe && !parseReframeSpec(program.reframe)) return 'Invalid reframe.';
  return 'Invalid program metadata.';
}

function parsePerspectiveCompound(value: unknown): PerspectiveCompoundRequest | null {
  if (!isExactDataRecord(value)) return null;
  if (value.kind === 'tone') {
    const tone = readExactDataRecord(value, { required: ['kind', 'position'] });
    return tone?.position === 'pre' || tone?.position === 'post'
      ? Object.freeze({ kind: 'tone', position: tone.position }) : null;
  }
  if (value.kind !== 'output-crop') return null;
  const crop = readExactDataRecord(value, { required: ['kind', 'width', 'height'] });
  const size = crop && parseSize({ width: crop.width, height: crop.height });
  return size ? Object.freeze({ kind: 'output-crop', ...size }) : null;
}

/** Why perspectivePlanAdmitted refused: the request needs the perspective frame, or the frame needs the program to itself. */
function perspectiveRejection(scene: LayerProgramWireScene, reframe: ReframeSpec | null): string {
  if (reframe?.kind !== 'perspective') return 'this request asks for a perspective correction; keep the perspective reframe';
  if (!scene.perspective || scene.hasUserMask) return 'perspective reframe is unavailable for this scene';
  return scene.perspectiveCompound
    ? 'perspective reframe must match the requested size and tone layers exactly; follow the reframe description'
    : 'perspective reframe runs alone here; remove the other layers and queries, or drop the perspective reframe';
}

function perspectivePlanAdmitted(
  scene: LayerProgramWireScene,
  reframe: ReframeSpec | null,
  pre: readonly Layer[],
  post: readonly Layer[],
  queryCount: number,
): boolean {
  const compound = scene.perspectiveCompound;
  if (reframe?.kind !== 'perspective') return !compound;
  if (!scene.perspective || scene.hasUserMask || queryCount) return false;
  if (compound?.kind === 'output-crop') {
    return reframe.width === compound.width && reframe.height === compound.height && !pre.length && !post.length;
  }
  if (reframe.width || reframe.height) return false;
  if (!compound) return !pre.length && !post.length;
  const [tone, other] = compound.position === 'pre' ? [pre, post] : [post, pre];
  return !other.length && tone.length > 0 && tone.every(isPerspectiveToneLayer);
}

function parseWireScene(value: unknown): LayerProgramWireScene | null {
  const v = readExactDataRecord(value, {
    required: ['native', 'working', 'backdrop', 'subject', 'tilt', 'corners', 'logoReference', 'upscale', 'parts'],
    optional: [
      'hasUserMask', 'perspective', 'perspectiveCompound', 'markRemoval', 'localSkills', 'localSkillSegmentation', 'semanticSegmentation', 'toneReference',
      'inpaintDonorAvailable', 'inpaintLamaAvailable', 'generativeEditAvailable', 'compressionArtefacts', 'qualifiedMethods',
    ],
  });
  if (!v) return null;
  const native = parseSize(v.native);
  const working = parseSize(v.working);
  if (!native || !working || !['plain', 'transparent', 'uncertain'].includes(String(v.backdrop))) return null;
  const subject = v.subject === null ? null : parsePixelRect(v.subject);
  if (v.subject !== null && !subject) return null;
  if (v.tilt !== null && !finiteNum(v.tilt, -45, 45)) return null;
  const rawCorners = readDenseDataArray(v.corners, GENERAL_IMAGE_OPERATION_CORNERS.length);
  if (!rawCorners || !rawCorners.every((c): c is OperationCorner => typeof c === 'string' && (GENERAL_IMAGE_OPERATION_CORNERS as readonly string[]).includes(c))) return null;
  if (typeof v.logoReference !== 'boolean' || typeof v.upscale !== 'boolean') return null;
  if (v.toneReference !== undefined && v.toneReference !== true) return null;
  if (v.hasUserMask !== undefined && v.hasUserMask !== true) return null;
  if (v.perspective !== undefined && v.perspective !== true) return null;
  const perspectiveCompound = v.perspectiveCompound === undefined ? null : parsePerspectiveCompound(v.perspectiveCompound);
  if (v.perspectiveCompound !== undefined && (!perspectiveCompound || !v.perspective || v.hasUserMask || v.logoReference)) return null;
  if (v.markRemoval !== undefined && v.markRemoval !== true) return null;
  if (v.localSkills !== undefined && v.localSkills !== 'evaluation' && v.localSkills !== 'qualified') return null;
  if (v.localSkillSegmentation !== undefined && v.localSkillSegmentation !== true) return null;
  if (v.semanticSegmentation !== undefined && v.semanticSegmentation !== true) return null;
  if (v.inpaintDonorAvailable !== undefined && v.inpaintDonorAvailable !== true) return null;
  if (v.inpaintLamaAvailable !== undefined && v.inpaintLamaAvailable !== true) return null;
  if (v.generativeEditAvailable !== undefined && v.generativeEditAvailable !== true) return null;
  if (v.compressionArtefacts !== undefined && v.compressionArtefacts !== true) return null;

  const rawParts = readDenseDataArray(v.parts, LIMIT.maxSceneParts);
  if (!rawParts) return null;
  const seenIds = new Set<string>();
  const seenPicks = new Set<number>();
  const parts: LayerProgramWirePart[] = [];
  for (const item of rawParts) {
    const p = readExactDataRecord(item, {
      required: ['id', 'kind', 'label', 'box', 'reliable'], optional: ['pick', 'surfaceKind', 'luma', 'rgb', 'periodic', 'reflective'],
    });
    const box = p ? parseNormRect(p.box) : null;
    if (!p || !safeId(p.id) || seenIds.has(p.id) || !nonEmptyText(p.kind, 48) || !nonEmptyText(p.label, 120)
      || !box || typeof p.reliable !== 'boolean') return null;
    if (p.pick !== undefined && (!safeInt(p.pick, 1, LIMIT.maxSceneParts) || seenPicks.has(p.pick))) return null;
    if (p.surfaceKind !== undefined && !nonEmptyText(p.surfaceKind, 48)) return null;
    const rgb = p.rgb === undefined ? null : parseRgb(p.rgb);
    if ((p.luma === undefined) !== (p.rgb === undefined) || (p.luma !== undefined && !safeInt(p.luma, 0, 255))
      || (p.rgb !== undefined && !rgb)) return null;
    if ((p.periodic !== undefined && p.periodic !== true) || (p.reflective !== undefined && p.reflective !== true)) return null;
    seenIds.add(p.id);
    if (typeof p.pick === 'number') seenPicks.add(p.pick);
    parts.push(Object.freeze({
      ...(typeof p.pick === 'number' ? { pick: p.pick } : {}),
      id: p.id,
      kind: p.kind,
      label: p.label,
      box,
      reliable: p.reliable,
      ...(typeof p.surfaceKind === 'string' ? { surfaceKind: p.surfaceKind } : {}),
      ...(typeof p.luma === 'number' && rgb ? { luma: p.luma, rgb } : {}),
      ...(p.periodic === true ? { periodic: true as const } : {}),
      ...(p.reflective === true ? { reflective: true as const } : {}),
    }));
  }

  let qualifiedMethods: readonly LayerProgramWireQualifiedMethod[] | undefined;
  if (v.qualifiedMethods !== undefined) {
    const rawMethods = readDenseDataArray(v.qualifiedMethods, LIMIT.maxQualifiedMethods);
    if (!rawMethods) return null;
    const parsedMethods: LayerProgramWireQualifiedMethod[] = [];
    for (const item of rawMethods) {
      const m = readExactDataRecord(item, { required: ['methodId', 'name', 'summary'] });
      if (!m || !safeId(m.methodId) || !nonEmptyText(m.name, 120) || !nonEmptyText(m.summary, 240)) return null;
      parsedMethods.push(Object.freeze({ methodId: m.methodId, name: m.name, summary: m.summary }));
    }
    qualifiedMethods = Object.freeze(parsedMethods);
  }

  return Object.freeze({
    native,
    working,
    backdrop: v.backdrop as LayerProgramWireScene['backdrop'],
    subject,
    tilt: v.tilt as number | null,
    corners: Object.freeze([...rawCorners]),
    logoReference: v.logoReference,
    ...(v.toneReference ? { toneReference: true as const } : {}),
    upscale: v.upscale,
    ...(v.perspective ? { perspective: true as const } : {}),
    ...(perspectiveCompound ? { perspectiveCompound } : {}),
    ...(v.hasUserMask ? { hasUserMask: true as const } : {}),
    ...(v.markRemoval ? { markRemoval: true as const } : {}),
    ...(v.localSkills ? { localSkills: v.localSkills } : {}),
    ...(v.localSkillSegmentation ? { localSkillSegmentation: true as const } : {}),
    ...(v.semanticSegmentation ? { semanticSegmentation: true as const } : {}),
    ...(v.inpaintDonorAvailable ? { inpaintDonorAvailable: true as const } : {}),
    ...(v.inpaintLamaAvailable ? { inpaintLamaAvailable: true as const } : {}),
    ...(v.generativeEditAvailable ? { generativeEditAvailable: true as const } : {}),
    ...(v.compressionArtefacts ? { compressionArtefacts: true as const } : {}),
    parts: Object.freeze(parts),
    ...(qualifiedMethods ? { qualifiedMethods } : {}),
  });
}

/** A wire failure brief: 1..3 entries whose every field is from failureBrief.ts's closed tables, or null. */
function parseFailureBrief(value: unknown): readonly FailureBriefEntry[] | null {
  const raw = readDenseDataArray(value, FAILURE_BRIEF_MAX_ENTRIES);
  if (!raw?.length) return null;
  const entries: FailureBriefEntry[] = [];
  for (const item of raw) {
    const e = readExactDataRecord(item, { required: ['source', 'code', 'count', 'avoid'] });
    const code = e && (FAILURE_BRIEF_CODES as readonly unknown[]).includes(e.code) ? e.code as FailureBriefCode : null;
    if (!e || !code || !(FAILURE_BRIEF_SOURCES as readonly unknown[]).includes(e.source)
      || !safeInt(e.count, 1, FAILURE_BRIEF_MAX_COUNT) || e.avoid !== FAILURE_BRIEF_AVOID[code]) return null;
    entries.push(Object.freeze({ source: e.source as FailureBriefSource, code, count: e.count, avoid: FAILURE_BRIEF_AVOID[code] }));
  }
  return Object.freeze(entries);
}

export function parseGeneralImageLayerProgramContext(value: unknown): GeneralImageLayerProgramContext | null {
  const v = readExactDataRecord(value, {
    required: ['mode', 'scene', 'refusedRungs'],
    optional: ['narrowAdjustSubset', 'currentProgram', 'startingProgram', 'startingProgramInfo', 'repair', 'point', 'steer', 'review'],
  });
  if (!v || !['plan', 'point', 'repair', 'diff', 'review'].includes(String(v.mode))) return null;
  const mode = v.mode as GeneralImageLayerProgramMode;
  const scene = parseWireScene(v.scene);
  const rawRefused = readDenseDataArray(v.refusedRungs, LIMIT.maxRefusedRungs);
  if (!scene || !rawRefused || !rawRefused.every((item): item is string => nonEmptyText(item, 120))) return null;
  if (v.narrowAdjustSubset !== undefined && v.narrowAdjustSubset !== true) return null;
  const currentProgram = v.currentProgram === undefined ? undefined : parseLayerProgram(v.currentProgram);
  if (v.currentProgram !== undefined && !currentProgram) return null;
  const startingProgram = v.startingProgram === undefined ? undefined : parseLayerProgram(v.startingProgram);
  if (v.startingProgram !== undefined && !startingProgram) return null;

  let startingProgramInfo: LayerProgramStartingProgramInfo | undefined;
  if (v.startingProgramInfo !== undefined) {
    const info = readExactDataRecord(v.startingProgramInfo, {
      required: ['templateId', 'name', 'summary', 'matchScore', 'matchedRoles'],
    });
    const rawRoles = info ? readDenseDataArray(info.matchedRoles, 16) : null;
    if (
      !info
      || !safeId(info.templateId)
      || !nonEmptyText(info.name, 120)
      || !nonEmptyText(info.summary, 240)
      || !finiteNum(info.matchScore, 0, 1)
      || !rawRoles
      || !rawRoles.every(safeId)
    ) {
      return null;
    }
    startingProgramInfo = Object.freeze({
      templateId: info.templateId,
      name: info.name,
      summary: info.summary,
      matchScore: info.matchScore,
      matchedRoles: Object.freeze([...rawRoles]),
    });
  }
  if ((startingProgram || startingProgramInfo) && mode !== 'plan') return null;

  let repair: LayerProgramRepairContext | undefined;
  if (v.repair !== undefined) {
    const r = readExactDataRecord(v.repair, { required: ['targetLayerId', 'doubt', 'triedRungs', 'frozenLayerIds', 'replayLayerIds'], optional: ['failedSources', 'openFindingId', 'openFindings', 'failureBrief'] });
    const doubt = r ? parseDoubt(r.doubt) : null;
    const tried = r ? readDenseDataArray(r.triedRungs, LIMIT.maxAttempts) : null;
    const frozen = r ? readDenseDataArray(r.frozenLayerIds, LIMIT.maxPreLayers + LIMIT.maxPostLayers) : null;
    const replay = r ? readDenseDataArray(r.replayLayerIds, LIMIT.maxPreLayers + LIMIT.maxPostLayers) : null;
    if (!r || !safeId(r.targetLayerId) || !doubt || !tried || !tried.every((s): s is string => nonEmptyText(s, 120))
      || !frozen || !frozen.every(safeId) || !replay || !replay.every(safeId)) return null;
    const failed = r.failedSources === undefined ? undefined : readDenseDataArray(r.failedSources, LIMIT.maxRefusedRungs);
    if (failed === null || failed && !failed.every((entry): entry is string => nonEmptyText(entry, 80))
      || r.openFindingId !== undefined && !safeId(r.openFindingId)) return null;
    const openFindings = r.openFindings === undefined ? undefined : parseRepairFindings(r.openFindings, currentProgram);
    if (openFindings === null || openFindings && !openFindings.some(finding =>
      finding.findingId === r.openFindingId && finding.targetLayerId === r.targetLayerId)) return null;
    const failureBrief = r.failureBrief === undefined ? undefined : parseFailureBrief(r.failureBrief);
    if (failureBrief === null) return null;
    repair = Object.freeze({
      ...(openFindings ? { openFindings } : {}),
      ...(failed ? { failedSources: Object.freeze(failed as string[]) } : {}),
      ...(safeId(r.openFindingId) ? { openFindingId: r.openFindingId } : {}),
      targetLayerId: r.targetLayerId,
      doubt,
      triedRungs: Object.freeze([...tried]),
      frozenLayerIds: Object.freeze([...frozen]),
      replayLayerIds: Object.freeze([...replay]),
      ...(failureBrief ? { failureBrief } : {}),
    });
  }

  let point: LayerProgramPointContext | undefined;
  if (v.point !== undefined) {
    const p = readExactDataRecord(v.point, { required: ['queryId', 'query', 'candidatePicks'] });
    const query = p ? parsePartQuery(p.query) : null;
    const rawCandidates = p ? readDenseDataArray(p.candidatePicks, LIMIT.maxPointCandidates) : null;
    if (!p || !safeId(p.queryId) || !query || !rawCandidates || rawCandidates.length < 1) return null;
    const candidates: LayerProgramPointCandidate[] = [];
    for (const item of rawCandidates) {
      const c = readExactDataRecord(item, { required: ['pick', 'label', 'box'] });
      const box = c ? parseNormRect(c.box) : null;
      if (!c || !safeInt(c.pick, 1, LIMIT.maxSceneParts) || !nonEmptyText(c.label, 120) || !box) return null;
      candidates.push(Object.freeze({ pick: c.pick, label: c.label, box }));
    }
    point = Object.freeze({ queryId: p.queryId, query, candidatePicks: Object.freeze(candidates) });
  }

  let steer: LayerProgramSteerContext | undefined;
  if (v.steer !== undefined) {
    const s = readExactDataRecord(v.steer, { required: ['direction', 'steerEpoch'] });
    if (!s || !nonEmptyText(s.direction, 1000) || !safeInt(s.steerEpoch, 1, 10_000)) return null;
    steer = Object.freeze({ direction: s.direction, steerEpoch: s.steerEpoch });
  }

  let review: LayerProgramReviewContext | undefined;
  if (v.review !== undefined) {
    const rv = readExactDataRecord(v.review, {
      required: ['instructions', 'allowedLayerIds'],
      optional: ['candidateLabels', 'candidateRejections', 'groundingQuestions', 'deltaReview'],
    });
    const rawIds = rv ? readDenseDataArray(rv.allowedLayerIds, LIMIT.maxPreLayers + LIMIT.maxPostLayers + 2) : null;
    if (!rv || !nonEmptyText(rv.instructions, LIMIT.maxReviewInstructionChars) || !rawIds || !rawIds.every(safeId)) return null;
    const labels = rv.candidateLabels === undefined ? null : readDenseDataArray(rv.candidateLabels, CANDIDATE_LABELS.length);
    if (rv.candidateLabels !== undefined && (
      mode !== 'review' || rawIds.length !== 1 || !labels || labels.length < 2
      || new Set(labels).size !== labels.length || !labels.every(label => CANDIDATE_LABELS.includes(label as CandidateLabel))
    )) return null;
    if (rv.candidateRejections !== undefined && (!labels || rv.candidateRejections !== true)) return null;
    let groundingQuestions: readonly ReviewGroundingQuestion[] | undefined;
    if (rv.groundingQuestions !== undefined) {
      const raw = readDenseDataArray(rv.groundingQuestions, LIMIT.maxGroundingQuestions);
      if (mode !== 'review' || labels || !raw?.length) return null;
      const questions: ReviewGroundingQuestion[] = [];
      for (const item of raw) {
        const q = readExactDataRecord(item, { required: ['queryId', 'layerId', 'noun', 'candidates'] });
        const rawCandidates = q && readDenseDataArray(q.candidates, LIMIT.maxPointCandidates);
        if (!q || !safeId(q.queryId) || !safeId(q.layerId) || !rawIds.includes(q.layerId)
          || !nonEmptyText(q.noun, LIMIT.maxReasonChars) || !rawCandidates || rawCandidates.length < 2
          || questions.some(question => question.queryId === q.queryId)) return null;
        const candidates: LayerProgramPointCandidate[] = [];
        for (const item of rawCandidates) {
          const candidate = readExactDataRecord(item, { required: ['pick', 'label', 'box'] });
          const box = candidate && parseNormRect(candidate.box);
          if (!candidate || !safeInt(candidate.pick, 1, LIMIT.maxSceneParts) || !nonEmptyText(candidate.label, 120)
            || !box || candidates.some(part => part.pick === candidate.pick)) return null;
          candidates.push({ pick: candidate.pick, label: candidate.label, box });
        }
        questions.push({ queryId: q.queryId, layerId: q.layerId, noun: q.noun, candidates });
      }
      groundingQuestions = questions;
    }
    let deltaReview: DeltaReviewContext | undefined;
    if (rv.deltaReview !== undefined) {
      const delta = readExactDataRecord(rv.deltaReview, { required: ['openFindings', 'changedBox'] });
      const changedBox = delta && parseNormRect(delta.changedBox);
      const entries = delta && readDenseDataArray(delta.openFindings, LIMIT.maxDoubts);
      if (mode !== 'review' || !changedBox || !entries?.length || labels || groundingQuestions) return null;
      const openFindings: DeltaReviewContext['openFindings'][number][] = [];
      for (const item of entries) {
        const finding = readExactDataRecord(item, { required: ['findingId', 'layerId', 'primitive', 'about', 'box', 'note'] });
        if (!finding || !safeId(finding.findingId)) return null;
        const doubt = parseDoubt({
          layerId: finding.layerId, primitive: finding.primitive, about: finding.about, box: finding.box,
          note: finding.note, from: 'review', gating: false,
        });
        if (!doubt || !rawIds.includes(doubt.layerId) || openFindings.some(old => old.findingId === finding.findingId)) return null;
        const { layerId, primitive, about, box, note } = doubt;
        openFindings.push({ findingId: finding.findingId, layerId, primitive, about, box, note });
      }
      deltaReview = { openFindings, changedBox };
    }
    review = Object.freeze({
      instructions: rv.instructions,
      allowedLayerIds: Object.freeze([...rawIds]),
      ...(labels ? { candidateLabels: Object.freeze(labels as CandidateLabel[]) } : {}),
      ...(rv.candidateRejections ? { candidateRejections: true as const } : {}),
      ...(groundingQuestions ? { groundingQuestions } : {}),
      ...(deltaReview ? { deltaReview } : {}),
    });
  }

  if (mode === 'repair' && (!repair || !currentProgram)) return null;
  if (mode === 'point' && !point) return null;
  if (mode === 'diff' && (!steer || !currentProgram)) return null;
  if (mode === 'review' && !review) return null;

  return Object.freeze({
    mode,
    scene,
    ...(v.narrowAdjustSubset ? { narrowAdjustSubset: true as const } : {}),
    refusedRungs: Object.freeze([...rawRefused]),
    ...(currentProgram ? { currentProgram } : {}),
    ...(startingProgram ? { startingProgram } : {}),
    ...(startingProgramInfo ? { startingProgramInfo } : {}),
    ...(repair ? { repair } : {}),
    ...(point ? { point } : {}),
    ...(steer ? { steer } : {}),
    ...(review ? { review } : {}),
  });
}

export function layerProgramFindingTarget(program: LayerProgram, layerId: string): string | null {
  if (layerId === 'reframe' || layerId === '__reframe__') return program.reframe ? layerId : null;
  const layers = [...program.pre, ...program.post];
  const seen = new Set<string>();
  while (!seen.has(layerId)) {
    seen.add(layerId);
    const layer = layers.find(item => item.id === layerId);
    if (!layer) return null;
    if (layer.kind !== 'patch' || !layer.over) return layer.id;
    layerId = layer.over;
  }
  return null;
}

function parseRepairFindings(value: unknown, program: LayerProgram | null | undefined): readonly LayerProgramRepairFinding[] | null {
  const rows = readDenseDataArray(value, LIMIT.maxRepairFindings);
  if (!rows?.length || !program) return null;
  const findings: LayerProgramRepairFinding[] = [];
  const ids = new Set<string>();
  for (const row of rows) {
    const entry = readExactDataRecord(row, {
      required: ['findingId', 'targetLayerId', 'doubt'], optional: ['triedRungs', 'failedSources'],
    });
    const doubt = entry ? parseDoubt(entry.doubt) : null;
    if (!entry || !doubt || !safeId(entry.findingId) || ids.has(entry.findingId)
      || !safeId(entry.targetLayerId) || layerProgramFindingTarget(program, doubt.layerId) !== entry.targetLayerId) return null;
    const tried = entry.triedRungs === undefined ? undefined : readDenseDataArray(entry.triedRungs, LIMIT.maxAttempts);
    const failed = entry.failedSources === undefined ? undefined : readDenseDataArray(entry.failedSources, LIMIT.maxRefusedRungs);
    if (tried === null || tried && !tried.every((rung): rung is string => nonEmptyText(rung, 120))
      || failed === null || failed && !failed.every((source): source is string => nonEmptyText(source, 80))) return null;
    ids.add(entry.findingId);
    findings.push(Object.freeze({
      findingId: entry.findingId, targetLayerId: entry.targetLayerId, doubt,
      ...(tried ? { triedRungs: Object.freeze(tried as string[]) } : {}),
      ...(failed ? { failedSources: Object.freeze(failed as string[]) } : {}),
    }));
  }
  return Object.freeze(findings);
}

function parseRepairOperation(value: Record<string, unknown>): LayerProgramRepairOperation | null {
  const queries = parseNamedPartQueries(value.queries);
  const rawLayers = readDenseDataArray(value.replacementLayers, LIMIT.maxReplacementLayers);
  const reframe = value.reframe === null ? null : parseReframeSpec(value.reframe);
  if (!queries || !rawLayers || value.reframe !== null && !reframe) return null;
  const replacementLayers = rawLayers.map(item => parseLayer(item));
  if (replacementLayers.some(layer => layer === null)) return null;
  return { queries, replacementLayers: Object.freeze(replacementLayers as Layer[]), reframe };
}

function describeReframeRejection(value: unknown): string {
  const prefix = 'reframe';
  if (!isExactDataRecord(value)) return `${prefix} invalid object`;
  if (value.kind === 'crop' && safeInt(value.width, 0, MAX_PROJECT_DIMENSION) && safeInt(value.height, 0, MAX_PROJECT_DIMENSION)
    && (value.width === 0) !== (value.height === 0)) {
    return 'crop sets one of width and height but not the other; set both, or both to 0 to keep the size of the box';
  }
  if (value.kind !== 'frame') {
    return Object.hasOwn(value, 'mirror') || Object.hasOwn(value, 'keepReadable') ? MIRROR_FRAME_ONLY_REJECTION : `${prefix} invalid`;
  }
  const required = ['kind', 'width', 'height', 'square', 'margin', 'marginPixels', 'padding'];
  for (const field of required) if (!Object.hasOwn(value, field)) return `${prefix}.${field} missing`;
  const v = readExactDataRecord(value, { required, optional: FRAME_OPTIONAL_KEYS });
  if (!v) return `${prefix} has unknown keys`;
  for (const field of ['width', 'height'] as const) {
    if (!safeInt(v[field], 0, MAX_PROJECT_DIMENSION)) return `${prefix}.${field} invalid`;
  }
  if (typeof v.square !== 'boolean') return `${prefix}.square invalid`;
  if (v.margin !== null && !finiteNum(v.margin, 0, 0.49)) return `${prefix}.margin out of range 0..0.49`;
  if (v.marginPixels !== null && !safeInt(v.marginPixels, 0, MAX_PROJECT_DIMENSION)) return `${prefix}.marginPixels invalid`;
  if (v.subject != null && !parseMatteExpr(v.subject)) {
    const subject = parseLayerMatteExpr(v.subject);
    return subject && hasInnerRing(subject)
      ? `${prefix}.subject cannot use an inner ring (negative px); frame the part itself or an outward ring`
      : `${prefix}.subject invalid`;
  }
  if (v.padding !== 'auto' && v.padding !== 'transparent' && !parseRgb(v.padding)) return `${prefix}.padding invalid`;
  const mirror = describeFrameMirrorRejection(v.mirror, v.keepReadable);
  if (mirror) return mirror;
  if (v.expand != null) {
    const sides = readExactDataRecord(v.expand, { required: ['left', 'top', 'right', 'bottom'] });
    if (sides && [sides.left, sides.top, sides.right, sides.bottom].every(side => side === 0)) {
      return `${prefix}.expand adds no pixels; give at least one side a positive width, or drop the reframe`;
    }
    if (!parseFrameExpansion(v.expand)) return `${prefix}.expand invalid`;
    return `${prefix}.expand incompatible with subject, dimensions, square or margins`;
  }
  return `${prefix} invalid`;
}

/** Why a named query list does not parse, for the two query rules a JSON schema bound cannot state; else the generic text. */
function describeQueriesRejection(raw: unknown): string {
  const arr = readDenseDataArray(raw, LIMIT.maxQueries);
  for (const [i, item] of (arr ?? []).entries()) {
    const query = isExactDataRecord(item) && isExactDataRecord(item.query) ? item.query : null;
    if (!query || parsePartQuery(query)) continue;
    if (query.kind === 'sam-points' && Array.isArray(query.foreground) && query.foreground.length === 0 && query.box == null) {
      return `queries[${i}]: sam-points needs at least one foreground point or a box`;
    }
    if (query.kind === 'color-region') {
      const seed = parseNormPoint(query.seed);
      const near = parseNormRect(query.near);
      if (seed && near && (seed[0] < near.left || seed[0] > near.right || seed[1] < near.top || seed[1] > near.bottom)) {
        return `queries[${i}]: color-region seed must sit inside its near box`;
      }
    }
  }
  return 'queries invalid';
}

export function describeLayerProgramReplyRejection(value: unknown): string | null {
  if (!isExactDataRecord(value)) return 'reply must be a plain object';
  if (typeof value.kind !== 'string') return 'kind missing';
  const describeLayerList = (label: string, raw: unknown, max: number): string | null => {
    const arr = readDenseDataArray(raw, max);
    if (!arr) return `${label} exceeds ${countNoun(max, 'layer')} or is not an array`;
    for (let i = 0; i < arr.length; i++) {
      const layer = arr[i];
      if (parseLayer(layer) !== null) continue;
      if (!isExactDataRecord(layer)) return `${label}[${i}] invalid object`;
      if (!safeId(layer.id)) return `${label}[${i}].id invalid`;
      if (layer.kind === 'adjust') {
        if (!parseLayerMatteExpr(layer.where)) return `${label}[${i}].where invalid`;
        if (layer.protect !== undefined && layer.protect !== null && !parseLayerMatteExpr(layer.protect)) return `${label}[${i}].protect invalid`;
        const node = isExactDataRecord(layer.node) ? layer.node : null;
        if (!node || typeof node.type !== 'string' || !(LAYER_PROGRAM_PARSED_ADJUST_OPS as readonly string[]).includes(node.type)) return `${label}[${i}].node.type invalid`;
        if (node.opacity !== undefined && node.opacity !== null && !finiteNum(node.opacity, 0, 1)) return `${label}[${i}].node.opacity out of range 0..1`;
        const rules = LAYER_PROGRAM_ADJUST_PARAM_RULES[node.type as LayerProgramAdjustOp];
        if (isCompiledAdjustOp(node.type) && isCompiledAdjustParams(node.type, node.params)) return `${label}[${i}].node.params invalid`;
        const rawParams = readExactDataRecord(node.params, { required: [], optional: Object.keys(rules) });
        if (!rawParams) return `${label}[${i}].node.params has unknown keys`;
        for (const [key, val] of Object.entries(rawParams)) {
          if (val === null) continue;
          const rule = rules[key]!;
          if (rule.kind === 'number' && !finiteNum(val, rule.min, rule.max)) return `${label}[${i}].node.params.${key} out of range ${rule.min}..${rule.max}`;
          if (rule.kind === 'integer' && !safeInt(val, rule.min, rule.max)) return `${label}[${i}].node.params.${key} must be integer ${rule.min}..${rule.max}`;
          if (rule.kind === 'choice' && (typeof val !== 'string' || !rule.values.includes(val))) return `${label}[${i}].node.params.${key} invalid choice`;
        }
        return `${label}[${i}].node invalid`;
      }
      if (layer.kind === 'patch') {
        if (!parseLayerMatteExpr(layer.where)) return `${label}[${i}].where invalid`;
        if (layer.protect !== undefined && layer.protect !== null && !parseLayerMatteExpr(layer.protect)) return `${label}[${i}].protect invalid`;
        if (layer.over !== undefined && layer.over !== null && !safeId(layer.over)) return `${label}[${i}].over invalid`;
        if (!parseSource(layer.source)) return `${label}[${i}].source invalid`;
        if (typeof layer.detail !== 'string' || !DETAIL_MODES.includes(layer.detail as DetailTransferMode)) return `${label}[${i}].detail invalid`;
        if (layer.blend !== undefined && layer.blend !== null && !parseBlendSpec(layer.blend)) return `${label}[${i}].blend invalid`;
      }
      return `${label}[${i}] invalid`;
    }
    return null;
  };
  switch (value.kind) {
    case 'layer-program-repair': {
      const v = readExactDataRecord(value, { required: ['kind', 'targetLayerId', 'queries', 'replacementLayers', 'reframe', 'summary'] });
      if (!v) return 'unexpected or missing top-level keys';
      if (!safeId(v.targetLayerId)) return 'targetLayerId invalid';
      if (!nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return `summary must be 1..${LIMIT.maxSummaryChars} chars`;
      if (!parseNamedPartQueries(v.queries)) return describeQueriesRejection(v.queries);
      const layerErr = describeLayerList('replacementLayers', v.replacementLayers, LIMIT.maxReplacementLayers);
      if (layerErr) return layerErr;
      if (v.reframe !== null && !parseReframeSpec(v.reframe)) return describeReframeRejection(v.reframe);
      return null;
    }
    case 'layer-program-repair-findings': {
      const v = readExactDataRecord(value, { required: ['kind', 'decisions', 'summary'] });
      if (!v) return 'unexpected or missing top-level keys';
      if (!nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return `summary must be 1..${LIMIT.maxSummaryChars} chars`;
      const rows = readDenseDataArray(v.decisions, LIMIT.maxRepairFindings);
      if (!rows?.length) return 'decisions empty or over limit';
      const seenFindingIds = new Set<string>();
      for (let i = 0; i < rows.length; i++) {
        const row = rows[i];
        if (!isExactDataRecord(row) || !safeId(row.findingId)) return `decisions[${i}].findingId invalid`;
        if (seenFindingIds.has(row.findingId)) return `decisions[${i}].findingId duplicated`;
        seenFindingIds.add(row.findingId);
        if (row.decision === 'cannot') {
          if (!nonEmptyText(row.reason, LIMIT.maxReasonChars)) return `decisions[${i}].reason must be 1..${LIMIT.maxReasonChars} chars`;
        } else if (row.decision === 'fix-with-operation') {
          const op = isExactDataRecord(row.operation) ? row.operation : null;
          if (!op) return `decisions[${i}].operation invalid`;
          if (!parseNamedPartQueries(op.queries)) return `decisions[${i}].operation.${describeQueriesRejection(op.queries)}`;
          const layerErr = describeLayerList(`decisions[${i}].operation.replacementLayers`, op.replacementLayers, LIMIT.maxReplacementLayers);
          if (layerErr) return layerErr;
          if (op.reframe !== null && !parseReframeSpec(op.reframe)) return `decisions[${i}].operation.${describeReframeRejection(op.reframe)}`;
        } else {
          return `decisions[${i}].decision invalid`;
        }
      }
      return 'decisions invalid';
    }
    case 'layer-program-plan': {
      const v = readExactDataRecord(value, { required: ['kind', 'intent', 'queries', 'pre', 'reframe', 'post', 'summary'], optional: ['declined', 'coverage'] });
      if (!v) return 'unexpected or missing top-level keys';
      if (!nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return `summary must be 1..${LIMIT.maxSummaryChars} chars`;
      const declinedErr = describeDeclinedRejection(v.declined);
      if (declinedErr) return declinedErr;
      if (!parseLayerIntents(v.intent)) return 'intent invalid';
      if (!parseNamedPartQueries(v.queries)) return describeQueriesRejection(v.queries);
      const preErr = describeLayerList('pre', v.pre, LIMIT.maxPreLayers);
      if (preErr) return preErr;
      if (v.reframe !== null && !parseReframeSpec(v.reframe)) return describeReframeRejection(v.reframe);
      return describeLayerList('post', v.post, LIMIT.maxPostLayers);
    }
    case 'layer-program-diff': {
      const v = readExactDataRecord(value, {
        required: ['kind', 'intent', 'queries', 'removeLayerIds', 'upsertPre', 'reframe', 'keepReframe', 'upsertPost', 'summary'],
      });
      if (!v) return 'unexpected or missing top-level keys';
      if (!nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return `summary must be 1..${LIMIT.maxSummaryChars} chars`;
      if (!parseLayerIntents(v.intent)) return 'intent invalid';
      if (!parseNamedPartQueries(v.queries)) return describeQueriesRejection(v.queries);
      const preErr = describeLayerList('upsertPre', v.upsertPre, LIMIT.maxPreLayers);
      if (preErr) return preErr;
      if (v.reframe !== null && !parseReframeSpec(v.reframe)) return describeReframeRejection(v.reframe);
      return describeLayerList('upsertPost', v.upsertPost, LIMIT.maxPostLayers);
    }
    case 'layer-program-point': {
      const v = readExactDataRecord(value, { required: ['kind', 'queryId', 'selectedPick', 'near', 'summary'] });
      return v && v.selectedPick === null && v.near === null
        ? 'point reply needs selectedPick or near; give the candidate pick, or a box around the part' : null;
    }
    default:
      return null;
  }
}

export function parseGeneralImageLayerProgramReply(value: unknown): GeneralImageLayerProgramReply | null {
  if (!isExactDataRecord(value)) return null;
  switch (value.kind) {
    case 'layer-program-plan': {
      const v = readExactDataRecord(value, { required: ['kind', 'intent', 'queries', 'pre', 'reframe', 'post', 'summary'], optional: ['declined', 'coverage'] });
      if (!v || !nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return null;
      const declined = parseDeclinedParts(v.declined);
      if (declined === null) return null;
      const coverage = parseCoverage(v.coverage);
      const intent = parseLayerIntents(v.intent);
      const queries = parseNamedPartQueries(v.queries);
      const rawPre = readDenseDataArray(v.pre, LIMIT.maxPreLayers);
      const rawPost = readDenseDataArray(v.post, LIMIT.maxPostLayers);
      if (!intent || !queries || !rawPre || !rawPost) return null;
      const pre = rawPre.map(item => parseLayer(item));
      const post = rawPost.map(item => parseLayer(item));
      const reframe = v.reframe === null ? null : parseReframeSpec(v.reframe);
      if (pre.some(l => l === null) || post.some(l => l === null) || (v.reframe !== null && !reframe)) return null;
      return Object.freeze({
        kind: 'layer-program-plan' as const,
        intent,
        queries,
        pre: Object.freeze(pre as Layer[]),
        reframe,
        post: Object.freeze(post as Layer[]),
        summary: v.summary,
        ...(declined ? { declined } : {}),
        ...(coverage ? { coverage } : {}),
      });
    }
    case 'layer-program-repair': {
      const v = readExactDataRecord(value, { required: ['kind', 'targetLayerId', 'queries', 'replacementLayers', 'reframe', 'summary'] });
      if (!v || !safeId(v.targetLayerId) || !nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return null;
      const operation = parseRepairOperation(v);
      if (!operation) return null;
      return Object.freeze({ kind: 'layer-program-repair', targetLayerId: v.targetLayerId, ...operation, summary: v.summary });
    }
    case 'layer-program-repair-findings': {
      const v = readExactDataRecord(value, { required: ['kind', 'decisions', 'summary'] });
      const rows = v ? readDenseDataArray(v.decisions, LIMIT.maxRepairFindings) : null;
      if (!v || !rows?.length || !nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return null;
      const ids = new Set<string>();
      const decisions: LayerProgramFeasibility[] = [];
      for (const row of rows) {
        if (!isExactDataRecord(row) || !safeId(row.findingId) || ids.has(row.findingId)) return null;
        if (row.decision === 'cannot') {
          const entry = readExactDataRecord(row, { required: ['findingId', 'decision', 'reason'] });
          if (!entry || !nonEmptyText(entry.reason, LIMIT.maxReasonChars)) return null;
          decisions.push(Object.freeze({ findingId: row.findingId, decision: row.decision, reason: entry.reason }));
        } else if (row.decision === 'fix-with-operation') {
          const entry = readExactDataRecord(row, { required: ['findingId', 'decision', 'operation'] });
          const fields = entry && readExactDataRecord(entry.operation, { required: ['queries', 'replacementLayers', 'reframe'] });
          const operation = fields && parseRepairOperation(fields);
          if (!operation) return null;
          decisions.push(Object.freeze({ findingId: row.findingId, decision: row.decision, operation: Object.freeze(operation) }));
        } else {
          return null;
        }
        ids.add(row.findingId);
      }
      return Object.freeze({ kind: 'layer-program-repair-findings', decisions: Object.freeze(decisions), summary: v.summary });
    }
    case 'layer-program-diff': {
      const v = readExactDataRecord(value, {
        required: ['kind', 'intent', 'queries', 'removeLayerIds', 'upsertPre', 'reframe', 'keepReframe', 'upsertPost', 'summary'],
      });
      if (!v || typeof v.keepReframe !== 'boolean' || !nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return null;
      const intent = parseLayerIntents(v.intent);
      const queries = parseNamedPartQueries(v.queries);
      const rawRemove = readDenseDataArray(v.removeLayerIds, LIMIT.maxPreLayers + LIMIT.maxPostLayers);
      const rawPre = readDenseDataArray(v.upsertPre, LIMIT.maxPreLayers);
      const rawPost = readDenseDataArray(v.upsertPost, LIMIT.maxPostLayers);
      if (!intent || !queries || !rawRemove || !rawRemove.every(safeId) || !rawPre || !rawPost) return null;
      const upsertPre = rawPre.map(item => parseLayer(item));
      const upsertPost = rawPost.map(item => parseLayer(item));
      const reframe = v.reframe === null ? null : parseReframeSpec(v.reframe);
      if (upsertPre.some(l => l === null) || upsertPost.some(l => l === null) || (v.reframe !== null && !reframe)) return null;
      return Object.freeze({
        kind: 'layer-program-diff' as const,
        intent,
        queries,
        removeLayerIds: Object.freeze([...rawRemove]),
        upsertPre: Object.freeze(upsertPre as Layer[]),
        reframe,
        keepReframe: v.keepReframe,
        upsertPost: Object.freeze(upsertPost as Layer[]),
        summary: v.summary,
      });
    }
    case 'layer-program-point': {
      const v = readExactDataRecord(value, { required: ['kind', 'queryId', 'selectedPick', 'near', 'summary'] });
      if (!v || !safeId(v.queryId) || !nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return null;
      const selectedPick = v.selectedPick === null ? null : safeInt(v.selectedPick, 1, LIMIT.maxSceneParts) ? v.selectedPick : undefined;
      const near = v.near === null ? null : parseNormRect(v.near);
      if (selectedPick === undefined || (v.near !== null && !near)) return null;
      if (selectedPick === null && near === null) return null;
      return Object.freeze({ kind: 'layer-program-point' as const, queryId: v.queryId, selectedPick, near, summary: v.summary });
    }
    case 'layer-program-review': {
      const v = readExactDataRecord(value, { required: ['kind', 'findings'], optional: ['groundingPicks', 'resolutions', 'summary'] });
      if (!v || (v.summary !== undefined && !nonEmptyText(v.summary, LIMIT.maxSummaryChars))) return null;
      const findings = parseReviewModelResponse({ findings: v.findings });
      if (!findings) return null;
      let resolutions: FindingResolution[] | undefined;
      if (v.resolutions !== undefined) {
        const raw = readDenseDataArray(v.resolutions, LIMIT.maxDoubts);
        if (!raw?.length) return null;
        resolutions = [];
        for (const item of raw) {
          const entry = readExactDataRecord(item, { required: ['findingId', 'status'] });
          if (!entry || !safeId(entry.findingId)
            || (entry.status !== 'resolved' && entry.status !== 'persists' && entry.status !== 'worsened')
            || resolutions.some(old => old.findingId === entry.findingId)) return null;
          resolutions.push({ findingId: entry.findingId, status: entry.status });
        }
      }
      let groundingPicks: readonly ReviewGroundingPick[] | undefined;
      if (v.groundingPicks !== undefined) {
        const raw = readDenseDataArray(v.groundingPicks, LIMIT.maxGroundingQuestions);
        if (!raw) return null;
        const picks: ReviewGroundingPick[] = [];
        for (const item of raw) {
          const choice = readExactDataRecord(item, { required: ['queryId', 'selectedPick'] });
          if (!choice || !safeId(choice.queryId)
            || (choice.selectedPick !== null && !safeInt(choice.selectedPick, 1, LIMIT.maxSceneParts))
            || picks.some(pick => pick.queryId === choice.queryId)) return null;
          picks.push({ queryId: choice.queryId, selectedPick: choice.selectedPick });
        }
        groundingPicks = picks;
      }
      return Object.freeze({
        kind: 'layer-program-review' as const,
        findings,
        ...(groundingPicks ? { groundingPicks } : {}),
        ...(resolutions ? { resolutions } : {}),
        ...(typeof v.summary === 'string' ? { summary: v.summary } : {}),
      });
    }
    case 'layer-program-rank': {
      const v = readExactDataRecord(value, { required: ['kind', 'decision'] });
      const decision = v ? parseCandidateRankResponse(v.decision, CANDIDATE_LABELS) : null;
      return decision ? Object.freeze({ kind: 'layer-program-rank' as const, decision }) : null;
    }
    case 'layer-program-cannot-meet': {
      const v = readExactDataRecord(value, { required: ['kind', 'layerId', 'reason', 'deliverBestDraft', 'summary'], optional: ['needsNewPixels'] });
      if (!v || (v.layerId !== null && !safeId(v.layerId)) || !nonEmptyText(v.reason, LIMIT.maxReasonChars)
        || typeof v.deliverBestDraft !== 'boolean' || !nonEmptyText(v.summary, LIMIT.maxSummaryChars)) return null;
      // The strict schema spells an absent optional field as null.
      let needsNewPixels: Readonly<{ reason: string }> | null = null;
      if (v.needsNewPixels !== undefined && v.needsNewPixels !== null) {
        const need = readExactDataRecord(v.needsNewPixels, { required: ['reason'] });
        if (!need || !nonEmptyText(need.reason, LIMIT.maxReasonChars)) return null;
        needsNewPixels = Object.freeze({ reason: need.reason });
      }
      return Object.freeze({
        kind: 'layer-program-cannot-meet' as const,
        layerId: v.layerId,
        reason: v.reason,
        deliverBestDraft: v.deliverBestDraft,
        summary: v.summary,
        ...(needsNewPixels ? { needsNewPixels } : {}),
      });
    }
    default:
      return null;
  }
}

// ── 3. Admission checks ───────────────────────────────────────────────────
function collectMatteRefs(expr: MatteExpr, picks: Set<number>, parts: Set<PartId>): void {
  if ('pick' in expr) { picks.add(expr.pick); return; }
  if ('part' in expr) { parts.add(expr.part); return; }
  if ('union' in expr) { for (const child of expr.union) collectMatteRefs(child, picks, parts); return; }
  if ('intersect' in expr) { for (const child of expr.intersect) collectMatteRefs(child, picks, parts); return; }
  if ('minus' in expr) { collectMatteRefs(expr.minus[0], picks, parts); collectMatteRefs(expr.minus[1], picks, parts); return; }
  if ('ring' in expr) { collectMatteRefs(expr.ring, picks, parts); return; }
  if ('holesOf' in expr) { collectMatteRefs(expr.holesOf, picks, parts); return; }
  if ('not' in expr) { collectMatteRefs(expr.not, picks, parts); }
}

function collectQueryRefs(query: PartQuery, picks: Set<number>, parts: Set<PartId>): void {
  if (query.kind === 'find' && query.within) {
    if ('pick' in query.within) picks.add(query.within.pick);
    else parts.add(query.within.part);
  } else if (query.kind === 'auto-hardware' || query.kind === 'interior-holes') {
    if ('pick' in query.inside) picks.add(query.inside.pick);
    else parts.add(query.inside.part);
  } else {
    const ref = query.kind === 'sam-points' || query.kind === 'color-region' ? query.within
      : query.kind === 'scattered-defects' ? query.surface
        : query.kind === 'attached-shadow' ? query.of : undefined;
    if (ref && 'pick' in ref) picks.add(ref.pick);
    else if (ref) parts.add(ref.part);
  }
}

/** Names a source by its closed kind so a refusal never repeats provider prose such as a generative prompt. */
function sourceRejectionKind(source: Source): string {
  if ('fill' in source) return 'fill';
  if ('inpaint' in source) return `inpaint:${source.inpaint}`;
  if ('asset' in source) return 'asset';
  if ('generative' in source) return 'generative';
  return `op:${source.op}`;
}

function sourceAdmitted(
  source: Source,
  context: GeneralImageLayerProgramContext,
  imageServicesAllowed: boolean,
  offeredOps: readonly OperationKind[],
): boolean {
  const { scene, refusedRungs } = context;
  if ('fill' in source) return !refusedRungs.includes('source:fill');
  if ('inpaint' in source) {
    if (source.inpaint === 'donor') return scene.inpaintDonorAvailable === true && !refusedRungs.includes('source:inpaint:donor');
    return scene.inpaintLamaAvailable === true && !refusedRungs.includes('source:inpaint:lama');
  }
  if ('asset' in source) return scene.logoReference && !refusedRungs.includes('source:asset');
  if ('generative' in source) {
    return imageServicesAllowed && scene.generativeEditAvailable === true && !refusedRungs.includes('source:generative');
  }
  // `{ op, params }`: the ops the turn's schema offers (availability, refusals, scope), read from the same function.
  return offeredOps.includes(source.op);
}

/** What a turn's schema offers its layers, so admission refuses what the schema never offered. */
interface LayerOffer {
  readonly ops: readonly OperationKind[];
  /** Adjust ops a reply may use: the schema's enum, plus the legacy ops that still parse when the turn is not narrowed. */
  readonly adjustOps: readonly LayerProgramAdjustOp[];
  readonly scope: RepairFamilyScope | null;
  /** Repair and diff wires offer the inner ring (negative px); plan turns offer outward rings only. */
  readonly innerRings: boolean;
}

function layerOffer(context: GeneralImageLayerProgramContext): LayerOffer {
  // The wording gates (compression, glare, harmonize) live with the request, not this context: they stay admitted.
  return {
    ops: layerProgramOfferedOperations(context, OFFER_EVERY_OPERATION),
    adjustOps: narrowedAdjustOps(context) ?? LAYER_PROGRAM_PARSED_ADJUST_OPS,
    scope: repairScope(context),
    innerRings: context.mode === 'repair' || context.mode === 'diff',
  };
}

function hasInnerRing(matte: MatteExpr): boolean {
  if ('ring' in matte) return matte.px < 0 || hasInnerRing(matte.ring);
  if ('union' in matte) return matte.union.some(hasInnerRing);
  if ('intersect' in matte) return matte.intersect.some(hasInnerRing);
  if ('minus' in matte) return matte.minus.some(hasInnerRing);
  if ('holesOf' in matte) return hasInnerRing(matte.holesOf);
  if ('not' in matte) return hasInnerRing(matte.not);
  return false;
}

/** Refuses a layer that uses a source or ring the turn's schema did not offer; availability stays in layersAdmitted. */
function layersOffered(layers: readonly Layer[], offer: LayerOffer, onRejection?: (reason: string) => void): boolean {
  const reject = (reason: string): false => { onRejection?.(reason); return false; };
  for (const layer of layers) {
    if (!offer.innerRings && (hasInnerRing(layer.where) || (layer.protect !== undefined && hasInnerRing(layer.protect)))) {
      return reject('inner ring (negative px) is not offered on a plan turn');
    }
    if (layer.kind !== 'patch') continue;
    const source = layer.source;
    if ('op' in source) {
      if (GEOMETRY_ONLY_OPERATIONS.includes(source.op)) return reject(`source op:${source.op} is not offered as a patch source`);
      if (offer.scope && !offer.scope.ops.includes(source.op)) return reject(`source op:${source.op} is not offered for this repair target`);
    } else if (offer.scope && !('generative' in source)) {
      const kind: RepairSourceKind = 'fill' in source ? 'fill' : 'inpaint' in source ? 'inpaint' : 'asset';
      if (!offer.scope.sources.includes(kind)) return reject(`source ${kind} is not offered for this repair target`);
    }
  }
  return true;
}

function layersAdmitted(
  layers: readonly Layer[],
  priorIds: ReadonlySet<string>,
  knownPicks: ReadonlySet<number>,
  knownParts: ReadonlySet<PartId>,
  context: GeneralImageLayerProgramContext,
  imageServicesAllowed: boolean,
  offer: LayerOffer,
  onRejection?: (reason: string) => void,
  /** A diff checks `over` on the merged order instead (mergedDiffSectionsAdmitted): an in-place upsert keeps its slot. */
  overCheckedOnMergedOrder = false,
): boolean {
  const reject = (reason: string): false => { onRejection?.(reason); return false; };
  const allowedAdjustOps = offer.adjustOps;
  const seen = new Set<string>(priorIds);
  for (const layer of layers) {
    if (seen.has(layer.id)) return reject('duplicate replacement layer id');
    const picks = new Set<number>();
    const parts = new Set<PartId>();
    collectMatteRefs(layer.where, picks, parts);
    if (layer.protect) collectMatteRefs(layer.protect, picks, parts);
    for (const pick of picks) if (!knownPicks.has(pick)) return reject(`unknown pick ${pick}`);
    for (const part of parts) if (!knownParts.has(part)) return reject(`unknown part ${part}`);
    if (hasSelfMinus(layer.where) || (layer.protect && hasSelfMinus(layer.protect))) {
      return reject('matte minus subtracts a term from itself and selects nothing; subtract a different part');
    }
    if (layer.kind === 'adjust') {
      if (!(allowedAdjustOps as readonly string[]).includes(layer.node.type)) {
        return reject(`adjust op ${layer.node.type} is not allowed for this request`);
      }
      if (levelsWithoutRange(layer.node)) return reject('levels blackPoint must be below whitePoint; equal points leave no tonal range');
    } else {
      if (!overCheckedOnMergedOrder && layer.over !== undefined && !seen.has(layer.over)) return reject('layer.over must reference an earlier layer id');
      if ('op' in layer.source && layer.source.op === 'match-reference-look'
        && (layer.detail !== 'none' || layer.over !== undefined
          || !('part' in layer.where) || layer.where.part !== 'whole-photo')) {
        return reject('match-reference-look requires whole-photo matte, detail none, and no over layer');
      }
      if ('part' in layer.where && (layer.where.part === 'whole-photo' || layer.where.part === 'full-frame')
        && ('inpaint' in layer.source || ('fill' in layer.source && (layer.source.fill === 'match-ring' || isStructuralRemovalFill(layer.source.fill)))
          || ('op' in layer.source && layer.source.op === 'remove-mark'))) {
        return reject('removal or inpaint source cannot target whole-photo or full-frame');
      }
      if ('op' in layer.source && layer.source.op === 'harmonize-appearance'
        && 'part' in layer.where && (layer.where.part === 'whole-photo' || layer.where.part === 'full-frame')) {
        return reject('harmonize-appearance needs where on the object, not whole-photo or full-frame');
      }
      if (!sourceAdmitted(layer.source, context, imageServicesAllowed, offer.ops)) {
        return reject(`source ${sourceRejectionKind(layer.source)} refused or unavailable for this layer`);
      }
    }
    seen.add(layer.id);
  }
  return true;
}

function isReferenceLookLayer(layer: Layer): boolean {
  return layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'match-reference-look';
}

function postFrameSourcesAdmitted(post: readonly Layer[], reframe: ReframeSpec | null, onRejection?: (reason: string) => void): boolean {
  if (reframe && post.some(layer => layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'studio-shadow')) {
    onRejection?.('studio-shadow requires the source grid before reframe. Place the shadow in pre');
    return false;
  }
  // A resampling reframe moves the 8×8 grid off its measured phase, so the repair would only ever abstain.
  if (reframe && post.some(layer => layer.kind === 'patch' && 'op' in layer.source && layer.source.op === 'repair-compression')) {
    onRejection?.('repair-compression needs the source grid before reframe. Place it in pre');
    return false;
  }
  if (reframe && post.some(isReferenceLookLayer)) {
    onRejection?.('match-reference-look cannot be placed in post with a reframe');
    return false;
  }
  if (reframe?.kind === 'frame' && reframe.expand && reframe.padding === 'transparent'
    && post.some(layer => layer.kind === 'patch' && 'generative' in layer.source)) {
    onRejection?.('generative post layer is not allowed with transparent frame expansion');
    return false;
  }
  return true;
}

// Mirrors the runner: ground-composite in pre under a plain frame runs; every other reframe shape is refused by name.
function groundCompositeFrameAdmitted(
  pre: readonly Layer[], post: readonly Layer[], reframe: ReframeSpec | null, onRejection?: (reason: string) => void,
): boolean {
  const refusal = groundCompositeFrameRefusal(pre, post, reframe);
  if (refusal) onRejection?.(refusal.message);
  return !refusal;
}

// Each list of a diff can be valid while the program it produces is not, so check the merged sections as they will run.
function mergedDiffSectionsAdmitted(pre: readonly Layer[], post: readonly Layer[], onRejection?: (reason: string) => void): boolean {
  const reject = (reason: string): false => { onRejection?.(reason); return false; };
  if (pre.length > LIMIT.maxPreLayers) return reject(`merged program pre layers exceed limit of ${LIMIT.maxPreLayers}`);
  if (post.length > LIMIT.maxPostLayers) return reject(`merged program post layers exceed limit of ${LIMIT.maxPostLayers}`);
  const preIds = new Set(pre.map(layer => layer.id));
  if (post.some(layer => preIds.has(layer.id))) return reject('merged program uses one layer id in both pre and post');
  const allIds = new Set([...preIds, ...post.map(layer => layer.id)]);
  const dangling = (layer: Layer, ids: ReadonlySet<string>) => layer.kind === 'patch' && layer.over !== undefined && !ids.has(layer.over);
  if (pre.some(layer => dangling(layer, preIds)) || post.some(layer => dangling(layer, allIds))) {
    return reject('layer.over must reference a layer that survives the diff');
  }
  // The plan rule, on the merged order: an in-place upsert can point at a later kept layer and close a cycle.
  const seen = new Set<string>();
  for (const layer of [...pre, ...post]) {
    if (layer.kind === 'patch' && layer.over !== undefined && !seen.has(layer.over)) return reject('layer.over must reference an earlier layer id');
    seen.add(layer.id);
  }
  return true;
}

// The order applyLayerProgramDiff produces: upserts replace their layer in place, new ids go last, removed ids go.
function mergedDiffSection(existing: readonly Layer[], upserts: readonly Layer[], removed: readonly string[]): readonly Layer[] {
  const upsertById = new Map(upserts.map(layer => [layer.id, layer]));
  const kept = existing.filter(layer => !removed.includes(layer.id));
  const keptIds = new Set(kept.map(layer => layer.id));
  return [...kept.map(layer => upsertById.get(layer.id) ?? layer), ...upserts.filter(layer => !keptIds.has(layer.id))];
}

function postFrameParts(parts: ReadonlySet<PartId>, reframe: ReframeSpec | null): ReadonlySet<PartId> {
  return reframe?.kind === 'frame' && reframe.expand ? new Set([...parts, FRAME_EXTENSION_PART]) : parts;
}

/**
 * A frame, straighten or upscale that names one output side and leaves the other 0: the runner fills the missing side
 * from the source (frame and straighten) or from scale (upscale), not from the named side, so the photo is stretched or
 * the named side is dropped. The reason names the side that keeps the photo's shape.
 */
function oneSidedSizeRejection(reframe: ReframeSpec, native: Size): string | null {
  if (reframe.kind !== 'frame' && reframe.kind !== 'straighten' && reframe.kind !== 'upscale') return null;
  if (reframe.kind === 'frame' && reframe.expand) return null;
  const { width, height } = reframe;
  if ((width === 0) === (height === 0)) return null;
  const [named, value, missing] = width > 0 ? ['width', width, 'height'] as const : ['height', height, 'width'] as const;
  const shaped = Math.max(1, Math.round(width > 0 ? width * native.height / native.width : height * native.width / native.height));
  return `${reframe.kind} sets ${named} ${value} but ${missing} 0, which would stretch the photo; set ${missing} ${shaped} to keep its shape, or set both to 0`;
}

/** A `minus` whose two terms are the same matte selects nothing. */
function hasSelfMinus(matte: MatteExpr): boolean {
  if ('minus' in matte) return JSON.stringify(matte.minus[0]) === JSON.stringify(matte.minus[1]) || matte.minus.some(hasSelfMinus);
  if ('union' in matte) return matte.union.some(hasSelfMinus);
  if ('intersect' in matte) return matte.intersect.some(hasSelfMinus);
  if ('ring' in matte) return hasSelfMinus(matte.ring);
  if ('holesOf' in matte) return hasSelfMinus(matte.holesOf);
  if ('not' in matte) return hasSelfMinus(matte.not);
  return false;
}

/** Levels whose black point is not below its white point map every tone to one value. */
function levelsWithoutRange(node: Extract<Layer, { kind: 'adjust' }>['node']): boolean {
  if (node.type !== 'levels') return false;
  const levels = node.params.levels as LevelsMap | undefined;
  return levels !== undefined && levels.value.lowInput >= levels.value.highInput;
}

function reframeAdmitted(
  reframe: ReframeSpec | null,
  knownPicks: ReadonlySet<number>,
  knownParts: ReadonlySet<PartId>,
  scene: LayerProgramWireScene,
  onRejection?: (reason: string) => void,
): boolean {
  const verdict = (admitted: boolean, reason: string): boolean => {
    if (!admitted) onRejection?.(reason);
    return admitted;
  };
  if (reframe === null) return true;
  const oneSided = oneSidedSizeRejection(reframe, scene.native);
  if (oneSided) return verdict(false, oneSided);
  if (reframe.kind === 'frame') {
    if (reframe.expand) {
      const { left, top, right, bottom } = reframe.expand;
      const { width, height } = scene.native;
      return verdict(Math.max(left, right) <= width && Math.max(top, bottom) <= height
        && width + left + right <= MAX_PROJECT_DIMENSION && height + top + bottom <= MAX_PROJECT_DIMENSION,
      'frame expansion exceeds image or project dimension limits');
    }
    if (reframe.subject) {
      const picks = new Set<number>();
      const parts = new Set<PartId>();
      collectMatteRefs(reframe.subject, picks, parts);
      for (const pick of picks) if (!knownPicks.has(pick)) return verdict(false, `unknown pick ${pick}`);
      for (const part of parts) if (!knownParts.has(part)) return verdict(false, `unknown part ${part}`);
    }
    return verdict(scene.subject !== null || reframe.subject !== undefined, 'frame reframe requires a known subject or explicit subject matte');
  }
  if (reframe.kind === 'crop') return true;
  if (reframe.kind === 'straighten') {
    return verdict(scene.tilt !== null || reframe.rotationDegrees !== null, 'straighten reframe requires detected tilt or explicit rotationDegrees');
  }
  if (reframe.kind === 'perspective') return verdict(scene.perspective === true && !scene.hasUserMask, 'perspective reframe is unavailable for this scene');
  return verdict(scene.upscale, 'upscale reframe is unavailable for this scene');
}

/** Partitions layer ids into frozen upstream (`1..k-1`) and replay downstream (`k+1..n`) around `targetLayerId`. */
export function partitionProgramAroundLayer(
  program: LayerProgram,
  targetLayerId: string,
): Readonly<{ section: 'pre' | 'post' | 'reframe'; frozenLayerIds: readonly string[]; replayLayerIds: readonly string[] }> {
  if (targetLayerId === 'reframe' || targetLayerId === '__reframe__') {
    return Object.freeze({
      section: 'reframe',
      frozenLayerIds: Object.freeze(program.pre.map(l => l.id)),
      replayLayerIds: Object.freeze(program.post.map(l => l.id)),
    });
  }
  const preIdx = program.pre.findIndex(l => l.id === targetLayerId);
  if (preIdx >= 0) {
    return Object.freeze({
      section: 'pre',
      frozenLayerIds: Object.freeze(program.pre.slice(0, preIdx).map(l => l.id)),
      replayLayerIds: Object.freeze([
        ...program.pre.slice(preIdx + 1).map(l => l.id),
        ...(program.reframe ? ['reframe'] : []),
        ...program.post.map(l => l.id),
      ]),
    });
  }
  const postIdx = program.post.findIndex(l => l.id === targetLayerId);
  if (postIdx >= 0) {
    return Object.freeze({
      section: 'post',
      frozenLayerIds: Object.freeze([
        ...program.pre.map(l => l.id),
        ...(program.reframe ? ['reframe'] : []),
        ...program.post.slice(0, postIdx).map(l => l.id),
      ]),
      replayLayerIds: Object.freeze(program.post.slice(postIdx + 1).map(l => l.id)),
    });
  }
  return Object.freeze({
    section: 'pre',
    frozenLayerIds: Object.freeze([]),
    replayLayerIds: Object.freeze([]),
  });
}

/** The id of the first existing query a repair would redefine; ids come from the current program, never the reply. */
function changedExistingQueryId(program: LayerProgram, operation: LayerProgramRepairOperation): PartId | null {
  for (const query of operation.queries) {
    const existing = program.queries.find(item => item.id === query.id);
    if (existing !== undefined && JSON.stringify(existing.query) !== JSON.stringify(query.query)) return existing.id;
  }
  return null;
}

export function doesRepairChangeExistingQuery(program: LayerProgram, operation: LayerProgramRepairOperation): boolean {
  return changedExistingQueryId(program, operation) !== null;
}

function layerProgramFindingRepairContext(
  context: GeneralImageLayerProgramContext,
  program: LayerProgram,
  finding: LayerProgramRepairFinding,
): GeneralImageLayerProgramContext {
  const { frozenLayerIds, replayLayerIds } = partitionProgramAroundLayer(program, finding.targetLayerId);
  return {
    ...context,
    currentProgram: program,
    repair: {
      targetLayerId: finding.targetLayerId,
      doubt: finding.doubt,
      openFindingId: finding.findingId,
      triedRungs: finding.triedRungs ?? [],
      failedSources: finding.failedSources,
      frozenLayerIds,
      replayLayerIds,
    },
  };
}

/**
 * Planner-turn refusals that used to return false without a reason, so the one contract retry named nothing. Closed
 * wording: `proposalDiagnosticFromDetail` projects each to a contract path; no model-supplied id is interpolated.
 */
const EMPTY_PROGRAM_REJECTION = 'program has no pre, reframe or post layer';
const REFERENCE_LOOK_REFRAME_REJECTION = 'match-reference-look in pre cannot be combined with a reframe';
const INTENT_EMPTY_REJECTION = 'intent is empty; add one intent for each layer';
const intentLayerIdRejection = (hasReframe: boolean): string =>
  `intent layerId must name a pre or post layer id${hasReframe ? ' or "reframe" for the reframe' : ''}`;

/**
 * Authoritative client-and-worker admission check for every LayerProgram proposal.
 * Ensures the model never exceeds offered parts, capabilities, or consent/imageServicesAllowed bounds.
 */
export function generalImageLayerProgramReplyAllowed(
  proposal: { readonly kind: string },
  context: GeneralImageLayerProgramContext | undefined,
  imageServicesAllowed: boolean,
  onRejection?: (reason: string) => void,
  /** Grouped findings pass the whole turn's context down, so each decision admits what the turn's schema offered. */
  turnContext?: GeneralImageLayerProgramContext,
): boolean {
  const isLayerProgramReply = proposal.kind.startsWith('layer-program-');
  if (!context) return !isLayerProgramReply;
  if (proposal.kind === 'question') return context.mode === 'plan' || context.mode === 'diff';
  const reply = parseGeneralImageLayerProgramReply(proposal);
  if (!reply) {
    // The parser's own reason, so a reply the schema accepted is never refused without one.
    const reason = isLayerProgramReply ? describeLayerProgramReplyRejection(proposal) : null;
    if (reason) onRejection?.(reason);
    return false;
  }
  const candidateLabels = context.review?.candidateLabels;
  if (candidateLabels) {
    return context.mode === 'review' && reply.kind === 'layer-program-rank'
      && (context.review?.candidateRejections || reply.decision.rejected === undefined)
      && parseCandidateRankResponse(reply.decision, candidateLabels) !== null;
  }

  // Reasons name the failing structural check from a closed set. Interpolated values are host query ids, closed
  // source or op kinds, admitted pick numbers or validated part ids, never summaries, prompts or nouns.
  const reject = (reason: string): false => { onRejection?.(reason); return false; };
  const openFindings = context.repair?.openFindings;
  if (openFindings || reply.kind === 'layer-program-repair-findings') {
    const program = context.currentProgram;
    if (context.mode !== 'repair' || !program || !openFindings) return reject('grouped repair is not allowed in this mode');
    if (reply.kind !== 'layer-program-repair-findings') return reject('expected layer-program-repair-findings for open findings');
    if (reply.decisions.length !== openFindings.length) return reject('decision count does not match open findings');
    const byId = new Map(openFindings.map(finding => [finding.findingId, finding]));
    return reply.decisions.every(decision => {
      const finding = byId.get(decision.findingId);
      if (!finding) return reject('unknown findingId in decisions');
      if (decision.decision === 'cannot') return true;
      const changedQueryId = changedExistingQueryId(program, decision.operation);
      if (changedQueryId !== null) return reject(`changed existing query ${changedQueryId}; use a fresh query id`);
      const repair: GeneralImageLayerProgramRepairReply = {
        kind: 'layer-program-repair', targetLayerId: finding.targetLayerId, ...decision.operation, summary: reply.summary,
      };
      return generalImageLayerProgramReplyAllowed(repair, layerProgramFindingRepairContext(context, program, finding), imageServicesAllowed, onRejection,
        context);
    });
  }

  const knownPicks = new Set<number>();
  const knownParts = new Set<PartId>();
  for (const part of context.scene.parts) {
    knownParts.add(part.id);
    if (part.pick !== undefined) knownPicks.add(part.pick);
  }
  if (context.currentProgram) {
    for (const q of context.currentProgram.queries) knownParts.add(q.id);
  }
  if (context.startingProgram) {
    for (const q of context.startingProgram.queries) knownParts.add(q.id);
  }

  const queryKinds = layerProgramOfferedQueryKinds(turnContext ?? context);
  const validateQueries = (queries: readonly NamedPartQuery[], onQueryRejection?: (reason: string) => void): boolean => {
    for (const q of queries) {
      if (!queryKinds.includes(offeredKindOf(q.query.kind))) {
        onQueryRejection?.(`query kind ${q.query.kind} is not offered on this turn`);
        return false;
      }
      const picks = new Set<number>();
      const parts = new Set<PartId>();
      collectQueryRefs(q.query, picks, parts);
      for (const pick of picks) if (!knownPicks.has(pick)) { onQueryRejection?.(`unknown pick ${pick}`); return false; }
      for (const part of parts) if (!knownParts.has(part)) { onQueryRejection?.(`unknown part ${part}`); return false; }
      knownParts.add(q.id);
    }
    return true;
  };

  if (reply.kind === 'layer-program-review') {
    if (context.mode !== 'review' || !context.review) return false;
    if (context.review.allowedLayerIds.length > 0) {
      const allowed = new Set(context.review.allowedLayerIds);
      if (reply.findings.some(f => !allowed.has(f.layerId))) return false;
    }
    const delta = context.review.deltaReview;
    if (delta) {
      const { changedBox } = delta;
      if (reply.groundingPicks !== undefined || !reply.resolutions
        || reply.resolutions.length !== delta.openFindings.length
        || !reply.resolutions.every(resolution => delta.openFindings.some(finding => finding.findingId === resolution.findingId))
        || reply.findings.some(finding => finding.result === 'pass' || !finding.box
          || finding.box.right < changedBox.left || finding.box.left > changedBox.right
          || finding.box.bottom < changedBox.top || finding.box.top > changedBox.bottom)) return false;
    } else if (reply.resolutions !== undefined) return false;
    if (reply.groundingPicks !== undefined) {
      const questions = context.review.groundingQuestions;
      if (!questions || questions.length === 0) return false;
      for (const pick of reply.groundingPicks) {
        const question = questions.find(q => q.queryId === pick.queryId);
        if (!question) return false;
        if (pick.selectedPick !== null && !question.candidates.some(c => c.pick === pick.selectedPick)) return false;
      }
    }
    return true;
  }

  if (reply.kind === 'layer-program-cannot-meet') {
    if (context.mode === 'point' || context.mode === 'review') return false;
    if (reply.needsNewPixels && !layerProgramOffersNeedsNewPixels(context)) return false;
    if (context.mode === 'repair' && reply.layerId !== null && reply.layerId !== context.repair?.targetLayerId) return false;
    return true;
  }

  if (reply.kind === 'layer-program-point') {
    if (context.mode !== 'point' || !context.point || reply.queryId !== context.point.queryId) return false;
    if (reply.selectedPick !== null && !context.point.candidatePicks.some(c => c.pick === reply.selectedPick)) return false;
    return true;
  }

  const offer = layerOffer(turnContext ?? context);

  if (reply.kind === 'layer-program-plan') {
    if (context.mode !== 'plan') return reject('layer-program-plan is not offered in this mode');
    if (!perspectivePlanAdmitted(context.scene, reply.reframe, reply.pre, reply.post, reply.queries.length)) {
      return reject(perspectiveRejection(context.scene, reply.reframe));
    }
    if (reply.pre.length === 0 && reply.reframe === null && reply.post.length === 0) return reject(EMPTY_PROGRAM_REJECTION);
    if (!validateQueries(reply.queries, onRejection) || !postFrameSourcesAdmitted(reply.post, reply.reframe, onRejection)) return false;
    if (!groundCompositeFrameAdmitted(reply.pre, reply.post, reply.reframe, onRejection)) return false;
    if (reply.reframe && reply.pre.some(isReferenceLookLayer)) return reject(REFERENCE_LOOK_REFRAME_REJECTION);
    if (!layersOffered([...reply.pre, ...reply.post], offer, onRejection)) return false;
    if (!layersAdmitted(reply.pre, new Set(), knownPicks, knownParts, context, imageServicesAllowed, offer, onRejection)) return false;
    const preIds = new Set(reply.pre.map(l => l.id));
    if (!reframeAdmitted(reply.reframe, knownPicks, knownParts, context.scene, onRejection)) return false;
    if (!mirrorAdmitted(reply.reframe, knownParts, context.scene, onRejection)) return false;
    if (!layersAdmitted(reply.post, preIds, knownPicks, postFrameParts(knownParts, reply.reframe), context, imageServicesAllowed, offer,
      onRejection)) return false;
    const allLayerIds = new Set([...preIds, ...reply.post.map(l => l.id), ...(reply.reframe ? ['reframe', '__reframe__'] : [])]);
    if (reply.intent.length === 0) return reject(INTENT_EMPTY_REJECTION);
    if (reply.intent.some(item => !allLayerIds.has(item.layerId))) return reject(intentLayerIdRejection(reply.reframe !== null));
    return true;
  }

  if (reply.kind === 'layer-program-repair') {
    if (context.mode !== 'repair' || !context.repair || !context.currentProgram) return reject('repair is not allowed in this mode');
    if (reply.targetLayerId !== context.repair.targetLayerId) return reject('targetLayerId does not match the requested repair target');
    if (reply.replacementLayers.length === 0 && reply.reframe === null) return reject('repair must supply replacementLayers or reframe');
    if (!validateQueries(reply.queries, onRejection)) return false;
    const frozenIds = new Set(context.repair.frozenLayerIds);
    // Replacement may reuse targetLayerId or introduce fresh ids not colliding with frozen/replay ids.
    const replayIds = new Set(context.repair.replayLayerIds);
    for (const layer of reply.replacementLayers) {
      if (frozenIds.has(layer.id)) return reject('replacement reuses frozen layer id');
      if (replayIds.has(layer.id)) return reject('replacement reuses replay layer id');
    }
    const repairProgram = context.currentProgram;
    const postTarget = repairProgram.post.find(layer => layer.id === reply.targetLayerId);
    const target = postTarget ?? repairProgram.pre.find(layer => layer.id === reply.targetLayerId);
    if (target?.kind === 'patch' && 'op' in target.source && target.source.op === 'ground-composite'
      && reply.replacementLayers.some(layer => layer.kind === 'patch' && 'generative' in layer.source)
      && !reply.replacementLayers.some(layer => layer.id === target.id && layer.kind === 'patch'
        && 'op' in layer.source && layer.source.op === 'ground-composite')) {
      return reject('generative repair of ground-composite must retain the ground-composite layer');
    }
    if (postTarget && isFrameExtensionMatte(postTarget.where)
      && (reply.reframe !== null || reply.replacementLayers.some(layer => !isFrameExtensionMatte(layer.where)))) {
      return reject('frame-extension repair must keep frame-extension matte and omit reframe');
    }
    const reframeTarget = !target && repairProgram.reframe !== null
      && (reply.targetLayerId === '__reframe__' || reply.targetLayerId === 'reframe');
    if (!target && !reframeTarget) return reject('targetLayerId does not exist in currentProgram');
    const [replacement] = reply.replacementLayers;
    if (context.repair.openFindingId && target?.kind === 'patch' && reply.replacementLayers.length === 1
      && replacement?.kind === 'patch' && replacement.detail === target.detail && reply.queries.length === 0
      && reply.reframe === null && JSON.stringify(replacement.source) === JSON.stringify(target.source)
      && JSON.stringify(replacement.where) === JSON.stringify(target.where)
      && JSON.stringify(replacement.protect) === JSON.stringify(target.protect)
      && sameBlendSpec(replacement.blend, target.blend)) return reject('replacement is identical to the current layer');
    const effectiveFrame = reply.reframe ?? repairProgram.reframe;
    if (effectiveFrame?.kind === 'perspective') return reject('perspective reframe cannot be modified or retained in repair');
    const pre = repairProgram.pre.flatMap(layer => layer === target ? reply.replacementLayers : [layer]);
    if (effectiveFrame && pre.some(isReferenceLookLayer)) {
      return reject('match-reference-look cannot be combined with a reframe');
    }
    const post = reframeTarget ? [...repairProgram.post, ...reply.replacementLayers]
      : repairProgram.post.flatMap(layer => layer === postTarget ? reply.replacementLayers : [layer]);
    if (post.length > LIMIT.maxPostLayers) return reject(`post layers exceed limit of ${LIMIT.maxPostLayers}`);
    if (!postFrameSourcesAdmitted(post, effectiveFrame, onRejection)
      || !groundCompositeFrameAdmitted(pre, post, effectiveFrame, onRejection)) return false;
    const repairParts = postTarget || reframeTarget ? postFrameParts(knownParts, effectiveFrame) : knownParts;
    if (!layersOffered(reply.replacementLayers, offer, onRejection)) return false;
    if (!layersAdmitted(reply.replacementLayers, frozenIds, knownPicks, repairParts, context, imageServicesAllowed, offer, onRejection)) return false;
    if (reply.reframe !== null && !reframeAdmitted(reply.reframe, knownPicks, knownParts, context.scene, onRejection)) return false;
    if (!mirrorAdmitted(effectiveFrame, knownParts, context.scene, onRejection)) return false;
    return true;
  }

  if (reply.kind === 'layer-program-diff') {
    const baseProgram = context.mode === 'diff'
      ? context.currentProgram
      : context.mode === 'plan'
        ? context.startingProgram
        : undefined;
    if (!baseProgram) return reject('layer-program-diff is not offered in this mode');
    if (!validateQueries(reply.queries, onRejection)) return false;
    const existingPre = baseProgram.pre.filter(l => !reply.removeLayerIds.includes(l.id));
    const existingPost = baseProgram.post.filter(l => !reply.removeLayerIds.includes(l.id));
    const upsertPreIds = new Set(reply.upsertPre.map(l => l.id));
    const upsertPostIds = new Set(reply.upsertPost.map(l => l.id));
    const keptPreIds = new Set(existingPre.filter(l => !upsertPreIds.has(l.id)).map(l => l.id));
    if (!layersOffered([...reply.upsertPre, ...reply.upsertPost], offer, onRejection)) return false;
    if (!layersAdmitted(reply.upsertPre, keptPreIds, knownPicks, knownParts, context, imageServicesAllowed, offer, onRejection, true)) return false;
    const allPreIds = new Set([...keptPreIds, ...upsertPreIds]);
    const effectiveReframe = reply.keepReframe ? baseProgram.reframe : reply.reframe;
    if (effectiveReframe && (existingPre.some(layer => !upsertPreIds.has(layer.id) && isReferenceLookLayer(layer))
      || reply.upsertPre.some(isReferenceLookLayer))) return reject(REFERENCE_LOOK_REFRAME_REJECTION);
    const effectivePre = mergedDiffSection(baseProgram.pre, reply.upsertPre, reply.removeLayerIds);
    const effectivePost = mergedDiffSection(baseProgram.post, reply.upsertPost, reply.removeLayerIds);
    if (!mergedDiffSectionsAdmitted(effectivePre, effectivePost, onRejection)
      || !groundCompositeFrameAdmitted(effectivePre, effectivePost, effectiveReframe, onRejection)) return false;
    if (context.mode === 'diff' && reply.keepReframe && effectiveReframe?.kind === 'perspective' && !context.scene.perspectiveCompound) {
      // A retained perspective frame can keep its supported tone layers without a new compound request.
      if (!perspectiveProgramScopeAllowed({ reframe: effectiveReframe, pre: effectivePre, post: effectivePost,
        queries: [...baseProgram.queries, ...reply.queries] })) return false;
    } else if (!perspectivePlanAdmitted(context.scene, effectiveReframe, effectivePre, effectivePost, reply.queries.length + baseProgram.queries.length)) {
      return reject(perspectiveRejection(context.scene, effectiveReframe));
    }
    if (!postFrameSourcesAdmitted(effectivePost, effectiveReframe, onRejection)) return false;
    if (!reframeAdmitted(effectiveReframe, knownPicks, knownParts, context.scene, onRejection)) return false;
    if (!mirrorAdmitted(effectiveReframe, knownParts, context.scene, onRejection)) return false;
    const keptPostIds = new Set([...allPreIds, ...existingPost.filter(l => !upsertPostIds.has(l.id)).map(l => l.id)]);
    if (!layersAdmitted(reply.upsertPost, keptPostIds, knownPicks, postFrameParts(knownParts, effectiveReframe), context, imageServicesAllowed,
      offer, onRejection, true)) return false;
    const allIds = new Set([...keptPostIds, ...upsertPostIds, ...(effectiveReframe ? ['reframe', '__reframe__'] : [])]);
    if (allIds.size === 0) return reject(EMPTY_PROGRAM_REJECTION);
    if (reply.intent.some(item => !allIds.has(item.layerId))) return reject(intentLayerIdRejection(effectiveReframe !== null));
    // Near-match startingProgram diffs must declare the current request's own intents rather than inheriting blank or stale ones.
    if (context.mode === 'plan' && reply.intent.length === 0) return reject(INTENT_EMPTY_REJECTION);
    const survivingIntents = baseProgram.intent.filter(item => !reply.removeLayerIds.includes(item.layerId) && allIds.has(item.layerId));
    if (survivingIntents.length + reply.intent.length === 0) return reject(INTENT_EMPTY_REJECTION);
    return true;
  }

  return false;
}

// --- Finite-depth JSON Schema generator (compatible with Gemini / OpenAI / agy structured outputs) ---

const NORM_RECT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['left', 'top', 'right', 'bottom'],
  properties: {
    left: { type: 'integer', minimum: 0, maximum: GENERAL_IMAGE_REMOVAL_GRID },
    top: { type: 'integer', minimum: 0, maximum: GENERAL_IMAGE_REMOVAL_GRID },
    right: { type: 'integer', minimum: 0, maximum: GENERAL_IMAGE_REMOVAL_GRID },
    bottom: { type: 'integer', minimum: 0, maximum: GENERAL_IMAGE_REMOVAL_GRID },
  },
});

const NORM_POINT_SCHEMA = Object.freeze({
  type: 'array',
  minItems: 2,
  maxItems: 2,
  items: { type: 'integer', minimum: 0, maximum: GENERAL_IMAGE_REMOVAL_GRID },
});

const RGB_SCHEMA = Object.freeze({
  type: 'array',
  minItems: 3,
  maxItems: 3,
  items: { type: 'integer', minimum: 0, maximum: 255 },
});

const PART_REF_SCHEMA = Object.freeze({
  anyOf: [
    { type: 'object', additionalProperties: false, required: ['pick'], properties: { pick: { type: 'integer', minimum: 1, maximum: LIMIT.maxSceneParts } } },
    { type: 'object', additionalProperties: false, required: ['part'], properties: { part: { type: 'string' } } },
  ],
});

/** A ring width: outward 1..max; repair and diff wires also offer the inner ring -max..-1 (never 0, which the parser refuses). */
const RING_PX_SCHEMA = Object.freeze({ type: 'integer', minimum: 1, maximum: LIMIT.maxRingPx });
const SIGNED_RING_PX_SCHEMA = Object.freeze({
  anyOf: [{ type: 'integer', minimum: -LIMIT.maxRingPx, maximum: -1 }, RING_PX_SCHEMA],
});

/** Plan, diff and repair wires name part refs, rects, points and colours once under `$defs` (point turns keep them inline). */
const SHARED_PART_REF = Object.freeze({ $ref: '#/$defs/ref' });
const SHARED_NORM_RECT = Object.freeze({ $ref: '#/$defs/rect' });
const SHARED_NORM_POINT = Object.freeze({ $ref: '#/$defs/point' });
const SHARED_RGB = Object.freeze({ $ref: '#/$defs/rgb' });

/** The rect and colour leaves a layer or reframe schema writes: inline, or as refs to the turn's `$defs`. */
interface WireLeaves {
  readonly rect: Record<string, unknown>;
  readonly rgb: Record<string, unknown>;
}
const INLINE_LEAVES: WireLeaves = Object.freeze({ rect: NORM_RECT_SCHEMA, rgb: RGB_SCHEMA });
const SHARED_LEAVES: WireLeaves = Object.freeze({ rect: SHARED_NORM_RECT, rgb: SHARED_RGB });
/** Each shareable leaf by its `$defs` name; a turn defines only the names its wire references more than once. */
const SHARED_LEAF_DEFINITIONS = [['ref', PART_REF_SCHEMA], ['rect', NORM_RECT_SCHEMA], ['point', NORM_POINT_SCHEMA], ['rgb', RGB_SCHEMA]] as const;

function buildMatteExprSchema(
  depth: number,
  ref: Record<string, unknown> = PART_REF_SCHEMA,
  ringPx: Record<string, unknown> = RING_PX_SCHEMA,
): Record<string, unknown> {
  if (depth <= 0) return ref;
  const child = buildMatteExprSchema(depth - 1, ref, ringPx);
  return {
    anyOf: [
      ...(ref === PART_REF_SCHEMA ? PART_REF_SCHEMA.anyOf : [ref]),
      { type: 'object', additionalProperties: false, required: ['union'], properties: { union: { type: 'array', minItems: 1, maxItems: LIMIT.maxMatteTerms, items: child } } },
      { type: 'object', additionalProperties: false, required: ['intersect'], properties: { intersect: { type: 'array', minItems: 1, maxItems: LIMIT.maxMatteTerms, items: child } } },
      { type: 'object', additionalProperties: false, required: ['minus'], properties: { minus: { type: 'array', minItems: 2, maxItems: 2, items: child } } },
      { type: 'object', additionalProperties: false, required: ['ring', 'px'], properties: { ring: child, px: ringPx } },
      { type: 'object', additionalProperties: false, required: ['holesOf'], properties: { holesOf: child } },
      { type: 'object', additionalProperties: false, required: ['not'], properties: { not: child } },
    ],
  };
}

/**
 * Finite depth-1 wire schema keeps the serialized LayerProgram schema well under the agy 65 KiB wire limit
 * and the ~8k-token Plan budget; `protect` is a separate Layer field so `where - protect` needs no extra nesting,
 * while `parseMatteExpr` still accepts up to depth 3 when composed programmatically.
 */
const MATTE_EXPR_SCHEMA = buildMatteExprSchema(1);
/** The plan matte: outward rings only, its part refs shared. */
const PLAN_MATTE_EXPR_SCHEMA = buildMatteExprSchema(1, SHARED_PART_REF);
/** The repair and diff matte: shared part refs, and the inner ring (negative px) that shrinks a protect or where. */
const REPAIR_MATTE_EXPR_SCHEMA = buildMatteExprSchema(1, SHARED_PART_REF, SIGNED_RING_PX_SCHEMA);

/**
 * Every parsed query kind, as the reply filter reads it (`auto-hardware` also carries `interior-holes`). Each schema
 * variant offers its first kind; `capability-mask` has no variant, so no turn offers it.
 */
type OfferedQueryKind = 'find' | 'mark-stroke' | 'overlay-strokes' | 'auto-people' | 'auto-hardware' | 'person-selection' | 'capability-mask'
  | 'sam-points' | 'scattered-defects' | 'attached-shadow' | 'color-region';

type PartQueryVariantSchema = Record<string, unknown> & {
  readonly properties: Record<string, unknown> & { readonly kind: { readonly type: 'string'; readonly enum: readonly OfferedQueryKind[] } };
};

function partQueryVariants(
  ref: Record<string, unknown>,
  rect: Record<string, unknown>,
  point: Record<string, unknown>,
): readonly PartQueryVariantSchema[] {
  return [
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'noun', 'count'],
      properties: {
        kind: { type: 'string', enum: ['find'] },
        noun: { type: 'string', minLength: 1, maxLength: LIMIT.maxNounChars },
        count: { type: 'string', enum: ['one', 'all'] },
        within: { anyOf: [{ type: 'null' }, ref] },
        near: { anyOf: [{ type: 'null' }, rect] },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'near'],
      properties: { kind: { type: 'string', enum: ['mark-stroke'] }, near: rect },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'near'],
      properties: { kind: { type: 'string', enum: ['overlay-strokes'] }, near: rect },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind'],
      properties: { kind: { type: 'string', enum: ['auto-people'] } },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'inside'],
      properties: { kind: { type: 'string', enum: ['auto-hardware', 'interior-holes'] as OfferedQueryKind[] }, inside: ref },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'regionKey'],
      properties: { kind: { type: 'string', enum: ['person-selection'] }, regionKey: { type: 'string' } },
    },
    // Repair and diff only: they aim at what a reviewed draft showed.
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'foreground', 'background'],
      properties: {
        kind: { type: 'string', enum: ['sam-points'] },
        foreground: { type: 'array', maxItems: SAM_POINTS_PER_SIDE, items: point },
        background: { type: 'array', maxItems: SAM_POINTS_PER_SIDE, items: point },
        box: { anyOf: [{ type: 'null' }, rect] },
        within: { anyOf: [{ type: 'null' }, ref] },
        label: { anyOf: [{ type: 'null' }, { type: 'string', minLength: 1, maxLength: LIMIT.maxNounChars }] },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind'],
      properties: {
        kind: { type: 'string', enum: ['scattered-defects'] },
        surface: { anyOf: [{ type: 'null' }, ref] },
        polarity: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['light', 'dark'] }] },
        near: { anyOf: [{ type: 'null' }, rect] },
      },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'of'],
      properties: { kind: { type: 'string', enum: ['attached-shadow'] }, of: ref },
    },
    {
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'seed', 'near'],
      properties: {
        kind: { type: 'string', enum: ['color-region'] },
        seed: point,
        near: rect,
        within: { anyOf: [{ type: 'null' }, ref] },
        tolerance: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: COLOR_REGION_TOLERANCE.min, maximum: COLOR_REGION_TOLERANCE.max }] },
      },
    },
  ];
}

// capability-mask is not offered: no production host resolves it (every use grounds as missing). Saved role programs
// still carry it, so parsePartQuery keeps reading it.
const PLAN_QUERY_KINDS: readonly OfferedQueryKind[] = ['find', 'mark-stroke', 'overlay-strokes', 'auto-people', 'auto-hardware', 'person-selection'];
// person-selection resolves only from the person's own mark (the task wires resolvePersonSelection only for one), so a
// turn whose scene has no hasUserMask leaves it out of the plan and surface-repair menus: it could only fail to ground.
// mark-stroke grounds from pixels in its box, mark or not, and stays.
const withoutPersonSelection = (kinds: readonly OfferedQueryKind[]): readonly OfferedQueryKind[] =>
  Object.freeze(kinds.filter(kind => kind !== 'person-selection'));
const UNMARKED_PLAN_QUERY_KINDS = withoutPersonSelection(PLAN_QUERY_KINDS);
const SHARED_PART_QUERY_VARIANTS = partQueryVariants(SHARED_PART_REF, SHARED_NORM_RECT, SHARED_NORM_POINT);

/** The named query with only the listed kinds, its refs, rects and points shared under `$defs`. */
function sharedNamedQuerySchema(kinds: readonly OfferedQueryKind[]): Record<string, unknown> {
  const variants = SHARED_PART_QUERY_VARIANTS.filter(variant => kinds.includes(variant.properties.kind.enum[0]!));
  return { type: 'object', additionalProperties: false, required: ['id', 'query'], properties: { id: { type: 'string' }, query: { anyOf: variants } } };
}

const LAYER_INTENT_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['id', 'say', 'layerId'],
  properties: { id: { type: 'string' }, say: { type: 'string', minLength: 1, maxLength: LIMIT.maxIntentChars }, layerId: { type: 'string' } },
});

/** Which wording-gated repair ops this turn offers; the planner prompt and the schema read the same answer. */
export interface LayerProgramOperationOffer {
  readonly compression: boolean;
  readonly glare: boolean;
  /** Lighting, colour-match or composite wording; absent means not offered. */
  readonly harmonize?: boolean;
}
const OFFER_EVERY_OPERATION: LayerProgramOperationOffer = Object.freeze({ compression: true, glare: true, harmonize: true });
// Geometry runs only as reframe; as a patch source these throw SourceUnavailableError, so they are never offered there.
// adjust-tone-colour bakes exposure, white balance and saturation into pixels that adjust nodes (exposure,
// color-temperature, vibrance, color-balance) keep editable; saved programs that use it still parse and run.
const GEOMETRY_ONLY_OPERATIONS: readonly OperationKind[] = ['frame', 'straighten', 'upscale', 'adjust-tone-colour'];

/** What a repair target edits; a repair turn offers only the sources, queries and reframe that family can use. */
export type LayerProgramRepairFamily = 'removal' | 'tone' | 'mark' | 'background' | 'geometry';
type RepairSourceKind = 'fill' | 'inpaint' | 'asset';
interface RepairFamilyScope {
  readonly ops: readonly OperationKind[];
  readonly sources: readonly RepairSourceKind[];
  readonly queries: readonly OfferedQueryKind[];
  /** The queries when the turn's scene has no person's mark; absent means the same as `queries`. */
  readonly unmarkedQueries?: readonly OfferedQueryKind[];
  readonly reframe: boolean;
}
const EVERY_REPAIR_QUERY: readonly OfferedQueryKind[] = [...PLAN_QUERY_KINDS, 'sam-points', 'scattered-defects', 'attached-shadow', 'color-region'];
const SURFACE_REPAIR_QUERIES: readonly OfferedQueryKind[] = ['find', 'auto-people', 'auto-hardware', 'person-selection'];
const UNMARKED_SURFACE_REPAIR_QUERIES = withoutPersonSelection(SURFACE_REPAIR_QUERIES);
/**
 * The geometry family splits in two scopes: a frame-extension layer is refilled under the frame it keeps (admission
 * refuses a reframe on it), and a repair of the reframe itself has no patch layer to fill. Other files read the family.
 */
type RepairScopeKey = Exclude<LayerProgramRepairFamily, 'geometry'> | 'extension' | 'reframe';
const REPAIR_SCOPE_FAMILY: Readonly<Record<RepairScopeKey, LayerProgramRepairFamily>> = {
  removal: 'removal', tone: 'tone', mark: 'mark', background: 'background', extension: 'geometry', reframe: 'geometry',
};
// Adjust layers and (when offered) generative sources stay in every family: any failing layer may be retoned with an
// adjust touch-up or regenerated. Only a repair of the reframe may emit one; the others send reframe:null.
const REPAIR_FAMILY_SCOPES: Readonly<Record<RepairScopeKey, RepairFamilyScope>> = {
  removal: { ops: ['remove-mark', 'remove-corner-mark'], sources: ['fill', 'inpaint'], queries: EVERY_REPAIR_QUERY, reframe: false },
  tone: {
    ops: ['adjust-tone-colour', 'recolor-surface', 'masked-tone', 'match-reference-look', 'repair-compression', 'repair-glare', 'harmonize-appearance'],
    sources: [], queries: SURFACE_REPAIR_QUERIES, unmarkedQueries: UNMARKED_SURFACE_REPAIR_QUERIES, reframe: false,
  },
  mark: { ops: ['remove-mark', 'remove-corner-mark', 'replace-logo'], sources: ['fill', 'inpaint', 'asset'], queries: EVERY_REPAIR_QUERY, reframe: false },
  background: {
    ops: ['replace-background', 'cutout-background', 'ground-composite', 'studio-shadow', 'match-reference-look', 'harmonize-appearance'],
    sources: ['fill'], queries: SURFACE_REPAIR_QUERIES, unmarkedQueries: UNMARKED_SURFACE_REPAIR_QUERIES, reframe: false,
  },
  extension: { ops: [], sources: ['fill', 'inpaint'], queries: ['find'], reframe: false },
  reframe: { ops: [], sources: [], queries: ['find'], reframe: true },
};

function repairLayerScope(layer: Layer | undefined, program: LayerProgram, layerId: string): RepairScopeKey | null {
  if (!layer) return program.reframe !== null && (layerId === 'reframe' || layerId === '__reframe__') ? 'reframe' : null;
  if (layer.kind === 'adjust') return 'tone';
  if (isFrameExtensionMatte(layer.where)) return 'extension';
  const source = layer.source;
  if ('fill' in source || 'inpaint' in source) return 'removal';
  if ('asset' in source) return 'mark';
  if (!('op' in source)) return null; // generative (or a future source): any family, so the turn keeps the whole menu
  const op = source.op;
  for (const family of ['removal', 'mark', 'tone', 'background'] as const) {
    if (REPAIR_FAMILY_SCOPES[family].ops.includes(op)) return family;
  }
  return null;
}

/**
 * The families a repair turn targets (one per open finding), or null when the turn is not a repair or a target has no
 * family (a generative or unknown source, a missing layer): those turns keep the whole plan menu.
 */
export function layerProgramRepairFamilies(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram'>>,
): readonly LayerProgramRepairFamily[] | null {
  const scopes = repairScopeKeys(context);
  return scopes && [...new Set(scopes.map(scope => REPAIR_SCOPE_FAMILY[scope]))].sort();
}

function repairScopeKeys(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram'>>,
): readonly RepairScopeKey[] | null {
  const program = context.currentProgram;
  if (context.mode !== 'repair' || !context.repair || !program) return null;
  const targets = context.repair.openFindings?.map(finding => finding.targetLayerId) ?? [context.repair.targetLayerId];
  const scopes = new Set<RepairScopeKey>();
  for (const id of targets) {
    const scope = repairLayerScope([...program.pre, ...program.post].find(layer => layer.id === id), program, id);
    if (!scope) return null;
    scopes.add(scope);
  }
  return [...scopes];
}

/** Whether a repair turn may refill a frame-extension layer: an unscoped repair, or one whose targets include one. */
export function layerProgramRepairOffersExtension(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram'>>,
): boolean {
  const scopes = repairScopeKeys(context);
  return !scopes || scopes.includes('extension');
}

/**
 * The adjust ops a scoped repair offers when none of its targets is a tone layer: the five tone ops (the touch-up every
 * family keeps) plus any op the program being repaired already runs, so that layer can be re-emitted. Null means the
 * turn's whole menu: plan, diff, point, tone and unscoped repairs. narrowAdjustSubset narrows any turn to the tone ops.
 */
function narrowedAdjustOps(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram' | 'narrowAdjustSubset'>>,
): readonly LayerProgramAdjustOp[] | null {
  if (context.narrowAdjustSubset) return LAYER_PROGRAM_TONE_ADJUST_OPS;
  const families = layerProgramRepairFamilies(context);
  if (!families || families.includes('tone')) return null;
  const programOps = new Set<string>([...context.currentProgram?.pre ?? [], ...context.currentProgram?.post ?? []]
    .flatMap(layer => layer.kind === 'adjust' ? [layer.node.type] : []));
  return LAYER_PROGRAM_PARSED_ADJUST_OPS.filter(op => (LAYER_PROGRAM_TONE_ADJUST_OPS as readonly string[]).includes(op) || programOps.has(op));
}

/** The adjust ops one turn's schema and declarations offer; admission reads the same derivation. */
export function layerProgramOfferedAdjustOps(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram' | 'narrowAdjustSubset'>>,
): readonly LayerProgramAdjustOp[] {
  return narrowedAdjustOps(context) ?? LAYER_PROGRAM_ADJUST_OPS;
}

/**
 * Whether a turn's planner gets the parts' measured surface facts (`luma`, `rgb`, `periodic`, `reflective`): plan, diff
 * and repair turns that can retone. A point turn (no operations menu) and a repair scoped only to removal, mark or
 * geometry (no tone source) get the scene without them, byte-identical to a scene that never carried them.
 */
export function layerProgramTurnUsesSurfaceFacts(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram'>>,
): boolean {
  if (context.mode !== 'plan' && context.mode !== 'diff' && context.mode !== 'repair') return false;
  const families = layerProgramRepairFamilies(context);
  return !families || families.some(family => family === 'tone' || family === 'background');
}

const hasSurfaceFacts = (part: LayerProgramWirePart): boolean =>
  part.luma !== undefined || part.rgb !== undefined || part.periodic !== undefined || part.reflective !== undefined;

/** The scene without its measured compression flag (the same object when it has none); the offer and hint carry it. */
export function withoutCompressionFlag(scene: LayerProgramWireScene): LayerProgramWireScene {
  if (scene.compressionArtefacts === undefined) return scene;
  const { compressionArtefacts: _compressionArtefacts, ...rest } = scene;
  return rest;
}

/** The scene with every part's surface facts dropped (the same object when no part carries any). */
export function withoutPartSurfaceFacts(scene: LayerProgramWireScene): LayerProgramWireScene {
  if (!scene.parts.some(hasSurfaceFacts)) return scene;
  return { ...scene, parts: scene.parts.map(({ luma: _luma, rgb: _rgb, periodic: _periodic, reflective: _reflective, ...part }) => part) };
}

function repairScope(context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram'>>): RepairFamilyScope | null {
  const keys = repairScopeKeys(context);
  if (!keys) return null;
  const scopes = keys.map(key => REPAIR_FAMILY_SCOPES[key]);
  return {
    ops: [...new Set(scopes.flatMap(scope => scope.ops))],
    sources: [...new Set(scopes.flatMap(scope => scope.sources))],
    queries: [...new Set(scopes.flatMap(scope => scope.queries))],
    reframe: scopes.some(scope => scope.reframe),
  };
}

/**
 * The query kinds one turn's schema offers and its reply may use: the schema and the reply filter read this one answer.
 * Plan turns get the plan menu; diff turns and unscoped repairs every kind; a scoped repair its families' kinds. Without
 * the person's mark (scene.hasUserMask) the plan menu and the tone and background scopes leave out person-selection.
 */
export function layerProgramOfferedQueryKinds(
  context: Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram' | 'scene'>>,
): readonly OfferedQueryKind[] {
  if (context.mode === 'diff') return EVERY_REPAIR_QUERY;
  const marked = context.scene?.hasUserMask === true;
  if (context.mode === 'repair') {
    const keys = repairScopeKeys(context);
    if (!keys) return EVERY_REPAIR_QUERY;
    // The same union repairScope takes, each family's unmarked menu when the scene has no mark.
    return [...new Set(keys.flatMap(key => {
      const scope = REPAIR_FAMILY_SCOPES[key];
      return marked ? scope.queries : scope.unmarkedQueries ?? scope.queries;
    }))];
  }
  return marked ? PLAN_QUERY_KINDS : UNMARKED_PLAN_QUERY_KINDS;
}

const offeredKindOf = (kind: PartQuery['kind']): OfferedQueryKind => kind === 'interior-holes' ? 'auto-hardware' : kind;

/** The patch `{ op }` sources one turn offers, in registry order: shared by the schema and the planner's operations menu. */
export function layerProgramOfferedOperations(
  context: Pick<GeneralImageLayerProgramContext, 'scene' | 'refusedRungs'> & Partial<Pick<GeneralImageLayerProgramContext, 'mode' | 'repair' | 'currentProgram'>>,
  offer: LayerProgramOperationOffer,
): OperationKind[] {
  const { scene, refusedRungs } = context;
  const scope = repairScope(context);
  const opScene = {
    native: scene.native,
    working: scene.working,
    backdrop: scene.backdrop,
    subject: scene.subject,
    tilt: scene.tilt,
    corners: scene.corners,
    logoReference: scene.logoReference,
    toneReference: scene.toneReference,
    upscale: scene.upscale,
    ...(scene.markRemoval ? { markRemoval: true as const } : {}),
    ...(scene.localSkills ? { localSkills: scene.localSkills } : {}),
    ...(scene.localSkillSegmentation ? { localSkillSegmentation: true as const } : {}),
  };
  return OPERATION_KINDS.filter(op => !GEOMETRY_ONLY_OPERATIONS.includes(op)
    && (!scope || scope.ops.includes(op))
    && (op !== 'repair-compression' || offer.compression)
    && (op !== 'repair-glare' || offer.glare)
    && (op !== 'harmonize-appearance' || offer.harmonize === true)
    && !refusedRungs.includes(`source:op:${op}`)
    // Admission reads logoReference only for replace-logo (see the op check in layersAdmitted).
    && GENERAL_IMAGE_LAYER_OPERATIONS[op].available(op === 'replace-logo' ? opScene : { ...opScene, logoReference: false }));
}

function buildSourceSchema(
  context: GeneralImageLayerProgramContext,
  imageServicesAllowed: boolean,
  offer: LayerProgramOperationOffer,
  leaves: WireLeaves,
): Record<string, unknown> {
  const variants: Record<string, unknown>[] = [];
  const { scene, refusedRungs } = context;
  const scope = repairScope(context);
  const sourceInScope = (kind: RepairSourceKind) => !scope || scope.sources.includes(kind);
  if (!refusedRungs.includes('source:fill') && sourceInScope('fill')) {
    variants.push({
      type: 'object',
      additionalProperties: false,
      required: ['fill'],
      properties: { fill: { anyOf: [leaves.rgb, { type: 'string', enum: ['transparent', 'match-ring'] }] } },
    });
  }
  for (const op of layerProgramOfferedOperations(context, offer)) {
    const paramDefs = GENERAL_IMAGE_LAYER_OPERATIONS[op].parameters;
    variants.push({
      type: 'object',
      additionalProperties: false,
      required: ['op', 'params'],
      properties: {
        op: { type: 'string', enum: [op] },
        params: op === 'match-reference-look' ? { anyOf: [
          { type: 'object', additionalProperties: false, required: [], properties: {} },
          { type: 'object', additionalProperties: false, required: ['backdropOnly'], properties: { backdropOnly: { type: 'boolean' } } },
        ] } : {
          type: 'object',
          additionalProperties: false,
          required: Object.keys(paramDefs),
          properties: paramDefs,
        },
      },
    });
  }
  const inpaints: ('donor' | 'lama')[] = [];
  if (scene.inpaintDonorAvailable && !refusedRungs.includes('source:inpaint:donor')) inpaints.push('donor');
  if (scene.inpaintLamaAvailable && !refusedRungs.includes('source:inpaint:lama')) inpaints.push('lama');
  if (inpaints.length > 0 && sourceInScope('inpaint')) {
    variants.push({
      type: 'object',
      additionalProperties: false,
      required: ['inpaint'],
      properties: { inpaint: { type: 'string', enum: inpaints } },
    });
  }
  if (scene.logoReference && !refusedRungs.includes('source:asset') && sourceInScope('asset')) {
    variants.push({
      type: 'object',
      additionalProperties: false,
      required: ['asset', 'fit'],
      properties: {
        asset: { type: 'string' },
        fit: { type: 'string', enum: ['contain', 'mark'] },
        finish: { anyOf: [{ type: 'null' }, { type: 'string', enum: ['print', 'decal'] }] },
        box: { anyOf: [{ type: 'null' }, leaves.rect] },
      },
    }, {
      // corner-inset places itself in the corner, so parseSource refuses a finish or box on it.
      type: 'object',
      additionalProperties: false,
      required: ['asset', 'fit'],
      properties: { asset: { type: 'string' }, fit: { type: 'string', enum: ['corner-inset'] } },
    });
  }
  if (imageServicesAllowed && scene.generativeEditAvailable && !refusedRungs.includes('source:generative')) {
    variants.push({
      type: 'object',
      additionalProperties: false,
      required: ['generative'],
      properties: {
        generative: {
          type: 'object',
          additionalProperties: false,
          required: ['prompt', 'refs'],
          properties: {
            prompt: { type: 'string', minLength: 1, maxLength: LIMIT.maxGenerativePromptChars },
            refs: { type: 'array', maxItems: LIMIT.maxGenerativeRefs, items: { type: 'string' } },
          },
        },
      },
    });
  }
  return { anyOf: variants };
}

// Keep parameter bounds in the strict schema so out-of-range adjustment values cannot pass generation and fail parsing.
function adjustParamRuleSchema(rule: ScalarParamRule): Record<string, unknown> {
  return rule.kind === 'choice'
    ? { type: 'string', enum: [...rule.values] }
    : { type: rule.kind, minimum: rule.min, maximum: rule.max };
}

function buildAdjustNodeSchema(ops: readonly LayerProgramAdjustOp[], strict = false): Record<string, unknown> {
  // Strict structured outputs forbid an open parameter bag, so name each operation's parameters exactly.
  if (strict) {
    return {
      anyOf: ops.map(op => ({
        type: 'object',
        additionalProperties: false,
        required: ['type', 'params'],
        properties: {
          type: { type: 'string', enum: [op] },
          params: {
            type: 'object',
            additionalProperties: false,
            required: [],
            properties: Object.fromEntries(Object.entries(LAYER_PROGRAM_ADJUST_PARAM_RULES[op]).map(([name, rule]) => [name, adjustParamRuleSchema(rule)])),
          },
          opacity: { type: 'number', minimum: 0, maximum: 1 },
        },
      })),
    };
  }
  // Compact param-bag schema keeps the full serialized LayerProgram schema well below agyCliProtocol's 65 KiB cap;
  // parseAdjustmentNodeValue enforces exact per-op parameter names and numeric/enum bounds on every reply.
  return {
    type: 'object',
    additionalProperties: false,
    required: ['type', 'params'],
    properties: {
      type: { type: 'string', enum: [...ops] },
      params: {
        type: 'object',
        additionalProperties: { anyOf: [{ type: 'number' }, { type: 'string' }] },
      },
      opacity: { type: 'number', minimum: 0, maximum: 1 },
    },
  };
}

function buildLayerSchema(
  context: GeneralImageLayerProgramContext,
  imageServicesAllowed: boolean,
  matteSchema = MATTE_EXPR_SCHEMA,
  strict = false,
  offer = OFFER_EVERY_OPERATION,
  leaves = INLINE_LEAVES,
): Record<string, unknown> {
  const source = buildSourceSchema(context, imageServicesAllowed, offer, leaves);
  // A scoped repair whose family has no source on offer here keeps only the adjust layer.
  const patchOffered = (source.anyOf as unknown[]).length > 0;
  return {
    anyOf: [
      {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'where', 'node'],
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['adjust'] },
          where: matteSchema,
          protect: { anyOf: [{ type: 'null' }, matteSchema] },
          node: buildAdjustNodeSchema(layerProgramOfferedAdjustOps(context), strict),
        },
      },
      ...(patchOffered ? [{
        type: 'object',
        additionalProperties: false,
        required: ['id', 'kind', 'where', 'source', 'detail'],
        properties: {
          id: { type: 'string' },
          kind: { type: 'string', enum: ['patch'] },
          where: matteSchema,
          protect: { anyOf: [{ type: 'null' }, matteSchema] },
          over: { anyOf: [{ type: 'null' }, { type: 'string' }] },
          source,
          detail: { type: 'string', enum: [...DETAIL_MODES] },
        },
      }] : []),
    ],
  };
}

function buildReframeSchema(scene: LayerProgramWireScene, matteSchema = MATTE_EXPR_SCHEMA, leaves = INLINE_LEAVES): Record<string, unknown> {
  const variants: Record<string, unknown>[] = [{ type: 'null' }];
  const frameRequired = ['kind', 'width', 'height', 'square', 'margin', 'marginPixels', 'padding'];
  const frameKind = { type: 'string', enum: ['frame'] };
  const framePadding = { anyOf: [leaves.rgb, { type: 'string', enum: ['transparent', 'auto'] }] };
  // ag-mirrorplan: optional, so a frame without them is main's frame; parseFrameMirror reads null as absent.
  const frameMirror = {
    mirror: {
      type: 'string', enum: [...FRAME_MIRROR_AXES],
      description: 'Flips the whole photo on this axis before it is framed (horizontal swaps left and right).',
    },
    keepReadable: {
      type: 'array', minItems: 1, maxItems: MAX_KEEP_READABLE_PARTS, items: { type: 'string' },
      description: 'Text, logo, label or mark part ids, clear of the product, whose pixels stay unflipped so they still read in a mirrored frame.',
    },
  };
  variants.push({
    type: 'object',
    additionalProperties: false,
    required: frameRequired,
    properties: {
      kind: frameKind,
      width: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      height: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      square: { type: 'boolean' },
      margin: { anyOf: [{ type: 'null' }, { type: 'number', minimum: 0, maximum: 0.49 }] },
      marginPixels: { anyOf: [{ type: 'null' }, { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION }] },
      subject: { anyOf: [{ type: 'null' }, matteSchema] },
      padding: framePadding,
      expand: { type: 'null' },
      ...frameMirror,
    },
  });
  variants.push({
    type: 'object',
    additionalProperties: false,
    required: [...frameRequired, 'expand'],
    properties: {
      kind: frameKind,
      width: { type: 'integer', enum: [0] },
      height: { type: 'integer', enum: [0] },
      square: { type: 'boolean', enum: [false] },
      margin: { type: 'null' },
      marginPixels: { type: 'null' },
      subject: { type: 'null' },
      padding: framePadding,
      expand: {
        type: 'object',
        additionalProperties: false,
        required: ['left', 'top', 'right', 'bottom'],
        properties: Object.fromEntries(['left', 'top', 'right', 'bottom'].map(side =>
          [side, { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION }])),
      },
      ...frameMirror,
    },
  });
  variants.push({
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'width', 'height', 'rotationDegrees'],
    properties: {
      kind: { type: 'string', enum: ['straighten'] },
      width: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      height: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      rotationDegrees: {
        anyOf: [
          { type: 'null' },
          { type: 'number', minimum: -GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES, maximum: GENERAL_IMAGE_STRAIGHTEN_MAX_DEGREES },
        ],
      },
    },
  });
  if (scene.perspective && !scene.hasUserMask) {
    const compound = scene.perspectiveCompound;
    const width = compound?.kind === 'output-crop' ? compound.width : 0;
    const height = compound?.kind === 'output-crop' ? compound.height : 0;
    const description = compound?.kind === 'tone'
      ? `Measure verticals on device and crop to original pixels. Put whole-photo tone adjustments in ${compound.position}; leave the other layer list and queries empty.`
      : compound?.kind === 'output-crop'
        ? 'Measure verticals on device and crop to the exact requested dimensions in one transform. Leave pre, post and queries empty.'
        : 'For an explicit whole-photo keystone request, measure verticals on device and crop to original pixels. Leave pre, post and queries empty.';
    variants.push({
      type: 'object', additionalProperties: false, required: ['kind', 'width', 'height'],
      description,
      properties: { kind: { type: 'string', enum: ['perspective'] }, width: { type: 'integer', enum: [width] }, height: { type: 'integer', enum: [height] } },
    });
  }
  if (scene.upscale) {
    variants.push({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'scale', 'width', 'height'],
      properties: {
        kind: { type: 'string', enum: ['upscale'] },
        scale: { type: 'number', minimum: 1, maximum: UPSCALE_MODEL_SCALE },
        width: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
        height: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      },
    });
  }
  variants.push({
    type: 'object',
    additionalProperties: false,
    required: ['kind', 'box', 'width', 'height', 'margin', 'padding'],
    properties: {
      kind: { type: 'string', enum: ['crop'] },
      box: leaves.rect,
      width: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      height: { type: 'integer', minimum: 0, maximum: MAX_PROJECT_DIMENSION },
      native: { type: 'boolean' },
      margin: { type: 'number', minimum: 0, maximum: 0.49 },
      padding: { anyOf: [leaves.rgb, { type: 'string', enum: ['auto', 'refuse'] }] },
    },
  });
  return { anyOf: variants };
}

const CANNOT_MEET_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'layerId', 'reason', 'deliverBestDraft', 'summary'],
  properties: {
    kind: { type: 'string', enum: ['layer-program-cannot-meet'] },
    layerId: { anyOf: [{ type: 'null' }, { type: 'string' }] },
    reason: { type: 'string', minLength: 1, maxLength: LIMIT.maxReasonChars },
    deliverBestDraft: { type: 'boolean' },
    summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
  },
});

/** CANNOT_MEET_SCHEMA plus the planner's structured need for new pixels (see `layerProgramOffersNeedsNewPixels`). */
const CANNOT_MEET_NEEDS_NEW_PIXELS_SCHEMA = Object.freeze({
  ...CANNOT_MEET_SCHEMA,
  required: [...CANNOT_MEET_SCHEMA.required, 'needsNewPixels'],
  properties: {
    ...CANNOT_MEET_SCHEMA.properties,
    needsNewPixels: { anyOf: [{ type: 'null' }, {
      type: 'object',
      additionalProperties: false,
      required: ['reason'],
      properties: { reason: { type: 'string', minLength: 1, maxLength: LIMIT.maxReasonChars } },
    }] },
  },
});

/** Optional on a plan: each asked part the plan leaves out, so the rest still runs. */
const DECLINED_SCHEMA = Object.freeze({
  type: 'array',
  maxItems: LAYER_PROGRAM_DECLINED_LIMITS.maxEntries,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['say', 'reason', 'kind'],
    properties: {
      say: { type: 'string', minLength: 1, maxLength: LAYER_PROGRAM_DECLINED_LIMITS.maxChars },
      reason: { type: 'string', minLength: 1, maxLength: LAYER_PROGRAM_DECLINED_LIMITS.maxChars },
      kind: { type: 'string', enum: LAYER_PROGRAM_DECLINED_KINDS },
    },
  },
});

/** Optional on a plan: which intent, declined entry or `keep` answers each part of the request, quoted word for word. */
const COVERAGE_SCHEMA = Object.freeze({
  type: 'array',
  maxItems: LAYER_PROGRAM_COVERAGE_LIMITS.maxEntries,
  items: {
    type: 'object',
    additionalProperties: false,
    required: ['quote', 'by'],
    properties: { quote: { type: 'string', minLength: 1, maxLength: LAYER_PROGRAM_COVERAGE_LIMITS.maxChars }, by: { type: 'string' } },
  },
});

const QUESTION_SCHEMA = Object.freeze({
  type: 'object',
  additionalProperties: false,
  required: ['kind', 'question', 'options'],
  properties: {
    kind: { type: 'string', enum: ['question'] },
    question: { type: 'string' },
    options: { type: 'array', maxItems: 4, items: { type: 'string' } },
  },
});

// ── 4. Finite JSON schema builder ─────────────────────────────────────────
/** Builds the strict provider-neutral JSON schema for a `LayerProgram` model turn (`{ proposal }`). */
export function generalImageLayerProgramSchema(
  context: GeneralImageLayerProgramContext,
  imageServicesAllowed: boolean,
  compactPrompt = false,
  offer: LayerProgramOperationOffer = OFFER_EVERY_OPERATION,
): Record<string, unknown> {
  if (context.mode === 'review' && context.review?.candidateLabels) {
    return {
      type: 'object',
      additionalProperties: false,
      required: ['proposal'],
      properties: {
        proposal: {
          type: 'object',
          additionalProperties: false,
          required: ['kind', 'decision'],
          properties: {
            kind: { type: 'string', enum: ['layer-program-rank'] },
            decision: candidateRankResponseSchema(context.review.candidateLabels, context.review.candidateRejections),
          },
        },
      },
    };
  }
  // Share repeated matte, layer, part ref, rect, point and colour definitions in plan, diff and repair: strict schemas
  // stay well under the 65 KiB wire cap and the planner reads each once.
  const shareDefinitions = context.mode === 'plan' || context.mode === 'diff' || context.mode === 'repair';
  const matteSchema = shareDefinitions ? { $ref: '#/$defs/matte' } : MATTE_EXPR_SCHEMA;
  const leaves = shareDefinitions ? SHARED_LEAVES : INLINE_LEAVES;
  // Only the agy prompt is compact; every other planner sends this schema as strict structured output.
  const strict = !compactPrompt;
  const layerDefinition = buildLayerSchema(context, imageServicesAllowed, matteSchema, strict, offer, leaves);
  const layerSchema = shareDefinitions ? { $ref: '#/$defs/layer' } : layerDefinition;
  const reframeSchema = buildReframeSchema(context.scene, matteSchema, leaves);
  // A repair scoped to one family offers only that family's queries, and a reframe only for geometry.
  const scope = repairScope(context);
  const repairReframeSchema = scope && !scope.reframe ? { type: 'null' } : reframeSchema;
  const querySchema = sharedNamedQuerySchema(layerProgramOfferedQueryKinds(context));
  const proposals: Record<string, unknown>[] = [];

  if (context.mode === 'plan') {
    if (context.startingProgram) {
      // Near-match memory hit: edit the proven startingProgram via a minimal diff instead of emitting
      // both full plan and diff schemas (which would exceed the 65 KiB wire schema limit).
      proposals.push({
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'intent', 'queries', 'removeLayerIds', 'upsertPre', 'reframe', 'keepReframe', 'upsertPost', 'summary'],
        properties: {
          kind: { type: 'string', enum: ['layer-program-diff'] },
          intent: { type: 'array', minItems: 1, maxItems: LIMIT.maxIntents, items: LAYER_INTENT_SCHEMA },
          queries: { type: 'array', maxItems: LIMIT.maxQueries, items: querySchema },
          removeLayerIds: { type: 'array', maxItems: LIMIT.maxPreLayers + LIMIT.maxPostLayers, items: { type: 'string' } },
          upsertPre: { type: 'array', maxItems: LIMIT.maxPreLayers, items: layerSchema },
          reframe: reframeSchema,
          keepReframe: { type: 'boolean' },
          upsertPost: { type: 'array', maxItems: LIMIT.maxPostLayers, items: layerSchema },
          summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
        },
      });
    } else {
      proposals.push({
        type: 'object',
        additionalProperties: false,
        required: ['kind', 'intent', 'queries', 'pre', 'reframe', 'post', 'summary'],
        properties: {
          kind: { type: 'string', enum: ['layer-program-plan'] },
          intent: { type: 'array', minItems: 1, maxItems: LIMIT.maxIntents, items: LAYER_INTENT_SCHEMA },
          queries: { type: 'array', maxItems: LIMIT.maxQueries, items: querySchema },
          pre: { type: 'array', maxItems: LIMIT.maxPreLayers, items: layerSchema },
          reframe: reframeSchema,
          post: { type: 'array', maxItems: LIMIT.maxPostLayers, items: layerSchema },
          summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
          declined: DECLINED_SCHEMA,
          coverage: COVERAGE_SCHEMA,
        },
      });
    }
    proposals.push(layerProgramOffersNeedsNewPixels(context) ? CANNOT_MEET_NEEDS_NEW_PIXELS_SCHEMA : CANNOT_MEET_SCHEMA);
    proposals.push(QUESTION_SCHEMA);
  } else if (context.mode === 'repair' && context.repair?.openFindings) {
    const ids = context.repair.openFindings.map(finding => finding.findingId);
    const findingId = { type: 'string', enum: ids };
    proposals.push({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'decisions', 'summary'],
      properties: {
        kind: { type: 'string', enum: ['layer-program-repair-findings'] },
        decisions: {
          type: 'array', minItems: ids.length, maxItems: ids.length,
          items: { anyOf: [
            {
              type: 'object', additionalProperties: false, required: ['findingId', 'decision', 'reason'],
              properties: { findingId, decision: { type: 'string', enum: ['cannot'] }, reason: { type: 'string', minLength: 1, maxLength: LIMIT.maxReasonChars } },
            },
            {
              type: 'object', additionalProperties: false, required: ['findingId', 'decision', 'operation'],
              properties: {
                findingId,
                decision: { type: 'string', enum: ['fix-with-operation'] },
                operation: {
                  type: 'object', additionalProperties: false, required: ['queries', 'replacementLayers', 'reframe'],
                  properties: {
                    queries: { type: 'array', maxItems: LIMIT.maxQueries, items: querySchema },
                    replacementLayers: { type: 'array', maxItems: LIMIT.maxReplacementLayers, items: layerSchema },
                    reframe: repairReframeSchema,
                  },
                },
              },
            },
          ] },
        },
        summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
      },
    });
  } else if (context.mode === 'repair') {
    proposals.push({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'targetLayerId', 'queries', 'replacementLayers', 'reframe', 'summary'],
      properties: {
        kind: { type: 'string', enum: ['layer-program-repair'] },
        targetLayerId: compactPrompt ? { type: 'string' } : { type: 'string', enum: [context.repair?.targetLayerId ?? ''] },
        queries: { type: 'array', maxItems: LIMIT.maxQueries, items: querySchema },
        replacementLayers: { type: 'array', maxItems: LIMIT.maxReplacementLayers, items: layerSchema },
        reframe: repairReframeSchema,
        summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
      },
    });
    proposals.push(CANNOT_MEET_SCHEMA);
  } else if (context.mode === 'diff') {
    proposals.push({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'intent', 'queries', 'removeLayerIds', 'upsertPre', 'reframe', 'keepReframe', 'upsertPost', 'summary'],
      properties: {
        kind: { type: 'string', enum: ['layer-program-diff'] },
        intent: { type: 'array', maxItems: LIMIT.maxIntents, items: LAYER_INTENT_SCHEMA },
        queries: { type: 'array', maxItems: LIMIT.maxQueries, items: querySchema },
        removeLayerIds: { type: 'array', maxItems: LIMIT.maxPreLayers + LIMIT.maxPostLayers, items: { type: 'string' } },
        upsertPre: { type: 'array', maxItems: LIMIT.maxPreLayers, items: layerSchema },
        reframe: reframeSchema,
        keepReframe: { type: 'boolean' },
        upsertPost: { type: 'array', maxItems: LIMIT.maxPostLayers, items: layerSchema },
        summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
      },
    });
    proposals.push(CANNOT_MEET_SCHEMA);
    proposals.push(QUESTION_SCHEMA);
  } else if (context.mode === 'point') {
    const picks = context.point?.candidatePicks.map(c => c.pick) ?? [];
    proposals.push({
      type: 'object',
      additionalProperties: false,
      required: ['kind', 'queryId', 'selectedPick', 'near', 'summary'],
      properties: {
        kind: { type: 'string', enum: ['layer-program-point'] },
        queryId: { type: 'string', enum: [context.point?.queryId ?? ''] },
        selectedPick: picks.length > 0 ? { anyOf: [{ type: 'null' }, { type: 'integer', enum: picks }] } : { type: 'null' },
        near: { anyOf: [{ type: 'null' }, NORM_RECT_SCHEMA] },
        summary: { type: 'string', minLength: 1, maxLength: LIMIT.maxSummaryChars },
      },
    });
  } else if (context.mode === 'review') {
    const allowedIds = context.review?.allowedLayerIds ?? [];
    const groundingQuestions = context.review?.groundingQuestions ?? [];
    const delta = context.review?.deltaReview;
    const reviewProps: Record<string, unknown> = {
      kind: { type: 'string', enum: ['layer-program-review'] },
      findings: reviewDefectArraySchema(compactPrompt ? [] : allowedIds, Boolean(delta)),
    };
    const requiredReviewFields = ['kind', 'findings'];
    if (delta) {
      reviewProps.resolutions = {
        type: 'array', minItems: delta.openFindings.length, maxItems: delta.openFindings.length,
        items: {
          type: 'object', additionalProperties: false, required: ['findingId', 'status'],
          properties: {
            findingId: { type: 'string', enum: delta.openFindings.map(finding => finding.findingId) },
            status: { type: 'string', enum: ['resolved', 'persists', 'worsened'] },
          },
        },
      };
      requiredReviewFields.push('resolutions');
    }
    if (groundingQuestions.length > 0) {
      const queryIds = groundingQuestions.map(q => q.queryId);
      const allowedPicks = [...new Set(groundingQuestions.flatMap(q => q.candidates.map(c => c.pick)))];
      reviewProps.groundingPicks = {
        type: 'array',
        maxItems: groundingQuestions.length,
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['queryId', 'selectedPick'],
          properties: {
            queryId: { type: 'string', enum: queryIds },
            selectedPick: allowedPicks.length > 0
              ? { anyOf: [{ type: 'null' }, { type: 'integer', enum: allowedPicks }] }
              : { type: 'null' },
          },
        },
      };
      requiredReviewFields.push('groundingPicks');
    }
    proposals.push({
      type: 'object',
      additionalProperties: false,
      required: requiredReviewFields,
      properties: reviewProps,
    });
  }

  const repairWire = context.mode === 'repair' || context.mode === 'diff';
  const sharedDefinitions: Record<string, unknown> = { matte: repairWire ? REPAIR_MATTE_EXPR_SCHEMA : PLAN_MATTE_EXPR_SCHEMA, layer: layerDefinition };
  const built = {
    ...(shareDefinitions ? { $defs: sharedDefinitions } : {}),
    type: 'object',
    additionalProperties: false,
    required: ['proposal'],
    properties: { proposal: proposals.length === 1 ? proposals[0] : { anyOf: proposals } },
  };
  const schema = shareDefinitions ? withSharedLeaves(built) : built;
  return strict ? requireEveryProperty(schema) as Record<string, unknown> : schema;
}

/**
 * Defines each leaf the wire refers to more than once under `$defs`, and writes a leaf it refers to once back inline
 * (one ref plus its definition is longer than the leaf). Which values the schema accepts does not change.
 */
function withSharedLeaves(schema: Record<string, unknown>): Record<string, unknown> {
  let wire = JSON.stringify(schema);
  const leaves: Record<string, unknown> = {};
  for (const [name, definition] of SHARED_LEAF_DEFINITIONS) {
    const ref = JSON.stringify({ $ref: `#/$defs/${name}` });
    const uses = wire.split(ref).length - 1;
    if (uses === 1) wire = wire.replace(ref, () => JSON.stringify(definition));
    else if (uses > 1) leaves[name] = definition;
  }
  const out = JSON.parse(wire) as Record<string, unknown>;
  out.$defs = { ...(isRecord(out.$defs) ? out.$defs : {}), ...leaves };
  return out;
}

function nullableSchema(schema: unknown): unknown {
  if (!isRecord(schema) || schema.type === 'null') return schema;
  // The ["T","null"] union is the shorter form every planner dialect here already reads.
  if (typeof schema.type === 'string' && ['number', 'integer', 'string', 'boolean'].includes(schema.type) && schema.enum === undefined) return { ...schema, type: [schema.type, 'null'] };
  if (Array.isArray(schema.anyOf)) {
    return schema.anyOf.some(branch => isRecord(branch) && branch.type === 'null') ? schema : { ...schema, anyOf: [{ type: 'null' }, ...schema.anyOf] };
  }
  return { anyOf: [{ type: 'null' }, schema] };
}

/**
 * Strict structured outputs (OpenAI and Codex) reject a schema in which any object leaves a property out of
 * `required`, so each optional property becomes required and nullable; the parsers read null as absent.
 * A schema that already requires every property comes back unchanged.
 */
export function requireEveryProperty(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(requireEveryProperty);
  if (!isRecord(schema)) return schema;
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(schema)) {
    if (key === 'enum' || key === 'const') out[key] = value;
    else if ((key === 'properties' || key === '$defs') && isRecord(value)) out[key] = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, requireEveryProperty(child)]));
    else out[key] = requireEveryProperty(value);
  }
  if (isRecord(out.properties)) {
    const required = Array.isArray(schema.required) ? schema.required : [];
    const names = Object.keys(out.properties);
    if (names.some(name => !required.includes(name))) {
      out.properties = Object.fromEntries(names.map(name => [name, required.includes(name) ? (out.properties as Record<string, unknown>)[name] : nullableSchema((out.properties as Record<string, unknown>)[name])]));
      out.required = names;
    }
  }
  return out;
}
