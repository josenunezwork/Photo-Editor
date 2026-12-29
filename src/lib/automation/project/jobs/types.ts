import { PROJECT_METHOD_JOB_KIND, decodeProjectMethodScope, decodeProjectMethodResult, decodeProjectMethodKeep, decodeProjectMethodMarkLearningOutcome, decodeProjectMethodSourceHead, type ProjectMethodScope, type ProjectMethodResultReceipt, type ProjectMethodKeepJournal, type ProjectMethodMarkLearningOutcome, type ProjectMethodSourceHead } from './projectMethodTypes';
import type { AutomationProjectResultReceipt } from '@/lib/automation/recipe/runtime';
import { type AutomationRecipe, type AutomationRecipeStep } from '@/lib/automation/recipe/recipeTypes';
import { parseStoredAutomationRecipeJson } from '@/lib/automation/recipe/recipeValidation';
import { hasPortableCredentialOrToken, inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';
import {
  inspectPlainPngBase64,
  PLAIN_PNG_DEFAULT_MAX_BYTES,
  PLAIN_PNG_DEFAULT_MAX_DIMENSION,
} from '@/lib/image/plainPng';
import {
  assertLookPresetSnapshotCoverage,
  type LookPresetSnapshotV1,
} from '@/lib/automation/project/lookPresetSnapshots';
import { isSourceFileWitness, type SourceFileWitness } from '@/lib/automation/core/sourceFileWitness';
import { projectBatchActionPolicyErrors } from '@/lib/automation/project/projectBatchActionPolicy';
import { parseAdaptiveGoalEnvelopeV1, type AdaptiveGoalEnvelopeV1 } from './goalEnvelope';
import {
  createDetachedProjectMissionScopeV1,
  type ProjectMissionScopeV1,
} from '@/lib/automation/project/projectMissionScope';

/**
 * Durable, local-only automation job contracts.
 *
 * These records deliberately contain plans and operational metadata only. They
 * must never become a convenient cache for pixels, blobs, provider credentials,
 * or raw model responses.
 */

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Job, plan and item shapes — Job status, targets, plans, items, receipts, rollout and lease types.
//   2. Submissions, events and policy — Submission, fence, event and jobs-policy shapes and defaults.
//   3. Metadata safety — Credential, opaque-value and approved-mark checks on stored job metadata.
//   4. Decoders — Strict decoders for attachments, plans, recipes, provenance and receipts.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Job, plan and item shapes ────────────────────────────────────────

export type AutomationJobStatus =
  | 'queued'
  | 'running'
  | 'paused'
  | 'interrupted'
  | 'succeeded'
  | 'failed'
  | 'cancelled';

export type AutomationTerminalStatus = 'succeeded' | 'failed' | 'cancelled';

export type AutomationScalarMetadata = null | boolean | number | string;

export interface AutomationFileHandleAttachmentMeta {
  kind: 'file-handle';
  id: string;
  name: string;
  mimeType: string | null;
  byteLength: number | null;
  lastModified: number | null;
  relativePath: string | null;
}

export interface AutomationProjectDocumentAttachmentMeta {
  kind: 'project-document';
  id: string;
  projectId: string;
  documentRefId: string;
  name: string;
  /** Required for handle-backed durable sources; absent for snapshots/legacy records. */
  sourceWitness?: SourceFileWitness;
  /** The approved canary source; a later mismatch must abort this AI treatment. */
  approvedCanary?: true;
}

/** Metadata references only; neither variant can carry file contents or pixels. */
export type AutomationJobAttachmentMeta =
  | AutomationFileHandleAttachmentMeta
  | AutomationProjectDocumentAttachmentMeta;

export type AutomationJobTarget =
  | { kind: 'active-document'; documentId: string | null }
  /** `projectName` is an optional, bounded display fallback for deleted projects. */
  | { kind: 'project'; projectId: string; projectName?: string }
  | { kind: 'attachments' };

export interface AutomationJobPlanStep {
  id: string;
  label: string;
  /** External side effects require operator review after an uncertain attempt. */
  sideEffect: 'none' | 'external';
}

/** Bounded approval provenance for an AI treatment; never includes its goal or inputs. */
export interface AutomationJobPlannerProvenance {
  kind: 'ai-treatment-plan-v1';
  providerLabel: string;
  modelLabel: string;
  planFingerprint: string;
  plannedAt: string;
  planSource: 'local-companion' | 'imported-plan';
  intentMode: 'teach-by-example' | 'describe-goal' | 'unknown';
  plannerRole: 'fast' | 'reasoning' | 'unknown';
  /**
   * An intentionally tiny receipt from a successful local planning pass.
   * It excludes the goal, images, model output, tool arguments, and reasoning.
   * Older and imported-plan records deliberately omit it.
   */
  planningActivity?: AutomationJobPlanningActivitySummary;
}

export interface AutomationJobPlanningActivitySummary {
  kind: 'planning-activity-v1';
  maxRounds: number;
  maxOutputTokens: number;
  observedRound: number;
  finalStage: 'plan-validated';
  thinkingLevel: 'minimal' | 'low' | 'medium';
}

export interface AutomationJobPlan {
  schemaVersion: 1;
  /**
   * Interactive Agent Runs are durable recovery records, not recipes that a
   * background worker may claim.  Their remaining recipe-shaped fields are a
   * fixed display descriptor for the existing Jobs surface only.
   */
  kind: 'project-method-v1' | 'project-batch-v1' | 'generic-v1' | 'interactive-agent-run-v1' | 'project-look-rollout-v1' | 'creative-series-adaptation-v1';
  projectMethod?: ProjectMethodScope;
  recipeId: string;
  recipeVersion: string;
  /** Exact validated recipe used by this job; durable replay never re-resolves by id. */
  recipeSnapshot: AutomationRecipe;
  target: AutomationJobTarget;
  parameters: { [key: string]: AutomationScalarMetadata };
  attachments: AutomationJobAttachmentMeta[];
  steps: AutomationJobPlanStep[];
  /** Optional because generic and legacy jobs have no AI planner provenance. */
  plannerProvenance?: AutomationJobPlannerProvenance;
  /** Immutable definitions for look presets referenced by a durable recipe. */
  lookPresetSnapshots?: LookPresetSnapshotV1[];
  /**
   * Optional, frozen local selection provenance for a reviewed Project Mission.
   * It remains correlation material only; attachments remain execution authority.
   */
  projectMissionScope?: ProjectMissionScopeV1;
  /** Reviewed, local-only adaptive authority. It deliberately contains only a goal digest. */
  goalEnvelopeSnapshot?: AdaptiveGoalEnvelopeV1;
  envelopeFingerprint?: string;
  envelopeProvenance?: { kind: 'reviewed-adaptive-envelope-v1'; reviewedAt: number; approvedCanaryDocumentRefId: string };
  /**
   * The closed rollout scope. Present exactly when `kind` is
   * `project-look-rollout-v1` or `creative-series-adaptation-v1`.
   */
  projectLookRollout?: ProjectLookRolloutPlanV1;
  /** Bounded inert canonical evidence; re-parsed lazily and needs a live local grant. */
  creativeSeries?: Readonly<{ intentJson: string; manifestJson: string; acceptanceJson: string; manifestDigest: string }>;
  /** Present and fixed only for non-runnable interactive recovery records. */
  executionAuthority?: 'none';
  /** Interactive recovery can only be entered from a foreground user action. */
  resumePolicy?: 'explicit-user-action';
}

export const INTERACTIVE_AGENT_RUN_JOB_KIND = 'interactive-agent-run-v1' as const;
export const INTERACTIVE_AGENT_RUN_JOB_RECIPE_ID = 'interactive-agent-run-recovery' as const;

/**
 * Builds the identity-free display descriptor used by an interactive Job row.
 * It is deliberately inert and must never be submitted through `submit()`.
 */
export function createInteractiveAgentRunJobPlan(): AutomationJobPlan {
  return {
    schemaVersion: 1,
    kind: INTERACTIVE_AGENT_RUN_JOB_KIND,
    recipeId: INTERACTIVE_AGENT_RUN_JOB_RECIPE_ID,
    recipeVersion: '1',
    recipeSnapshot: {
      id: INTERACTIVE_AGENT_RUN_JOB_RECIPE_ID,
      name: 'Interactive Agent Run',
      description: 'Local recovery checkpoint for an interactive Agent Run.',
      loop: 'proofing-handoff',
      tags: ['interactive-agent-run', 'recovery-only'],
      steps: [{ type: 'operator-note', note: 'Resume only from the interactive Agent Run workspace.' }],
    },
    target: { kind: 'attachments' },
    parameters: {},
    attachments: [],
    steps: [{ id: 'resume-interactively', label: 'Resume Interactively', sideEffect: 'none' }],
    executionAuthority: 'none',
    resumePolicy: 'explicit-user-action',
  };
}

export type AutomationJobAttempt =
  | {
      status: 'running';
      number: number;
      ownerId: string;
      fencingEpoch: number;
      startedAt: number;
      endedAt: null;
      error: null;
    }
  | {
      status: 'succeeded' | 'failed' | 'cancelled' | 'interrupted';
      number: number;
      ownerId: string;
      fencingEpoch: number;
      startedAt: number;
      endedAt: number;
      error: string | null;
    };

export type AutomationJobStep =
  | { status: 'pending'; id: string; label: string; sideEffect: 'none' | 'external'; startedAt: null; endedAt: null; error: null }
  | { status: 'running'; id: string; label: string; sideEffect: 'none' | 'external'; startedAt: number; endedAt: null; error: null }
  | { status: 'uncertain'; id: string; label: string; sideEffect: 'none' | 'external'; startedAt: number; endedAt: number; error: string }
  | {
      status: 'succeeded' | 'failed' | 'skipped';
      id: string;
      label: string;
      sideEffect: 'none' | 'external';
      startedAt: number | null;
      endedAt: number;
      error: string | null;
    };

export type AutomationJobArtifact =
  | {
      kind: 'file-export';
      id: string;
      name: string;
      mimeType: string | null;
      byteLength: number | null;
      attachmentId: string | null;
      createdAt: number;
    }
  | {
      kind: 'report';
      id: string;
      name: string;
      summary: string;
      /** Bounded operational counts only; never source bytes, pixels, or provider data. */
      metrics?: { processed: number; skipped: number; exported: number; skippedReasons?: string[] };
      createdAt: number;
    };

export type AutomationJobControlRequest =
  | { kind: 'none' }
  | { kind: 'pause' | 'cancel'; requestedAt: number; requestedBy: string };

/** Durable, metadata-only per-target checkpoint for a project batch. */
export type AutomationJobItemStatus = 'pending' | 'running' | 'succeeded' | 'skipped' | 'uncertain';

export interface AutomationJobItem {
  jobId: string;
  ordinal: number;
  attachmentId: string;
  documentRefId: string;
  status: AutomationJobItemStatus;
  startedAt: number | null;
  endedAt: number | null;
  /** Browser download requests observed after this target's recipe completed. */
  exportCount: number;
  skipReason: string | null;
  /** A skipped recipe explicitly asked for a human check. */
  needsCheck?: true;
  methodResult?: ProjectMethodResultReceipt;
  methodFailureJson?: string;
  /** Photo head from which `methodFailureJson` was computed so stale failures are detected on read. */
  methodFailureSourceHead?: ProjectMethodSourceHead;
  methodKeep?: ProjectMethodKeepJournal;
  /** Immutable local measurement/decision receipt written before target execution. */
  resolvedDecision?: AutomationJobResolvedDecision;
  /** Fenced after-state receipt written after the local mutation and before export. */
  adaptiveVerification?: AutomationJobAdaptiveVerificationReceipt;
  /**
   * CR8 — advisory local pixel-check evidence, attached atomically with the
   * running → succeeded settlement. It carries no authority and is never a
   * settlement prerequisite; see {@link AutomationJobCriticReceipt}.
   */
  criticReceipt?: AutomationJobCriticReceipt;
  /** CR9 — this target's Library version facts. Evidence, never authority. */
  libraryVersion?: AutomationJobLibraryVersionReceiptV1;
  /** A recipe's local saved head, committed with target settlement. Older export-only jobs omit it. */
  projectResult?: AutomationProjectResultReceipt;
  /** CR9 — the human verdict recorded in Morning Review. */
  reviewDecision?: AutomationJobReviewDecisionV1;
  /** Crash journal for a user-requested cross-store version restore. */
  libraryReviewJournal?: AutomationJobLibraryReviewJournalV1;
}

/**
 * The closed critic vocabulary, duplicated in the Jobs wire layer on purpose.
 *
 * A durable decoder may not depend on a lazily-loaded evaluator, and the
 * evaluator may not be pulled into the Jobs graph as a runtime value (it is
 * pinned to `agent-learn-lazy`). The two lists are held identical by a
 * test-only parity assertion in `types.test.ts`, never by a production import.
 */
export const AUTOMATION_JOB_CRITIC_IDS = Object.freeze([
  'highlight-clipping-introduced',
  'shadow-clipping-introduced',
  'white-balance-drifted',
  'perceptual-change-negligible',
  'perceptual-change-large',
  'zone-contrast-collapsed',
  'chroma-gamut-clipped',
  'tone-banding-suspected',
] as const);

export type AutomationJobCriticId = typeof AUTOMATION_JOB_CRITIC_IDS[number];

/** The largest magnitude any shipped critic can report, in basis points. */
export const AUTOMATION_JOB_CRITIC_MAX_DELTA_BP = 20_000;

export interface AutomationJobCriticDelta {
  readonly criticId: AutomationJobCriticId;
  readonly deltaBp: number;
}

/**
 * Bounded local evidence with a literal `executionAuthority: 'none'` (ADR 0074).
 *
 * A critic id absent from both arrays was measured and reported nothing. The
 * receipt cannot cause or prevent execution, settlement, retry, export, Keep,
 * Undo, repair, trust graduation, ledger reordering, or Put Back, and it holds
 * no prose, persona, severity, provider data, path, object id, pixel,
 * thumbnail, inspection, diff, grant, or digest.
 */
export interface AutomationJobCriticReceipt {
  readonly kind: 'automation-job-critic-v1';
  readonly executionAuthority: 'none';
  readonly deltas: readonly AutomationJobCriticDelta[];
  readonly notMeasured: readonly AutomationJobCriticId[];
}

/*
 * ─────────────────────────────────────────────────────────────────────────────
 * CR9 — the project-look rollout wire layer.
 *
 * Everything here is EVIDENCE. A rollout job carries the ids, digests and
 * timestamps needed to reconcile three stores that cannot commit together (the
 * Jobs database, the Library metadata database, and the tile store), and it
 * carries nothing that could be mistaken for permission: the plan says
 * `executionAuthority: 'none'` literally, and the only thing that lets a target
 * run is a live in-memory grant the coordinator is handed separately and that
 * no reload can reproduce.
 * ─────────────────────────────────────────────────────────────────────────────
 */

export const CREATIVE_SERIES_JOB_KIND = 'creative-series-adaptation-v1' as const;
export const PROJECT_LOOK_ROLLOUT_JOB_KIND = 'project-look-rollout-v1' as const;

/**
 * The cap: one canary plus at most 23 others, so the total reviewed scope is
 * ADR 0060's 24. The canary is counted because it is one of the photos the
 * person's decision covers, not a free extra.
 */
export const MAX_PROJECT_LOOK_ROLLOUT_TARGETS = 23;

/** What one target looked like when the person pressed the button. */
export interface ProjectLookTargetWitnessV1 {
  readonly documentRefId: string;
  /** Position in exact project order among the admitted targets. */
  readonly ordinal: number;
  readonly headTileDocumentId: string;
  readonly versionCount: number;
}

/** A target that will not run, and the sentence that says why. */
export interface ProjectLookSkipV1 {
  readonly documentRefId: string;
  readonly reason: string;
}

export interface ProjectLookRolloutPlanV1 {
  readonly kind: typeof PROJECT_LOOK_ROLLOUT_JOB_KIND;
  readonly executionAuthority: 'none';
  readonly assignmentId: string;
  readonly assignmentRecordDigest: string;
  readonly projectId: string;
  readonly projectUpdatedAt: number;
  readonly canaryDocumentRefId: string;
  /** Project order, at most {@link MAX_PROJECT_LOOK_ROLLOUT_TARGETS}. */
  readonly targetWitnesses: readonly ProjectLookTargetWitnessV1[];
  /** Identity of the executable recipe; the steps live in `recipeSnapshot`. */
  readonly recipeDigest: string;
  /** Rehearsal evidence only; never execution authority. */
  readonly rehearsalDigest?: string;
  readonly excluded: readonly ProjectLookSkipV1[];
}

/**
 * One target's Library facts, written at each of four moments.
 *
 * The states are not decoration. A crash can land between any two of the three
 * stores, and only the state plus the exact ids can tell the difference
 * between "the version exists and the head does not" (retryable) and "both
 * happened but the receipt did not" (reconcilable) and "we cannot tell"
 * (uncertain, and stopped). A receipt carries ids and times only — never a
 * tile, a thumbnail, a data URL, or a grant.
 */
export interface AutomationJobLibraryVersionReceiptV1 {
  readonly version: 1;
  readonly state: 'intent' | 'prepared' | 'committed' | 'put-back';
  /** The reserved pre-run version. It points at {@link priorTileId}. */
  readonly versionId: string;
  /** The head this target had before the rollout touched it. */
  readonly priorTileId: string;
  /** The installed head after a commit; `null` before one. */
  readonly currentTileId: string | null;
  /** Where the batch head went after a put-back; `null` before one. */
  readonly alternateVersionId: string | null;
  readonly projectUpdatedAt: number;
  readonly at: number;
}

/** Durable intent is reconciliation evidence, never permission to repeat a swap. */
export interface AutomationJobLibraryReviewJournalV1 {
  readonly version: 1;
  readonly operationId: string;
  readonly state: 'intent' | 'settled' | 'conflict' | 'uncertain';
  readonly expectedReceipt: AutomationJobLibraryVersionReceiptV1;
  readonly expectedProjectUpdatedAt: number;
  readonly expectedHeadRevisionAtAdd: number | null;
  readonly expectedVersionRevisionAtSave: number;
  readonly expectedVersionSavedAt: number;
  readonly savedAt: number;
}

/** A human verdict in Morning Review. Metadata only; it grants nothing. */
export type AutomationJobReviewDecisionV1 = 'kept' | 'put-back';

export interface AutomationJobResolvedDecision {
  kind: 'adaptive-resolved-decision-v1';
  digest: string;
  measurements: Readonly<Record<string, number>>;
  operations: ReadonlyArray<Readonly<{ operation: 'set-layer-opacity' | 'set-layer-visibility' | 'set-effect-enabled'; params: Readonly<Record<string, number>> }>>;
  postconditions: ReadonlyArray<Readonly<{ metric: string; passed: boolean; observed: number }>>;
}

export interface AutomationJobAdaptiveVerificationReceipt {
  kind: 'adaptive-verification-v1';
  digest: string;
  measurements: Readonly<Record<string, number>>;
  postconditions: ReadonlyArray<Readonly<{ metric: string; passed: boolean; observed: number }>>;
}

/** Optional so V1/V2 job records remain readable and conservatively non-resumable. */
export interface AutomationJobBatchSummary {
  total: number;
  completed: number;
  processed: number;
  skipped: number;
  /** Total staged candidate bytes, absent on jobs written before the counter. */
  candidateStorageBytes?: number;
  /** Subset of skipped targets; absent in older records. */
  needsCheck?: number;
  exported: number;
  nextOrdinal: number;
  activeOrdinal: number | null;
  activeTimeMs: number | null;
  resumeSafety: 'safe' | 'uncertain';
}

export interface AutomationJobLease {
  ownerId: string;
  fencingEpoch: number;
  expiresAt: number;
}

export type AutomationJobOutcome =
  | { kind: 'succeeded'; completedAt: number }
  | { kind: 'failed'; completedAt: number; error: string }
  | { kind: 'cancelled'; completedAt: number; reason: string | null };

interface AutomationJobBase {
  schemaVersion: 1;
  id: string;
  dedupeKey: string;
  createdAt: number;
  updatedAt: number;
  /** Operator acknowledgement of an attention condition; never a lifecycle state. */
  attentionReviewedAt?: number;
  /** Earliest wall-clock time this job may be claimed. A not-before, never an at (AX20). */
  notBeforeAt?: number;
  pinned: boolean;
  plan: AutomationJobPlan;
  attempts: AutomationJobAttempt[];
  steps: AutomationJobStep[];
  artifacts: AutomationJobArtifact[];
  control: AutomationJobControlRequest;
  nextEventSequence: number;
  fencingEpoch: number;
  batchSummary?: AutomationJobBatchSummary;
  /** Durable run-level mark-learning outcome for project-method jobs; written before photo 0. */
  methodMarkLearning?: ProjectMethodMarkLearningOutcome;
  /**
   * Why a Look run paused itself: prepared results had no room at this photo. Present only on a paused or
   * interrupted Look job; Resume and every other move out of those states drop it.
   */
  methodHold?: AutomationJobMethodHold;
}

/** The byte counts are null when the device itself refused the write and gave no figures. */
export interface AutomationJobMethodHold {
  kind: 'storage-full';
  ordinal: number;
  heldByOtherJobs: number | null;
  neededBytes: number | null;
  at: number;
}

export type AutomationJobRecord =
  | (AutomationJobBase & {
      status: 'queued' | 'paused' | 'interrupted';
      lease: null;
      outcome: null;
    })
  | (AutomationJobBase & {
      status: 'running';
      lease: AutomationJobLease;
      outcome: null;
    })
  | (AutomationJobBase & {
      status: 'succeeded' | 'failed' | 'cancelled';
      lease: null;
      outcome: AutomationJobOutcome;
    });

// ── 2. Submissions, events and policy ────────────────────────────────────────

export interface AutomationJobSubmission {
  id?: string;
  dedupeKey: string;
  plan: AutomationJobPlan;
  pinned?: boolean;
}

export interface AutomationJobFence {
  ownerId: string;
  fencingEpoch: number;
}

export type AutomationJobEventPayload =
  | { type: 'lifecycle'; from: AutomationJobStatus | null; to: AutomationJobStatus }
  | { type: 'progress'; stepId: string | null; completed: number; total: number; message: string }
  | { type: 'control'; request: 'pause' | 'cancel' | 'resume'; requestedBy: string }
  | { type: 'warning' | 'error' | 'info'; message: string };

export type AutomationJobWorkerEventPayload = Extract<AutomationJobEventPayload, { type: 'progress' | 'warning' | 'error' | 'info' }>;

export interface AutomationJobEventRecord {
  jobId: string;
  sequence: number;
  createdAt: number;
  payload: AutomationJobEventPayload;
}

export interface AutomationJobsPolicy {
  maxPlanBytes: number;
  maxEventBytes: number;
  maxEventsPerJob: number;
  maxUnpinnedTerminalJobs: number;
  terminalRetentionMs: number;
  maxAttemptsPerJob: number;
  maxArtifactsPerJob: number;
  /** Hard cap for non-runnable interactive recovery records. */
  maxInteractiveRunJobs: number;
}

export const DEFAULT_AUTOMATION_JOBS_POLICY: Readonly<AutomationJobsPolicy> = Object.freeze({
  maxPlanBytes: 256 * 1024,
  maxEventBytes: 16 * 1024,
  maxEventsPerJob: 1_000,
  maxUnpinnedTerminalJobs: 500,
  terminalRetentionMs: 90 * 24 * 60 * 60 * 1_000,
  maxAttemptsPerJob: 100,
  maxArtifactsPerJob: 1_000,
  maxInteractiveRunJobs: 100,
});

// ── 3. Metadata safety ────────────────────────────────────────

const STATUS_VALUES = new Set<AutomationJobStatus>([
  'queued', 'running', 'paused', 'interrupted', 'succeeded', 'failed', 'cancelled',
]);
const TERMINAL_VALUES = new Set<AutomationTerminalStatus>(['succeeded', 'failed', 'cancelled']);
const FORBIDDEN_KEY = /(?:api.?key|access.?token|refresh.?token|authorization|password|secret|cookie|raw.?response|response.?body|pixel|image|binary|thumbnail|base64)/i;
const OPAQUE_VALUE_NAMES = new Set(['ArrayBuffer', 'Blob', 'File', 'ImageBitmap', 'ImageData', 'Response']);
/** Durable ledgers never retain bearer-labeled values, even if they are too short for planning-goal heuristics. */
const DURABLE_BEARER_VALUE = /\bBearer[\t\n\r \u00A0\u2028\u2029]+\S+/i;

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return Number.isInteger(value) && (value as number) >= 0;
}

function isNonEmptyString(value: unknown, max = 1_024): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= max;
}

function isSafeDisplayText(value: unknown, max: number): value is string {
  return isNonEmptyString(value, max) && value === value.trim()
    && !/[\u0000-\u001f\u007f-\u009f\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(value);
}

function hasOnlyKeys(value: Record<string, unknown>, keys: readonly string[]): boolean {
  const allowed = new Set(keys);
  return Object.keys(value).every((key) => allowed.has(key));
}

// Sized above one full 600-photo plan (about six distinct strings per target). A smaller FIFO cycles with no hits while
// the plan is reread for every photo, so each settlement rescanned the whole plan.
const MAX_CACHED_METADATA_STRINGS = 16_384;
const MAX_CACHED_METADATA_CODE_UNITS = 2 * 1024 * 1024;
const MAX_CACHED_METADATA_STRING_LENGTH = 4_096;
const screenedMetadataStrings = new Set<string>();
let cachedMetadataCodeUnits = 0;

/** Rejects data-bearing/secret-like values before JSON size checks can hide them. */
export function assertAutomationMetadataSafe(value: unknown, path = 'value'): void {
  if (typeof value === 'string') {
    // Jobs reread the same frozen witnesses and receipts throughout a batch. Only an exact string that passed
    // the context-free portable policy is reusable; the durable ledger's additional bearer check still runs.
    if (screenedMetadataStrings.has(value)) return;
    if (!inspectPortableStringSafety(value).safe) {
      throw new Error(`${path} contains a forbidden opaque, image, or credential payload.`);
    }
    if (value.length <= MAX_CACHED_METADATA_STRING_LENGTH) {
      while (screenedMetadataStrings.size >= MAX_CACHED_METADATA_STRINGS
        || cachedMetadataCodeUnits + value.length > MAX_CACHED_METADATA_CODE_UNITS) {
        const oldest = screenedMetadataStrings.values().next().value!;
        screenedMetadataStrings.delete(oldest);
        cachedMetadataCodeUnits -= oldest.length;
      }
      screenedMetadataStrings.add(value);
      cachedMetadataCodeUnits += value.length;
    }
    return;
  }
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return;
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertAutomationMetadataSafe(entry, `${path}[${index}]`));
    return;
  }
  if (!isObject(value)) {
    throw new Error(`${path} contains a non-metadata value.`);
  }
  const constructorName = value.constructor?.name;
  if (constructorName && OPAQUE_VALUE_NAMES.has(constructorName)) {
    throw new Error(`${path} contains forbidden ${constructorName} content.`);
  }
  if (ArrayBuffer.isView(value)) {
    throw new Error(`${path} contains forbidden binary content.`);
  }
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) {
      throw new Error(`${path}.${key} is not permitted in the local job ledger.`);
    }
    assertAutomationMetadataSafe(entry, `${path}.${key}`);
  }
}

function bytesToLatin1(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i]!);
  }
  return out;
}

/**
 * Scans every parsed JSON string value with the credential and bearer rules so JSON escapes
 * (such as `\\t`, `\\n`, or `\\u0041`) cannot disguise forbidden tokens from raw-text checks.
 */
function assertParsedJsonStringValuesCredentialSafe(value: unknown, path: string): void {
  if (typeof value === 'string') {
    if (hasPortableCredentialOrToken(value)) {
      throw new Error(`${path} contains a forbidden credential or token value.`);
    }
    if (DURABLE_BEARER_VALUE.test(value)) {
      throw new Error(`${path} contains a forbidden bearer-labeled durable value.`);
    }
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((entry, index) => assertParsedJsonStringValuesCredentialSafe(entry, `${path}[${index}]`));
    return;
  }
  if (value !== null && typeof value === 'object') {
    for (const [key, entry] of Object.entries(value)) {
      assertParsedJsonStringValuesCredentialSafe(entry, `${path}.${key}`);
    }
  }
}

const MAX_APPROVED_MARGIN_MARKS = 24;
const MAX_APPROVED_MARGIN_MARK_TOTAL_BYTES = 98_304;

function stripVerifiedPlainPngBase64(
  entry: unknown,
  maxBytes: number,
): { bytes: number; rest: Record<string, unknown> } | null {
  if (!isObject(entry) || !Object.prototype.hasOwnProperty.call(entry, 'pngBase64') || typeof entry.pngBase64 !== 'string') {
    return null;
  }
  const plainPng = inspectPlainPngBase64(entry.pngBase64, {
    maxBytes,
    maxDimension: PLAIN_PNG_DEFAULT_MAX_DIMENSION,
  });
  if (!plainPng) return null;
  if (entry.width !== plainPng.width || entry.height !== plainPng.height) return null;
  // The exemption excuses only the opaque/long-payload rule; every credential rule still runs on the base64 text
  // and on its decoded bytes read as Latin-1.
  const latin1 = bytesToLatin1(plainPng.bytes);
  if (hasPortableCredentialOrToken(entry.pngBase64)
    || DURABLE_BEARER_VALUE.test(entry.pngBase64)
    || hasPortableCredentialOrToken(latin1)
    || DURABLE_BEARER_VALUE.test(latin1)) {
    return null;
  }
  const { pngBase64: _boundedPng, ...rest } = entry;
  return { bytes: plainPng.bytes.byteLength, rest };
}

/**
 * Exempts ONLY the generic opaque/long-payload rule for structurally plain, bounded PNG `pngBase64`
 * templates inside a canonical `project-method-v1` look's `replace` mark and approved `marginText` marks.
 * Every credential-pattern rule still runs on every parsed string value of `versionJson` (and `proofJson`),
 * on the base64 text, and on its decoded bytes read as Latin-1; non-canonical `versionJson` (duplicate keys,
 * odd whitespace, or anything whose re-serialization differs from the stored bytes) fails closed.
 */
function projectMethodMetadataForSafetyCheck(plan: AutomationJobPlan): unknown {
  if (plan.kind !== PROJECT_METHOD_JOB_KIND || !plan.projectMethod) return plan;
  const raw = plan.projectMethod.versionJson;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return plan;
  }
  // Scan every parsed string value before any early return so JSON-escaped whitespace or characters are caught on all looks.
  assertParsedJsonStringValuesCredentialSafe(parsed, 'plan.projectMethod.versionJson');
  try {
    const parsedProof: unknown = JSON.parse(plan.projectMethod.proofJson);
    assertParsedJsonStringValuesCredentialSafe(parsedProof, 'plan.projectMethod.proofJson');
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }
  if (!isObject(parsed) || JSON.stringify(parsed) !== raw) return plan;
  if (!Object.prototype.hasOwnProperty.call(parsed, 'definition')) return plan;
  const def = parsed.definition;
  if (!isObject(def) || def.schema !== 'general-image-method-v6' || !Object.prototype.hasOwnProperty.call(def, 'artifact')) return plan;
  const artifact = def.artifact;
  if (!isObject(artifact)) return plan;

  let nextArtifact: Record<string, unknown> = artifact;
  let strippedAny = false;

  if (Object.prototype.hasOwnProperty.call(artifact, 'logos')) {
    const logos = artifact.logos;
    if (isObject(logos) && logos.policy === 'replace' && Object.prototype.hasOwnProperty.call(logos, 'mark')) {
      const strippedLogo = stripVerifiedPlainPngBase64(logos.mark, PLAIN_PNG_DEFAULT_MAX_BYTES);
      if (!strippedLogo) return plan;
      nextArtifact = { ...nextArtifact, logos: { ...logos, mark: strippedLogo.rest } };
      strippedAny = true;
    }
  }

  if (Object.prototype.hasOwnProperty.call(artifact, 'marginText')) {
    const marginText = artifact.marginText;
    if (isObject(marginText) && Object.prototype.hasOwnProperty.call(marginText, 'marks')) {
      if (!Array.isArray(marginText.marks)
        || marginText.marks.length < 1
        || marginText.marks.length > MAX_APPROVED_MARGIN_MARKS) {
        return plan;
      }
      let totalBytes = 0;
      const strippedMarks: Record<string, unknown>[] = [];
      for (const entry of marginText.marks) {
        const stripped = stripVerifiedPlainPngBase64(entry, PLAIN_PNG_DEFAULT_MAX_BYTES);
        if (!stripped) return plan;
        totalBytes += stripped.bytes;
        if (totalBytes > MAX_APPROVED_MARGIN_MARK_TOTAL_BYTES) return plan;
        strippedMarks.push(stripped.rest);
      }
      nextArtifact = { ...nextArtifact, marginText: { ...marginText, marks: strippedMarks } };
      strippedAny = true;
    }
  }

  if (!strippedAny) return plan;
  return {
    ...plan,
    projectMethod: {
      ...plan.projectMethod,
      versionJson: JSON.stringify({
        ...parsed,
        definition: {
          ...def,
          artifact: nextArtifact,
        },
      }),
    },
  };
}

/** Durable Jobs ledgers are stricter than portable planning metadata: any Bearer-labelled value is excluded. */
export function assertDurableAutomationMetadataSafe(value: unknown, path = 'value'): void {
  assertAutomationMetadataSafe(value, path);
  const visit = (entry: unknown, entryPath: string): void => {
    if (typeof entry === 'string') {
      if (DURABLE_BEARER_VALUE.test(entry)) throw new Error(`${entryPath} contains a forbidden bearer-labeled durable value.`);
      return;
    }
    if (Array.isArray(entry)) { entry.forEach((child, index) => visit(child, `${entryPath}[${index}]`)); return; }
    if (entry !== null && typeof entry === 'object') Object.entries(entry).forEach(([key, child]) => visit(child, `${entryPath}.${key}`));
  };
  visit(value, path);
}

export function utf8AutomationBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).byteLength;
}

// ── 4. Decoders ────────────────────────────────────────

export function decodeAutomationJobAttachment(value: unknown): AutomationJobAttachmentMeta | null {
  if (!isObject(value) || !isNonEmptyString(value.kind, 40)) return null;
  if (value.kind === 'file-handle') {
    if (!hasOnlyKeys(value, ['kind', 'id', 'name', 'mimeType', 'byteLength', 'lastModified', 'relativePath'])) return null;
    if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name)) return null;
    if (!(value.mimeType === null || (typeof value.mimeType === 'string' && value.mimeType.length <= 255))) return null;
    if (!(value.byteLength === null || isNonNegativeInteger(value.byteLength))) return null;
    if (!(value.lastModified === null || isNonNegativeInteger(value.lastModified))) return null;
    if (!(value.relativePath === null || (typeof value.relativePath === 'string' && value.relativePath.length <= 4_096))) return null;
    return value as unknown as AutomationFileHandleAttachmentMeta;
  }
  if (value.kind === 'project-document') {
    if (!hasOnlyKeys(value, ['kind', 'id', 'projectId', 'documentRefId', 'name', 'sourceWitness', 'approvedCanary'])) return null;
    if (![value.id, value.projectId, value.documentRefId, value.name].every((entry) => isNonEmptyString(entry))) return null;
    if (value.sourceWitness !== undefined && !isSourceFileWitness(value.sourceWitness)) return null;
    if (value.approvedCanary !== undefined && value.approvedCanary !== true) return null;
    return value as unknown as AutomationProjectDocumentAttachmentMeta;
  }
  return null;
}

function decodeScalarParameters(value: unknown): AutomationJobPlan['parameters'] | null {
  if (!isObject(value) || Object.getPrototypeOf(value) !== Object.prototype) return null;
  const decoded: AutomationJobPlan['parameters'] = {};
  for (const [key, entry] of Object.entries(value)) {
    if (FORBIDDEN_KEY.test(key)) return null;
    if (!(entry === null || typeof entry === 'string' || typeof entry === 'boolean' || isFiniteNumber(entry))) return null;
    decoded[key] = entry;
  }
  return decoded;
}

function decodePlanningActivitySummary(value: unknown): AutomationJobPlanningActivitySummary | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'maxRounds', 'maxOutputTokens', 'observedRound', 'finalStage', 'thinkingLevel'])) return null;
  if (value.kind !== 'planning-activity-v1'
    || !isNonNegativeInteger(value.maxRounds) || value.maxRounds < 1 || value.maxRounds > 6
    || !isNonNegativeInteger(value.maxOutputTokens) || value.maxOutputTokens < 1 || value.maxOutputTokens > 8_192
    || !isNonNegativeInteger(value.observedRound) || value.observedRound < 1 || value.observedRound > value.maxRounds
    || value.finalStage !== 'plan-validated'
    || !['minimal', 'low', 'medium'].includes(String(value.thinkingLevel))) return null;
  return {
    kind: 'planning-activity-v1',
    maxRounds: value.maxRounds,
    maxOutputTokens: value.maxOutputTokens,
    observedRound: value.observedRound,
    finalStage: 'plan-validated',
    thinkingLevel: value.thinkingLevel as AutomationJobPlanningActivitySummary['thinkingLevel'],
  };
}

function decodePlannerProvenance(value: unknown): AutomationJobPlannerProvenance | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'providerLabel', 'modelLabel', 'planFingerprint', 'plannedAt', 'planSource', 'intentMode', 'plannerRole', 'planningActivity'])) return null;
  if (value.kind !== 'ai-treatment-plan-v1'
    || !isSafeDisplayText(value.providerLabel, 256)
    || !isSafeDisplayText(value.modelLabel, 256)
    || typeof value.planFingerprint !== 'string' || !/^fnv1a64:[0-9a-f]{16}$/.test(value.planFingerprint)
    || !isNonEmptyString(value.plannedAt, 64) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value.plannedAt) || Number.isNaN(Date.parse(value.plannedAt)) || new Date(value.plannedAt).toISOString() !== value.plannedAt
    || !['local-companion', 'imported-plan'].includes(String(value.planSource))
    || !['teach-by-example', 'describe-goal', 'unknown'].includes(String(value.intentMode))
    || !['fast', 'reasoning', 'unknown'].includes(String(value.plannerRole))) return null;
  const planningActivity = value.planningActivity === undefined ? undefined : decodePlanningActivitySummary(value.planningActivity);
  if (value.planningActivity !== undefined && !planningActivity) return null;
  // Imported artifacts have no trustworthy runtime receipt. Do not allow one
  // to be invented during deserialization.
  if (value.planSource !== 'local-companion' && planningActivity !== undefined) return null;
  return {
    kind: 'ai-treatment-plan-v1',
    providerLabel: value.providerLabel,
    modelLabel: value.modelLabel,
    planFingerprint: value.planFingerprint,
    plannedAt: value.plannedAt,
    planSource: value.planSource as AutomationJobPlannerProvenance['planSource'],
    intentMode: value.intentMode as AutomationJobPlannerProvenance['intentMode'],
    plannerRole: value.plannerRole as AutomationJobPlannerProvenance['plannerRole'],
    ...(planningActivity ? { planningActivity } : {}),
  };
}

function sanitizeRecipeStep(step: AutomationRecipeStep): AutomationRecipeStep {
  switch (step.type) {
    case 'apply-photo-action': return { type: step.type, action: step.action };
    case 'apply-look-preset':
    case 'apply-layer-style-preset':
    case 'apply-text-style-preset': return { type: step.type, presetId: step.presetId };
    case 'set-foreground-color':
    case 'set-background-color': return { type: step.type, color: step.color };
    case 'resize-canvas': return step.anchor === undefined
      ? { type: step.type, width: step.width, height: step.height }
      : { type: step.type, width: step.width, height: step.height, anchor: step.anchor };
    case 'isolate-subject': return { type: step.type };
    case 'fit-to-window': return { type: step.type };
    case 'operator-note': return { type: step.type, note: step.note };
    case 'export': {
      const exported = step.export;
      return {
        type: step.type,
        export: {
          fileSuffix: exported.fileSuffix,
          format: exported.format,
          ...(exported.resize === undefined ? {} : {
            resize: exported.resize.mode === 'pixels'
              ? { mode: exported.resize.mode, width: exported.resize.width, height: exported.resize.height }
              : { mode: exported.resize.mode, value: exported.resize.value },
          }),
          ...(exported.preset === undefined ? {} : { preset: exported.preset }),
          ...(exported.metadataPolicy === undefined ? {} : { metadataPolicy: exported.metadataPolicy }),
          ...(exported.background === undefined ? {} : { background: exported.background }),
          ...(exported.quality === undefined ? {} : { quality: exported.quality }),
          ...(exported.scale === undefined ? {} : { scale: exported.scale }),
        },
      };
    }
    case 'add-text-layer': {
      const text = step.text;
      return {
        type: step.type,
        text: {
          content: text.content,
          ...(text.align === undefined ? {} : { align: text.align }),
          ...(text.bold === undefined ? {} : { bold: text.bold }),
          ...(text.color === undefined ? {} : { color: text.color }),
          ...(text.fontSize === undefined ? {} : { fontSize: text.fontSize }),
          ...(text.italic === undefined ? {} : { italic: text.italic }),
          ...(text.name === undefined ? {} : { name: text.name }),
          ...(text.position === undefined ? {} : { position: { x: text.position.x, y: text.position.y } }),
        },
      };
    }
    // ADR 0030: minted mint-only steps survive the durable snapshot exactly
    // — their params are frozen reviewed values, deep-copied as plain JSON.
    case 'minted-effect-add':
    case 'minted-adjustment-add': {
      return {
        type: step.type,
        op: step.op,
        scope: step.scope,
        ...(step.params === undefined ? {} : { params: JSON.parse(JSON.stringify(step.params)) as typeof step.params }),
        ...(step.opacityBps === undefined ? {} : { opacityBps: step.opacityBps }),
      };
    }
    case 'minted-layer-property': {
      return {
        type: step.type,
        ...(step.visible === undefined ? {} : { visible: step.visible }),
        ...(step.opacityBps === undefined ? {} : { opacityBps: step.opacityBps }),
        ...(step.blendMode === undefined ? {} : { blendMode: step.blendMode }),
      };
    }
  }
}

function canonicalMetadataJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonicalMetadataJson).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.entries(value as Record<string, unknown>)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([key, entry]) => `${JSON.stringify(key)}:${canonicalMetadataJson(entry)}`)
      .join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

function decodeRecipeSnapshot(value: unknown): AutomationRecipe | null {
  let json: string;
  try { json = JSON.stringify(value); } catch { return null; }
  // Durable Jobs snapshots are a trusted device-local store (ADR 0030): a
  // genuinely minted recipe queued from the library must decode back, so this
  // uses the stored-recipe parse. Provider plans and imports never reach this
  // decoder without first passing an ingestion path that refuses minted steps.
  const parsed = parseStoredAutomationRecipeJson(json);
  if (!parsed.recipe) return null;
  const recipe = parsed.recipe;
  const sanitized: AutomationRecipe = {
    id: recipe.id,
    name: recipe.name,
    description: recipe.description,
    loop: recipe.loop,
    tags: [...recipe.tags],
    steps: recipe.steps.map(sanitizeRecipeStep),
    ...(recipe.parameters === undefined ? {} : {
      parameters: recipe.parameters.map((parameter) => ({
        id: parameter.id,
        label: parameter.label,
        ...(parameter.defaultValue === undefined ? {} : { defaultValue: parameter.defaultValue }),
        ...(parameter.description === undefined ? {} : { description: parameter.description }),
        ...(parameter.required === undefined ? {} : { required: parameter.required }),
      })),
    }),
  };
  return canonicalMetadataJson(parsed.recipe) === canonicalMetadataJson(sanitized) ? sanitized : null;
}

function decodeAdaptiveEnvelopeProvenance(value: unknown): AutomationJobPlan['envelopeProvenance'] | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'reviewedAt', 'approvedCanaryDocumentRefId'])
    || value.kind !== 'reviewed-adaptive-envelope-v1' || !isFiniteNumber(value.reviewedAt)
    || !isNonEmptyString(value.approvedCanaryDocumentRefId)) return null;
  return { kind: 'reviewed-adaptive-envelope-v1', reviewedAt: value.reviewedAt, approvedCanaryDocumentRefId: value.approvedCanaryDocumentRefId };
}

function decodeResolvedDecision(value: unknown): AutomationJobResolvedDecision | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'digest', 'measurements', 'operations', 'postconditions'])
    || value.kind !== 'adaptive-resolved-decision-v1' || typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest)
    || !isObject(value.measurements) || !Array.isArray(value.operations) || !Array.isArray(value.postconditions)
    || value.operations.length < 1 || value.operations.length > 3 || value.postconditions.length < 1 || value.postconditions.length > 7) return null;
  const measurements: Record<string, number> = {};
  if (Object.keys(value.measurements).length !== 1 || !Object.prototype.hasOwnProperty.call(value.measurements, 'opacity-basis-points')) return null;
  for (const [key, measurement] of Object.entries(value.measurements)) {
    if (!isNonEmptyString(key, 64) || !isFiniteNumber(measurement) || Math.abs(measurement) > 1_000_000) return null;
    measurements[key] = measurement;
  }
  const operations: Array<{ operation: 'set-layer-opacity' | 'set-layer-visibility' | 'set-effect-enabled'; params: Record<string, number> }> = [];
  for (const candidate of value.operations) {
    if (!isObject(candidate) || !hasOnlyKeys(candidate, ['operation', 'params'])
      || candidate.operation !== 'set-layer-opacity' || !isObject(candidate.params)) return null;
    const params: Record<string, number> = {};
    for (const [key, param] of Object.entries(candidate.params)) {
      if (!isNonEmptyString(key, 32) || !isFiniteNumber(param) || Math.abs(param) > 1_000_000) return null;
      params[key] = param;
    }
    if (Object.keys(params).length !== 1 || !Number.isInteger(params.opacityBps) || params.opacityBps < 1 || params.opacityBps > 9_999) return null;
    operations.push({ operation: candidate.operation as AutomationJobResolvedDecision['operations'][number]['operation'], params });
  }
  const postconditions: Array<{ metric: string; passed: boolean; observed: number }> = [];
  for (const candidate of value.postconditions) {
    if (!isObject(candidate) || !hasOnlyKeys(candidate, ['metric', 'passed', 'observed']) || candidate.metric !== 'opacity-basis-points' || typeof candidate.passed !== 'boolean' || !isFiniteNumber(candidate.observed)) return null;
    postconditions.push({ metric: candidate.metric, passed: candidate.passed, observed: candidate.observed });
  }
  return { kind: 'adaptive-resolved-decision-v1', digest: value.digest, measurements, operations, postconditions };
}

function decodeAdaptiveVerification(value: unknown): AutomationJobAdaptiveVerificationReceipt | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'digest', 'measurements', 'postconditions'])
    || value.kind !== 'adaptive-verification-v1' || typeof value.digest !== 'string' || !/^[a-f0-9]{64}$/.test(value.digest)
    || !isObject(value.measurements) || !Array.isArray(value.postconditions) || value.postconditions.length < 1 || value.postconditions.length > 7) return null;
  const measurements: Record<string, number> = {};
  if (Object.keys(value.measurements).length !== 1 || !Object.prototype.hasOwnProperty.call(value.measurements, 'opacity-basis-points')) return null;
  for (const [key, measurement] of Object.entries(value.measurements)) {
    if (!isNonEmptyString(key, 64) || !isFiniteNumber(measurement) || Math.abs(measurement) > 1_000_000) return null;
    measurements[key] = measurement;
  }
  const postconditions: Array<{ metric: string; passed: boolean; observed: number }> = [];
  for (const candidate of value.postconditions) {
    if (!isObject(candidate) || !hasOnlyKeys(candidate, ['metric', 'passed', 'observed']) || candidate.metric !== 'opacity-basis-points' || typeof candidate.passed !== 'boolean' || !isFiniteNumber(candidate.observed)) return null;
    postconditions.push({ metric: candidate.metric, passed: candidate.passed, observed: candidate.observed });
  }
  return { kind: 'adaptive-verification-v1', digest: value.digest, measurements, postconditions };
}

const CRITIC_ID_ORDINALS: ReadonlyMap<string, number> = new Map(
  AUTOMATION_JOB_CRITIC_IDS.map((id, index) => [id, index] as const),
);

/**
 * CR8 — the exact critic-receipt decoder.
 *
 * Every rule is a rejection, never a repair: an unknown key, an unknown id, a
 * duplicate or out-of-order id, an id claimed by both arrays, more than the
 * eight shipped critics between them, a non-integer or out-of-range delta, or
 * any authority other than the literal `'none'` yields `null`, and the whole
 * item is then rejected by {@link decodeAutomationJobItem}. Canonical
 * source-code order is required rather than sorted for the reader, so a record
 * whose order was rewritten elsewhere is visibly corrupt instead of silently
 * normalised.
 */
function decodeAutomationJobCriticReceipt(value: unknown): AutomationJobCriticReceipt | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'executionAuthority', 'deltas', 'notMeasured'])
    || value.kind !== 'automation-job-critic-v1' || value.executionAuthority !== 'none'
    || !Array.isArray(value.deltas) || !Array.isArray(value.notMeasured)
    || value.deltas.length > AUTOMATION_JOB_CRITIC_IDS.length
    || value.notMeasured.length > AUTOMATION_JOB_CRITIC_IDS.length
    || value.deltas.length + value.notMeasured.length > AUTOMATION_JOB_CRITIC_IDS.length) return null;
  const seen = new Set<string>();
  const deltas: AutomationJobCriticDelta[] = [];
  let previousDeltaOrdinal = -1;
  for (const candidate of value.deltas) {
    if (!isObject(candidate) || !hasOnlyKeys(candidate, ['criticId', 'deltaBp'])) return null;
    const ordinal = typeof candidate.criticId === 'string' ? CRITIC_ID_ORDINALS.get(candidate.criticId) : undefined;
    if (ordinal === undefined || ordinal <= previousDeltaOrdinal || seen.has(candidate.criticId as string)) return null;
    if (!Number.isSafeInteger(candidate.deltaBp) || (candidate.deltaBp as number) < 0
      || (candidate.deltaBp as number) > AUTOMATION_JOB_CRITIC_MAX_DELTA_BP) return null;
    previousDeltaOrdinal = ordinal;
    seen.add(candidate.criticId as string);
    deltas.push({ criticId: candidate.criticId as AutomationJobCriticId, deltaBp: candidate.deltaBp as number });
  }
  const notMeasured: AutomationJobCriticId[] = [];
  let previousNotMeasuredOrdinal = -1;
  for (const candidate of value.notMeasured) {
    const ordinal = typeof candidate === 'string' ? CRITIC_ID_ORDINALS.get(candidate) : undefined;
    if (ordinal === undefined || ordinal <= previousNotMeasuredOrdinal || seen.has(candidate as string)) return null;
    previousNotMeasuredOrdinal = ordinal;
    seen.add(candidate as string);
    notMeasured.push(candidate as AutomationJobCriticId);
  }
  return { kind: 'automation-job-critic-v1', executionAuthority: 'none', deltas, notMeasured };
}

/**
 * CR9 — the exact rollout-plan decoder. Every rule is a rejection.
 *
 * The cap, the ordering, the literal authority and the two-list disjointness
 * are all checked here rather than trusted from the writer, because this is
 * the boundary a record crosses after a reload — the one moment when the code
 * that wrote it is no longer in memory to be believed.
 */
function decodeProjectLookRolloutPlanV1(value: unknown): ProjectLookRolloutPlanV1 | null {
  if (!isObject(value) || !hasOnlyKeys(value, [
    'kind', 'executionAuthority', 'assignmentId', 'assignmentRecordDigest', 'projectId',
    'projectUpdatedAt', 'canaryDocumentRefId', 'targetWitnesses', 'recipeDigest', 'rehearsalDigest', 'excluded',
  ])) return null;
  if (value.kind !== PROJECT_LOOK_ROLLOUT_JOB_KIND || value.executionAuthority !== 'none') return null;
  if (!isNonEmptyString(value.assignmentId, 256) || !isNonEmptyString(value.assignmentRecordDigest, 256)
    || !isNonEmptyString(value.projectId, 256) || !isNonEmptyString(value.canaryDocumentRefId, 256)
    || !isNonEmptyString(value.recipeDigest, 256) || !isFiniteNumber(value.projectUpdatedAt)) return null;
  if (value.rehearsalDigest !== undefined && (typeof value.rehearsalDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.rehearsalDigest))) return null;
  if (!Array.isArray(value.targetWitnesses) || !Array.isArray(value.excluded)) return null;
  if (value.targetWitnesses.length === 0 || value.targetWitnesses.length > MAX_PROJECT_LOOK_ROLLOUT_TARGETS) return null;
  if (value.excluded.length > MAX_PROJECT_LOOK_ROLLOUT_TARGETS + 1) return null;

  const seen = new Set<string>([value.canaryDocumentRefId]);
  const targetWitnesses: ProjectLookTargetWitnessV1[] = [];
  for (const [index, candidate] of value.targetWitnesses.entries()) {
    if (!isObject(candidate) || !hasOnlyKeys(candidate, ['documentRefId', 'ordinal', 'headTileDocumentId', 'versionCount'])) return null;
    if (!isNonEmptyString(candidate.documentRefId, 256) || !isNonEmptyString(candidate.headTileDocumentId, 512)) return null;
    // Exact project order, densely numbered: a gap or a repeat would make the
    // "photo 3 of 7" a person reads unattributable to a row.
    if (candidate.ordinal !== index) return null;
    if (!isNonNegativeInteger(candidate.versionCount) || candidate.versionCount > 5) return null;
    // The canary is already done. A plan that also lists it as a target would
    // run the look twice on one photo and spend two version slots.
    if (seen.has(candidate.documentRefId)) return null;
    seen.add(candidate.documentRefId);
    targetWitnesses.push(candidate as unknown as ProjectLookTargetWitnessV1);
  }

  const excluded: ProjectLookSkipV1[] = [];
  const excludedIds = new Set<string>();
  for (const candidate of value.excluded) {
    if (!isObject(candidate) || !hasOnlyKeys(candidate, ['documentRefId', 'reason'])) return null;
    if (!isNonEmptyString(candidate.documentRefId, 256) || !isSafeDisplayText(candidate.reason, 320)) return null;
    // A ref cannot be both a target and a skip, and cannot be skipped twice.
    if (seen.has(candidate.documentRefId) || excludedIds.has(candidate.documentRefId)) return null;
    excludedIds.add(candidate.documentRefId);
    excluded.push(candidate as unknown as ProjectLookSkipV1);
  }

  try { assertDurableAutomationMetadataSafe(value); } catch { return null; }
  return {
    kind: PROJECT_LOOK_ROLLOUT_JOB_KIND,
    executionAuthority: 'none',
    assignmentId: value.assignmentId,
    assignmentRecordDigest: value.assignmentRecordDigest,
    projectId: value.projectId,
    projectUpdatedAt: value.projectUpdatedAt,
    canaryDocumentRefId: value.canaryDocumentRefId,
    targetWitnesses,
    recipeDigest: value.recipeDigest,
    ...(value.rehearsalDigest !== undefined ? { rehearsalDigest: value.rehearsalDigest as string } : {}),
    excluded,
  };
}

/** CR9 — the receipt decoder. State and pointers must agree exactly. */
function decodeAutomationJobLibraryVersionReceipt(
  value: unknown,
): AutomationJobLibraryVersionReceiptV1 | null {
  if (!isObject(value) || !hasOnlyKeys(value, [
    'version', 'state', 'versionId', 'priorTileId', 'currentTileId', 'alternateVersionId', 'projectUpdatedAt', 'at',
  ])) return null;
  if (value.version !== 1 || !['intent', 'prepared', 'committed', 'put-back'].includes(String(value.state))) return null;
  if (!isNonEmptyString(value.versionId, 256) || !isNonEmptyString(value.priorTileId, 512)) return null;
  if (!(value.currentTileId === null || isNonEmptyString(value.currentTileId, 512))) return null;
  if (!(value.alternateVersionId === null || isNonEmptyString(value.alternateVersionId, 256))) return null;
  if (!isFiniteNumber(value.projectUpdatedAt) || !isFiniteNumber(value.at)) return null;
  const state = value.state as AutomationJobLibraryVersionReceiptV1['state'];
  // Before a commit there is no new head; after one there is. A record that
  // says otherwise cannot be reconciled and must not be repaired into one.
  if ((state === 'intent' || state === 'prepared') && value.currentTileId !== null) return null;
  if ((state === 'committed' || state === 'put-back') && value.currentTileId === null) return null;
  // The alternate pointer exists only once a put-back moved the batch head.
  if (state !== 'put-back' && value.alternateVersionId !== null) return null;
  if (state === 'put-back' && value.alternateVersionId === null) return null;
  // A put-back restored the pre-run version, so the head IS the prior tile.
  if (state === 'put-back' && value.currentTileId !== value.priorTileId) return null;
  return value as unknown as AutomationJobLibraryVersionReceiptV1;
}

// A Saved-Look plan carries one source witness per photo, and every per-photo settlement rereads the job record from
// IndexedDB and validates the record it writes back. Decoding the plan each time made one photo cost O(photos) and a run
// O(photos²) (1,200 photos: about 100 ms per decode, two decodes per photo). A plan that already decoded is reused only
// for a byte-identical, strictly plain JSON input; any other input, including one JSON would rewrite (undefined, NaN,
// Date, Map, holes), takes the full decoder. Hits return a private clone so no caller can change a cached plan.
const MIN_MEMO_PLAN_CODE_UNITS = 16 * 1024;
const MAX_MEMO_PLANS = 4;
const MAX_MEMO_PLAN_CODE_UNITS = 16 * 1024 * 1024;
const decodedPlanMemo = new Map<string, AutomationJobPlan>();
let memoPlanCodeUnits = 0;

function strictJsonReplacer(this: unknown, key: string, value: unknown): unknown {
  const original = (this as Record<string, unknown>)[key];
  // A toJSON method would make the text describe a different value from the one the decoder reads.
  if (value !== original) throw new TypeError('not plain JSON');
  if (typeof original === 'number' ? !Number.isFinite(original)
    : original === undefined || typeof original === 'function' || typeof original === 'symbol' || typeof original === 'bigint') {
    throw new TypeError('not plain JSON');
  }
  if (typeof original === 'object' && original !== null) {
    const isArray = Array.isArray(original);
    const prototype = Object.getPrototypeOf(original) as unknown;
    if (isArray ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null) {
      throw new TypeError('not plain JSON');
    }
    // JSON sees only enumerable string keys and reads each property once; the decoder sees every own key and may
    // read a property again. Symbol keys, non-enumerable keys and accessors therefore take the full decoder.
    // This runs on the parent before JSON reads any of its properties.
    const ownKeys = Reflect.ownKeys(original);
    if (ownKeys.length !== Object.keys(original).length + (isArray ? 1 : 0)) throw new TypeError('not plain JSON');
    for (const ownKey of ownKeys) {
      const descriptor = Object.getOwnPropertyDescriptor(original, ownKey)!;
      if (descriptor.get || descriptor.set) throw new TypeError('not plain JSON');
    }
  }
  return value;
}

/** The exact JSON text of a plain-data value, or null when JSON would drop, rewrite, or fail on any part of it. */
function strictPlainJson(value: unknown): string | null {
  try { return JSON.stringify(value, strictJsonReplacer); } catch { return null; }
}

export function decodeAutomationJobPlan(value: unknown): AutomationJobPlan | null {
  if (!isObject(value)) return null;
  const fingerprint = strictPlainJson(value);
  if (fingerprint === null || fingerprint.length < MIN_MEMO_PLAN_CODE_UNITS) return decodeAutomationJobPlanUncached(value);
  const cached = decodedPlanMemo.get(fingerprint);
  if (cached) {
    decodedPlanMemo.delete(fingerprint);
    decodedPlanMemo.set(fingerprint, cached);
    return structuredClone(cached);
  }
  const decoded = decodeAutomationJobPlanUncached(value);
  if (!decoded || fingerprint.length > MAX_MEMO_PLAN_CODE_UNITS) return decoded;
  while (decodedPlanMemo.size >= MAX_MEMO_PLANS || memoPlanCodeUnits + fingerprint.length > MAX_MEMO_PLAN_CODE_UNITS) {
    const oldest = decodedPlanMemo.keys().next().value!;
    decodedPlanMemo.delete(oldest);
    memoPlanCodeUnits -= oldest.length;
  }
  // The decoded plan shares nested objects with the caller's input; store a detached copy.
  decodedPlanMemo.set(fingerprint, structuredClone(decoded));
  memoPlanCodeUnits += fingerprint.length;
  return decoded;
}

function decodeAutomationJobPlanUncached(value: unknown): AutomationJobPlan | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['schemaVersion', 'kind', 'recipeId', 'recipeVersion', 'recipeSnapshot', 'target', 'parameters', 'attachments', 'steps', 'lookPresetSnapshots', 'plannerProvenance', 'projectMissionScope', 'goalEnvelopeSnapshot', 'envelopeFingerprint', 'envelopeProvenance', 'projectLookRollout', 'creativeSeries', 'executionAuthority', 'resumePolicy', 'projectMethod'])) return null;
  if (value.schemaVersion !== 1 || ![
    PROJECT_METHOD_JOB_KIND, 'project-batch-v1', 'generic-v1', INTERACTIVE_AGENT_RUN_JOB_KIND, PROJECT_LOOK_ROLLOUT_JOB_KIND, CREATIVE_SERIES_JOB_KIND,
  ].includes(String(value.kind)) || !isNonEmptyString(value.recipeId) || !isNonEmptyString(value.recipeVersion)) return null;
  if (value.kind === INTERACTIVE_AGENT_RUN_JOB_KIND) {
    const expected = createInteractiveAgentRunJobPlan();
    if (canonicalMetadataJson(value) !== canonicalMetadataJson(expected)) return null;
    try { assertDurableAutomationMetadataSafe(expected); } catch { return null; }
    return expected;
  }
  // CR9 — the rollout kind is the one other kind that carries the literal
  // authority marker, and it is REQUIRED there: a record missing it would be a
  // plan that never said it cannot run itself.
  const isSeries = value.kind === CREATIVE_SERIES_JOB_KIND;
  let creativeSeries: AutomationJobPlan['creativeSeries'];
  if (isSeries) {
    const evidence = value.creativeSeries;
    if (!isObject(evidence) || !hasOnlyKeys(evidence, ['intentJson', 'manifestJson', 'acceptanceJson', 'manifestDigest'])
      || !isNonEmptyString(evidence.intentJson, 32_768) || !isNonEmptyString(evidence.manifestJson, 65_536)
      || !isNonEmptyString(evidence.acceptanceJson, 8_192) || typeof evidence.manifestDigest !== 'string' || !/^[a-f0-9]{64}$/.test(evidence.manifestDigest)) return null;
    creativeSeries = { intentJson: evidence.intentJson, manifestJson: evidence.manifestJson, acceptanceJson: evidence.acceptanceJson, manifestDigest: evidence.manifestDigest };
  } else if (value.creativeSeries !== undefined) return null;
  const isProjectLookRollout = value.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND || isSeries;
  let projectLookRollout: ProjectLookRolloutPlanV1 | undefined;
  if (isProjectLookRollout) {
    if (value.executionAuthority !== 'none' || value.resumePolicy !== undefined) return null;
    projectLookRollout = decodeProjectLookRolloutPlanV1(value.projectLookRollout) ?? undefined;
    if (!projectLookRollout) return null;
  } else {
    if (value.executionAuthority !== undefined || value.resumePolicy !== undefined) return null;
    // The rollout scope belongs to the rollout kind and to nothing else.
    if (value.projectLookRollout !== undefined) return null;
  }
  const recipeSnapshot = decodeRecipeSnapshot(value.recipeSnapshot);
  if (!recipeSnapshot) return null;
  if (projectBatchActionPolicyErrors(recipeSnapshot).length > 0) return null;
  if (recipeSnapshot.id !== value.recipeId) return null;
  if (!isObject(value.target) || !isNonEmptyString(value.target.kind, 40)) return null;
  let target: AutomationJobTarget;
  if (value.target.kind === 'active-document' && hasOnlyKeys(value.target, ['kind', 'documentId']) && (value.target.documentId === null || isNonEmptyString(value.target.documentId))) {
    target = value.target as unknown as AutomationJobTarget;
  } else if (value.target.kind === 'project'
    && hasOnlyKeys(value.target, ['kind', 'projectId', 'projectName'])
    && isNonEmptyString(value.target.projectId)
    && (value.target.projectName === undefined || isNonEmptyString(value.target.projectName, 256))) {
    target = value.target as unknown as AutomationJobTarget;
  } else if (value.target.kind === 'attachments' && hasOnlyKeys(value.target, ['kind'])) {
    target = { kind: 'attachments' };
  } else return null;
  if (value.kind === 'project-batch-v1' && target.kind !== 'project') return null;
  if (isProjectLookRollout && (target.kind !== 'project' || target.projectId !== projectLookRollout!.projectId)) return null;
  const parameters = decodeScalarParameters(value.parameters);
  if (!parameters) return null;
  const plannerProvenance = value.plannerProvenance === undefined ? undefined : decodePlannerProvenance(value.plannerProvenance);
  if (value.plannerProvenance !== undefined && !plannerProvenance) return null;
  let projectMissionScope: ProjectMissionScopeV1 | undefined;
  if (value.projectMissionScope !== undefined) {
    if (value.kind !== 'project-batch-v1') return null;
    try { projectMissionScope = createDetachedProjectMissionScopeV1(value.projectMissionScope); } catch { return null; }
  }
  const goalEnvelopeSnapshot = value.goalEnvelopeSnapshot === undefined ? undefined : parseAdaptiveGoalEnvelopeV1(value.goalEnvelopeSnapshot);
  const envelopeFingerprint = value.envelopeFingerprint;
  const envelopeProvenance = value.envelopeProvenance === undefined ? undefined : decodeAdaptiveEnvelopeProvenance(value.envelopeProvenance);
  if ((value.goalEnvelopeSnapshot !== undefined && !goalEnvelopeSnapshot)
    || (envelopeFingerprint !== undefined && (typeof envelopeFingerprint !== 'string' || !/^[a-f0-9]{64}$/.test(envelopeFingerprint)))
    || (value.envelopeProvenance !== undefined && !envelopeProvenance)
    || ((goalEnvelopeSnapshot !== undefined || envelopeFingerprint !== undefined || envelopeProvenance !== undefined)
      && (!goalEnvelopeSnapshot || !envelopeFingerprint || !envelopeProvenance || value.kind !== 'project-batch-v1'))) return null;
  if (!Array.isArray(value.attachments) || !Array.isArray(value.steps)) return null;
  const attachments = value.attachments.map(decodeAutomationJobAttachment);
  if (attachments.some((entry) => entry === null)) return null;
  const stepIds = new Set<string>();
  const steps: AutomationJobPlanStep[] = [];
  for (const step of value.steps) {
    if (!isObject(step) || !hasOnlyKeys(step, ['id', 'label', 'sideEffect']) || !isNonEmptyString(step.id) || !isNonEmptyString(step.label) || !['none', 'external'].includes(String(step.sideEffect)) || stepIds.has(step.id)) return null;
    stepIds.add(step.id);
    steps.push({ id: step.id, label: step.label, sideEffect: step.sideEffect as 'none' | 'external' });
  }
  const hasLookPresetSnapshots = Object.prototype.hasOwnProperty.call(value, 'lookPresetSnapshots');
  let snapshots: LookPresetSnapshotV1[];
  try {
    // Legacy records without the collection remain valid only when their recipe
    // has no look references. Any referenced look requires complete V1 replay
    // data, rather than a mutable registry lookup.
    snapshots = assertLookPresetSnapshotCoverage(recipeSnapshot, value.lookPresetSnapshots ?? []);
  } catch {
    return null;
  }
  // Presence is an authority marker: an explicit empty collection means an
  // AI approval was reviewed and contains no look steps. Preserve it through
  // decoding instead of collapsing it into a legacy omission.
  const projectMethod = value.projectMethod === undefined ? undefined : decodeProjectMethodScope(value.projectMethod);
  if (value.kind === PROJECT_METHOD_JOB_KIND) {
    if (!projectMethod || target.kind !== 'project' || steps.length !== 2 || steps[0]?.id !== 'run-batch' || steps[1]?.id !== 'record-report'
      || steps.some(step => step.sideEffect !== 'none') || recipeSnapshot.steps.length !== 1 || recipeSnapshot.steps[0]?.type !== 'fit-to-window'
      || Object.keys(parameters).length || projectMethod.targets.length !== attachments.length
      || attachments.some((a, i) => a?.kind !== 'project-document' || a.projectId !== target.projectId || a.documentRefId !== projectMethod.targets[i]?.documentRefId)) return null;
  } else if (value.projectMethod !== undefined) return null;
  const decoded: AutomationJobPlan = { schemaVersion: 1, kind: value.kind as AutomationJobPlan['kind'], recipeId: value.recipeId, recipeVersion: value.recipeVersion, recipeSnapshot, target, parameters, ...(projectMethod ? { projectMethod } : {}), attachments: attachments as AutomationJobAttachmentMeta[], steps, ...(hasLookPresetSnapshots ? { lookPresetSnapshots: snapshots } : {}), ...(plannerProvenance ? { plannerProvenance: { ...plannerProvenance } } : {}), ...(projectMissionScope ? { projectMissionScope } : {}), ...(goalEnvelopeSnapshot ? { goalEnvelopeSnapshot, envelopeFingerprint: envelopeFingerprint!, envelopeProvenance: envelopeProvenance! } : {}), ...(creativeSeries ? { creativeSeries } : {}), ...(projectLookRollout ? { projectLookRollout, executionAuthority: 'none' as const } : {}) };
  try { assertDurableAutomationMetadataSafe(projectMethodMetadataForSafetyCheck(decoded)); } catch { return null; }
  return decoded;
}

function decodeAutomationJobAttempt(value: unknown): AutomationJobAttempt | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['status', 'number', 'ownerId', 'fencingEpoch', 'startedAt', 'endedAt', 'error'])) return null;
  if (!isNonEmptyString(value.status, 30) || !isNonNegativeInteger(value.number) || value.number < 1 || !isNonEmptyString(value.ownerId) || !isNonNegativeInteger(value.fencingEpoch) || !isFiniteNumber(value.startedAt)) return null;
  if (value.status === 'running') {
    return value.endedAt === null && value.error === null ? value as unknown as AutomationJobAttempt : null;
  }
  if (!['succeeded', 'failed', 'cancelled', 'interrupted'].includes(value.status)) return null;
  if (!isFiniteNumber(value.endedAt) || !(value.error === null || (typeof value.error === 'string' && value.error.length <= 16_384))) return null;
  return value as unknown as AutomationJobAttempt;
}

function decodeAutomationJobStep(value: unknown): AutomationJobStep | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['status', 'id', 'label', 'sideEffect', 'startedAt', 'endedAt', 'error'])) return null;
  if (!isNonEmptyString(value.status, 30) || !isNonEmptyString(value.id) || !isNonEmptyString(value.label) || !['none', 'external'].includes(String(value.sideEffect))) return null;
  if (value.status === 'pending') return value.startedAt === null && value.endedAt === null && value.error === null ? value as unknown as AutomationJobStep : null;
  if (value.status === 'running') return isFiniteNumber(value.startedAt) && value.endedAt === null && value.error === null ? value as unknown as AutomationJobStep : null;
  if (value.status === 'uncertain') return isFiniteNumber(value.startedAt) && isFiniteNumber(value.endedAt) && isNonEmptyString(value.error, 16_384) ? value as unknown as AutomationJobStep : null;
  if (!['succeeded', 'failed', 'skipped'].includes(value.status)) return null;
  if (!(value.startedAt === null || isFiniteNumber(value.startedAt)) || !isFiniteNumber(value.endedAt) || !(value.error === null || (typeof value.error === 'string' && value.error.length <= 16_384))) return null;
  return value as unknown as AutomationJobStep;
}

export function decodeAutomationJobArtifact(value: unknown): AutomationJobArtifact | null {
  if (!isObject(value) || !isNonEmptyString(value.kind, 40)) return null;
  if (value.kind === 'file-export') {
    if (!hasOnlyKeys(value, ['kind', 'id', 'name', 'mimeType', 'byteLength', 'attachmentId', 'createdAt'])) return null;
    if (!isNonEmptyString(value.id) || !isNonEmptyString(value.name) || !isNonNegativeInteger(value.createdAt)) return null;
    if (!(value.mimeType === null || (typeof value.mimeType === 'string' && value.mimeType.length <= 255)) || !(value.byteLength === null || (isNonNegativeInteger(value.byteLength) && value.byteLength <= Number.MAX_SAFE_INTEGER)) || !(value.attachmentId === null || isNonEmptyString(value.attachmentId))) return null;
    try { assertDurableAutomationMetadataSafe(value); } catch { return null; }
    return value as unknown as AutomationJobArtifact;
  }
  if (value.kind === 'report') {
    if (!hasOnlyKeys(value, ['kind', 'id', 'name', 'summary', 'metrics', 'createdAt']) || !isNonEmptyString(value.id) || !isNonEmptyString(value.name) || !isNonEmptyString(value.summary, 16_384) || utf8AutomationBytes(value.summary) > 16 * 1024 || !isNonNegativeInteger(value.createdAt)) return null;
    if (value.metrics !== undefined) {
      if (!isObject(value.metrics) || !hasOnlyKeys(value.metrics, ['processed', 'skipped', 'exported', 'skippedReasons'])
        || !isNonNegativeInteger(value.metrics.processed) || !isNonNegativeInteger(value.metrics.skipped) || !isNonNegativeInteger(value.metrics.exported)
        || (value.metrics.skippedReasons !== undefined && (!Array.isArray(value.metrics.skippedReasons) || value.metrics.skippedReasons.length > 12 || value.metrics.skippedReasons.some((reason) => !isNonEmptyString(reason, 320))))) return null;
    }
    try { assertDurableAutomationMetadataSafe(value); } catch { return null; }
    return value as unknown as AutomationJobArtifact;
  }
  return null;
}

function decodeControl(value: unknown): AutomationJobControlRequest | null {
  if (!isObject(value) || !isNonEmptyString(value.kind, 20)) return null;
  if (value.kind === 'none') return hasOnlyKeys(value, ['kind']) ? { kind: 'none' } : null;
  if (!['pause', 'cancel'].includes(value.kind) || !hasOnlyKeys(value, ['kind', 'requestedAt', 'requestedBy']) || !isFiniteNumber(value.requestedAt) || !isNonEmptyString(value.requestedBy)) return null;
  return value as unknown as AutomationJobControlRequest;
}

function decodeLease(value: unknown): AutomationJobLease | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['ownerId', 'fencingEpoch', 'expiresAt']) || !isNonEmptyString(value.ownerId) || !isNonNegativeInteger(value.fencingEpoch) || !isFiniteNumber(value.expiresAt)) return null;
  return value as unknown as AutomationJobLease;
}

function decodeOutcome(value: unknown): AutomationJobOutcome | null {
  if (!isObject(value) || !isNonEmptyString(value.kind, 20) || !isFiniteNumber(value.completedAt)) return null;
  if (value.kind === 'succeeded' && hasOnlyKeys(value, ['kind', 'completedAt'])) return value as unknown as AutomationJobOutcome;
  if (value.kind === 'failed' && hasOnlyKeys(value, ['kind', 'completedAt', 'error']) && isNonEmptyString(value.error, 16_384)) return value as unknown as AutomationJobOutcome;
  if (value.kind === 'cancelled' && hasOnlyKeys(value, ['kind', 'completedAt', 'reason']) && (value.reason === null || typeof value.reason === 'string')) return value as unknown as AutomationJobOutcome;
  return null;
}

export function decodeAutomationJobItem(value: unknown): AutomationJobItem | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['jobId', 'ordinal', 'attachmentId', 'documentRefId', 'status', 'startedAt', 'endedAt', 'exportCount', 'skipReason', 'needsCheck', 'resolvedDecision', 'adaptiveVerification', 'criticReceipt', 'libraryVersion', 'projectResult', 'reviewDecision', 'libraryReviewJournal', 'methodResult', 'methodKeep', 'methodFailureJson', 'methodFailureSourceHead'])
    || !isNonEmptyString(value.jobId) || !isNonNegativeInteger(value.ordinal) || !isNonEmptyString(value.attachmentId)
    || !isNonEmptyString(value.documentRefId) || !['pending', 'running', 'succeeded', 'skipped', 'uncertain'].includes(String(value.status))
    || !isNonNegativeInteger(value.exportCount) || !(value.skipReason === null || isSafeDisplayText(value.skipReason, 2_000))) return null;
  if (value.needsCheck !== undefined && (value.needsCheck !== true || value.status !== 'skipped')) return null;
  if (value.projectResult !== undefined && (value.status !== 'succeeded' || !isObject(value.projectResult)
    || !hasOnlyKeys(value.projectResult, ['tileDocumentId', 'projectUpdatedAt'])
    || !isNonEmptyString(value.projectResult.tileDocumentId) || !isFiniteNumber(value.projectResult.projectUpdatedAt))) return null;
  try {
    if (value.methodResult !== undefined) assertDurableAutomationMetadataSafe(value.methodResult);
    if (value.methodFailureJson !== undefined) assertDurableAutomationMetadataSafe(value.methodFailureJson);
    if (value.methodFailureSourceHead !== undefined) assertDurableAutomationMetadataSafe(value.methodFailureSourceHead);
  } catch { return null; }
  if (value.methodFailureJson !== undefined && (value.status !== 'skipped' || value.needsCheck !== true || !isNonEmptyString(value.methodFailureJson, 32768))) return null;
  if (value.methodFailureSourceHead !== undefined && (value.status !== 'skipped' || value.needsCheck !== true || !decodeProjectMethodSourceHead(value.methodFailureSourceHead))) return null;
  if (value.methodResult !== undefined && (!decodeProjectMethodResult(value.methodResult) || value.status !== 'succeeded' || value.exportCount !== 0)) return null;
  if (value.methodKeep !== undefined && (!decodeProjectMethodKeep(value.methodKeep) || !value.methodResult)) return null;
  const resolvedDecision = value.resolvedDecision === undefined ? undefined : decodeResolvedDecision(value.resolvedDecision);
  if (value.resolvedDecision !== undefined && !resolvedDecision) return null;
  const adaptiveVerification = value.adaptiveVerification === undefined ? undefined : decodeAdaptiveVerification(value.adaptiveVerification);
  if (value.adaptiveVerification !== undefined && !adaptiveVerification) return null;
  if (adaptiveVerification && !resolvedDecision) return null;
  const criticReceipt = value.criticReceipt === undefined ? undefined : decodeAutomationJobCriticReceipt(value.criticReceipt);
  if (value.criticReceipt !== undefined && !criticReceipt) return null;
  // CR8 — advisory pixel-check evidence describes a completed target. A
  // pending, running, skipped, or uncertain item that carries one is corrupt:
  // a pre-terminal advisory write would look authoritative about work that
  // never finished.
  if (criticReceipt && value.status !== 'succeeded') return null;
  // CR9 — the Library receipt, and the four states it may hold at each item
  // status. A pending item has no receipt at all; a succeeded one must have a
  // settled receipt, because "succeeded" on this kind MEANS a head was
  // installed. Anything in between is running or uncertain, never done.
  const libraryVersion = value.libraryVersion === undefined ? undefined : decodeAutomationJobLibraryVersionReceipt(value.libraryVersion);
  if (value.libraryVersion !== undefined && !libraryVersion) return null;
  if (libraryVersion) {
    if (value.status === 'pending') return null;
    if (value.status === 'running' && libraryVersion.state !== 'intent' && libraryVersion.state !== 'prepared') return null;
    if (value.status === 'skipped' && libraryVersion.state !== 'intent' && libraryVersion.state !== 'prepared') return null;
    if (value.status === 'succeeded' && libraryVersion.state !== 'committed' && libraryVersion.state !== 'put-back') return null;
  }
  if (value.status === 'succeeded' && value.reviewDecision !== undefined && !libraryVersion) return null;
  if (value.reviewDecision !== undefined) {
    // A verdict is about a completed result. It cannot exist without one, and
    // it must agree with the receipt it is a verdict on.
    if (value.status !== 'succeeded' || !libraryVersion) return null;
    if (value.reviewDecision === 'kept' && libraryVersion.state !== 'committed') return null;
    if (value.reviewDecision === 'put-back' && libraryVersion.state !== 'put-back') return null;
    if (value.reviewDecision !== 'kept' && value.reviewDecision !== 'put-back') return null;
  }
  if (libraryVersion?.state === 'put-back' && value.reviewDecision !== 'put-back') return null;
  const libraryReviewJournal = value.libraryReviewJournal === undefined ? undefined : decodeAutomationJobLibraryReviewJournalV1(value.libraryReviewJournal);
  if (value.libraryReviewJournal !== undefined && (!libraryReviewJournal || value.status !== 'succeeded' || !libraryVersion)) return null;
  if (libraryReviewJournal && ((libraryReviewJournal.state === 'settled') !== (libraryVersion?.state === 'put-back'))) return null;
  if (libraryReviewJournal && libraryVersion) {
    const expected = libraryReviewJournal.expectedReceipt;
    if (expected.versionId !== libraryVersion.versionId || expected.priorTileId !== libraryVersion.priorTileId) return null;
    if (libraryReviewJournal.state === 'settled') {
      if (libraryVersion.currentTileId !== expected.priorTileId || libraryVersion.alternateVersionId !== libraryReviewJournal.operationId) return null;
    } else if (libraryVersion.state !== 'committed' || libraryVersion.currentTileId !== expected.currentTileId) return null;
  }
  const receipts = { ...(libraryReviewJournal ? { libraryReviewJournal } : {}), ...(resolvedDecision ? { resolvedDecision } : {}), ...(adaptiveVerification ? { adaptiveVerification } : {}), ...(criticReceipt ? { criticReceipt } : {}), ...(libraryVersion ? { libraryVersion } : {}), ...(value.reviewDecision !== undefined ? { reviewDecision: value.reviewDecision as AutomationJobReviewDecisionV1 } : {}) };
  if (value.status === 'pending') return value.startedAt === null && value.endedAt === null && value.exportCount === 0 && value.skipReason === null && resolvedDecision === undefined && adaptiveVerification === undefined ? value as unknown as AutomationJobItem : null;
  if (value.status === 'running') return isFiniteNumber(value.startedAt) && value.endedAt === null && value.skipReason === null ? { ...(value as unknown as AutomationJobItem), ...receipts } : null;
  if (!isFiniteNumber(value.endedAt) || !(value.startedAt === null || isFiniteNumber(value.startedAt))) return null;
  if (value.status === 'skipped') return value.exportCount === 0 && value.skipReason !== null ? { ...(value as unknown as AutomationJobItem), ...receipts } : null;
  if (value.status === 'succeeded') return value.skipReason === null ? { ...(value as unknown as AutomationJobItem), ...receipts } : null;
  return value.skipReason !== null ? { ...(value as unknown as AutomationJobItem), ...receipts } : null;
}

function decodeAutomationJobBatchSummary(value: unknown): AutomationJobBatchSummary | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['total', 'completed', 'processed', 'skipped', 'needsCheck', 'exported', 'nextOrdinal', 'activeOrdinal', 'activeTimeMs', 'resumeSafety', 'candidateStorageBytes'])
    || ![value.total, value.completed, value.processed, value.skipped, value.exported, value.nextOrdinal].every(isNonNegativeInteger)
    || !((): boolean => { const s = value as unknown as AutomationJobBatchSummary; return s.total <= 10_000 && s.completed <= s.total && s.processed <= s.total && s.skipped <= s.total && s.processed + s.skipped === s.completed && s.nextOrdinal <= s.total && (s.activeOrdinal === null || (isNonNegativeInteger(s.activeOrdinal) && s.activeOrdinal < s.total)) && (s.activeTimeMs === null || isFiniteNumber(s.activeTimeMs) && s.activeTimeMs >= 0); })()
    || !['safe', 'uncertain'].includes(String(value.resumeSafety))) return null;
  if (value.needsCheck !== undefined && (!isNonNegativeInteger(value.needsCheck) || value.needsCheck > Number(value.skipped))) return null;
  if (value.candidateStorageBytes !== undefined && (!isNonNegativeInteger(value.candidateStorageBytes)
    || value.candidateStorageBytes > 4 * 1024 ** 3)) return null;
  const summary = value as unknown as AutomationJobBatchSummary;
  if ((summary.activeOrdinal === null) !== (summary.activeTimeMs === null)) return null;
  if (summary.activeOrdinal !== null && summary.resumeSafety !== 'safe') return null;
  return summary;
}

function decodeAutomationJobMethodHold(value: unknown): AutomationJobMethodHold | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['kind', 'ordinal', 'heldByOtherJobs', 'neededBytes', 'at'])
    || value.kind !== 'storage-full' || !isNonNegativeInteger(value.ordinal)
    || !(value.heldByOtherJobs === null || isNonNegativeInteger(value.heldByOtherJobs))
    || !(value.neededBytes === null || isNonNegativeInteger(value.neededBytes))
    || !isFiniteNumber(value.at) || value.at < 0 || value.at > 8.64e15) return null;
  return { kind: 'storage-full', ordinal: value.ordinal, heldByOtherJobs: value.heldByOtherJobs,
    neededBytes: value.neededBytes, at: value.at };
}

export function decodeAutomationJobRecord(value: unknown): AutomationJobRecord | null {
  return decodeAutomationJobRecordWith(value, decodeAutomationJobPlan);
}

/**
 * Decodes a job record whose `plan` the caller has already proven to be a decoded plan (`plan` must be the very
 * object at `value.plan`). Every other field and every record-level invariant is checked as in
 * `decodeAutomationJobRecord`; only the plan decoder is skipped.
 */
export function decodeAutomationJobRecordWithDecodedPlan(value: unknown, plan: AutomationJobPlan): AutomationJobRecord | null {
  if (!isObject(value) || value.plan !== plan) return null;
  return decodeAutomationJobRecordWith(value, () => plan);
}

function decodeAutomationJobRecordWith(value: unknown, decodePlan: (plan: unknown) => AutomationJobPlan | null): AutomationJobRecord | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['schemaVersion', 'id', 'dedupeKey', 'createdAt', 'updatedAt', 'attentionReviewedAt', 'notBeforeAt', 'pinned', 'plan', 'attempts', 'steps', 'artifacts', 'control', 'nextEventSequence', 'fencingEpoch', 'batchSummary', 'methodMarkLearning', 'methodHold', 'status', 'lease', 'outcome'])) return null;
  if (value.schemaVersion !== 1 || !isNonEmptyString(value.id) || !isNonEmptyString(value.dedupeKey) || !isFiniteNumber(value.createdAt) || !isFiniteNumber(value.updatedAt) || typeof value.pinned !== 'boolean' || !isNonEmptyString(value.status, 30) || !STATUS_VALUES.has(value.status as AutomationJobStatus) || !isNonNegativeInteger(value.nextEventSequence) || !isNonNegativeInteger(value.fencingEpoch)) return null;
  const plan = decodePlan(value.plan);
  if (!plan || !Array.isArray(value.attempts) || !Array.isArray(value.steps) || !Array.isArray(value.artifacts)) return null;
  const attempts = value.attempts.map(decodeAutomationJobAttempt);
  const steps = value.steps.map(decodeAutomationJobStep);
  const artifacts = value.artifacts.map(decodeAutomationJobArtifact);
  const control = decodeControl(value.control);
  if (attempts.some((entry) => !entry) || steps.some((entry) => !entry) || artifacts.some((entry) => !entry) || !control) return null;
  const status = value.status as AutomationJobStatus;
  const attentionReviewedAt = value.attentionReviewedAt;
  if (attentionReviewedAt !== undefined
    && (!isFiniteNumber(attentionReviewedAt) || attentionReviewedAt < 0 || attentionReviewedAt > 8.64e15
      || status === 'queued' || status === 'running' || status === 'succeeded')) return null;
  if (value.notBeforeAt !== undefined && !isNonNegativeInteger(value.notBeforeAt)) return null;
  const lease = value.lease === null ? null : decodeLease(value.lease);
  const outcome = value.outcome === null ? null : decodeOutcome(value.outcome);
  const batchSummary = value.batchSummary === undefined ? undefined : decodeAutomationJobBatchSummary(value.batchSummary);
  if (value.batchSummary !== undefined && !batchSummary) return null;
  const methodMarkLearning = value.methodMarkLearning === undefined ? undefined : decodeProjectMethodMarkLearningOutcome(value.methodMarkLearning);
  if (value.methodMarkLearning !== undefined && (!methodMarkLearning || plan.kind !== PROJECT_METHOD_JOB_KIND)) return null;
  if (plan.kind === PROJECT_METHOD_JOB_KIND && (!batchSummary || batchSummary.total !== plan.projectMethod?.targets.length)) return null;
  // A malformed or misplaced hold rejects the record, as a malformed methodMarkLearning does.
  const methodHold = value.methodHold === undefined ? undefined : decodeAutomationJobMethodHold(value.methodHold);
  if (value.methodHold !== undefined && (!methodHold || plan.kind !== PROJECT_METHOD_JOB_KIND
    || (status !== 'paused' && status !== 'interrupted') || !batchSummary || methodHold.ordinal >= batchSummary.total)) return null;
  if (status === 'running') {
    if (!lease || outcome !== null) return null;
  } else if (TERMINAL_VALUES.has(status as AutomationTerminalStatus)) {
    if (lease !== null || !outcome || outcome.kind !== status) return null;
  } else if (lease !== null || outcome !== null) return null;
  const runningAttempts = attempts.filter((attempt) => attempt?.status === 'running');
  if (attempts.some((attempt, index) => attempt?.number !== index + 1 || (index > 0 && attempt!.fencingEpoch <= attempts[index - 1]!.fencingEpoch))) return null;
  if (new Set(steps.map((step) => step!.id)).size !== steps.length || steps.length !== plan.steps.length
    || steps.some((step, index) => step!.id !== plan.steps[index]!.id || step!.label !== plan.steps[index]!.label || step!.sideEffect !== plan.steps[index]!.sideEffect)) return null;
  if (new Set(artifacts.map((artifact) => artifact!.id)).size !== artifacts.length) return null;
  if (status === 'running') {
    if (runningAttempts.length !== 1 || attempts[attempts.length - 1]?.status !== 'running') return null;
    const running = attempts[attempts.length - 1]!;
    if (!lease || running.ownerId !== lease.ownerId || running.fencingEpoch !== lease.fencingEpoch || value.fencingEpoch !== lease.fencingEpoch) return null;
  } else if (runningAttempts.length > 0 || steps.some((step) => step?.status === 'running')) return null;
  if (status === 'succeeded' && steps.some((step) => step?.status !== 'succeeded' && step?.status !== 'skipped')) return null;
  if (plan.kind === INTERACTIVE_AGENT_RUN_JOB_KIND) {
    if ((status !== 'paused' && status !== 'interrupted')
      || attempts.length !== 0 || artifacts.length !== 0 || control.kind !== 'none'
      || value.fencingEpoch !== 0 || batchSummary !== undefined || steps.length !== 1
      || (status === 'paused' && steps[0]?.status !== 'pending')
      || (status === 'interrupted' && steps[0]?.status !== 'uncertain')) return null;
  }
  try {
    if (plan.kind === PROJECT_METHOD_JOB_KIND) {
      // decodeAutomationJobPlan already screened the normalized method plan, including its bounded PNG exception.
      const { plan: _screenedPlan, ...recordMetadata } = value;
      assertDurableAutomationMetadataSafe(recordMetadata);
    } else {
      assertDurableAutomationMetadataSafe(value);
    }
  } catch { return null; }
  return { ...value, plan, attempts: attempts as AutomationJobAttempt[], steps: steps as AutomationJobStep[], artifacts: artifacts as AutomationJobArtifact[], control, lease, outcome, ...(batchSummary ? { batchSummary } : {}), ...(methodMarkLearning ? { methodMarkLearning } : {}), ...(methodHold ? { methodHold } : {}) } as AutomationJobRecord;
}

export function decodeAutomationJobEvent(value: unknown): AutomationJobEventRecord | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['jobId', 'sequence', 'createdAt', 'payload']) || !isNonEmptyString(value.jobId) || !isNonNegativeInteger(value.sequence) || value.sequence < 1 || !isFiniteNumber(value.createdAt) || !isObject(value.payload) || !isNonEmptyString(value.payload.type, 30)) return null;
  const payload = value.payload;
  if (payload.type === 'lifecycle') {
    if (!hasOnlyKeys(payload, ['type', 'from', 'to']) || !(payload.from === null || (typeof payload.from === 'string' && STATUS_VALUES.has(payload.from as AutomationJobStatus))) || !(typeof payload.to === 'string' && STATUS_VALUES.has(payload.to as AutomationJobStatus))) return null;
  } else if (payload.type === 'progress') {
    if (!hasOnlyKeys(payload, ['type', 'stepId', 'completed', 'total', 'message']) || !(payload.stepId === null || isNonEmptyString(payload.stepId)) || !isNonNegativeInteger(payload.completed) || !isNonNegativeInteger(payload.total) || payload.completed > payload.total || typeof payload.message !== 'string') return null;
  } else if (payload.type === 'control') {
    if (!hasOnlyKeys(payload, ['type', 'request', 'requestedBy']) || !['pause', 'cancel', 'resume'].includes(String(payload.request)) || !isNonEmptyString(payload.requestedBy)) return null;
  } else if (typeof payload.type === 'string' && ['warning', 'error', 'info'].includes(payload.type)) {
    if (!hasOnlyKeys(payload, ['type', 'message']) || typeof payload.message !== 'string') return null;
  } else return null;
  try { assertDurableAutomationMetadataSafe(payload); } catch { return null; }
  return value as unknown as AutomationJobEventRecord;
}

export function isTerminalAutomationJob(status: AutomationJobStatus): status is AutomationTerminalStatus {
  return TERMINAL_VALUES.has(status as AutomationTerminalStatus);
}

/** Review completed receipts after settlement; interrupted series retain stopped partial results. */
export function automationJobAllowsSeriesReviewV1(job: Pick<AutomationJobRecord, 'status' | 'lease' | 'plan'>): boolean {
  if (job.lease !== null || !job.plan.projectLookRollout) return false;
  if (job.plan.kind === CREATIVE_SERIES_JOB_KIND) return isTerminalAutomationJob(job.status) || job.status === 'interrupted';
  return job.plan.kind === PROJECT_LOOK_ROLLOUT_JOB_KIND && isTerminalAutomationJob(job.status);
}

/** The durable attention matrix; uncertainty remains in its original forensic fields. */
export function hasAutomationJobAttentionCondition(job: AutomationJobRecord): boolean {
  return job.status === 'paused'
    || job.status === 'failed'
    || job.status === 'interrupted'
    || (job.status === 'cancelled' && (
      job.steps.some((step) => step.status === 'uncertain')
      || job.batchSummary?.resumeSafety === 'uncertain'
    ));
}

/** An attention condition that has not yet received an explicit operator acknowledgement. */
export function automationJobNeedsAttention(job: AutomationJobRecord): boolean {
  return hasAutomationJobAttentionCondition(job) && job.attentionReviewedAt === undefined;
}

/** Kept separate from Library parsing so ordinary Jobs hydration stays bounded. */
export function decodeAutomationJobLibraryReviewJournalV1(value: unknown): AutomationJobLibraryReviewJournalV1 | null {
  if (!isObject(value) || !hasOnlyKeys(value, ['version', 'operationId', 'state', 'expectedReceipt', 'expectedProjectUpdatedAt', 'expectedHeadRevisionAtAdd', 'expectedVersionRevisionAtSave', 'expectedVersionSavedAt', 'savedAt'])) return null;
  if (value.version !== 1 || !isNonEmptyString(value.operationId, 256)
    || !['intent', 'settled', 'conflict', 'uncertain'].includes(String(value.state))
    || !isFiniteNumber(value.expectedProjectUpdatedAt) || !isFiniteNumber(value.expectedVersionSavedAt) || !isFiniteNumber(value.savedAt)
    || !isNonNegativeInteger(value.expectedVersionRevisionAtSave)
    || !(value.expectedHeadRevisionAtAdd === null || isNonNegativeInteger(value.expectedHeadRevisionAtAdd))) return null;
  const expectedReceipt = decodeAutomationJobLibraryVersionReceipt(value.expectedReceipt);
  if (!expectedReceipt || expectedReceipt.state !== 'committed' || !expectedReceipt.currentTileId) return null;
  try { assertDurableAutomationMetadataSafe(value); } catch { return null; }
  return { ...(value as unknown as AutomationJobLibraryReviewJournalV1), expectedReceipt };
}
