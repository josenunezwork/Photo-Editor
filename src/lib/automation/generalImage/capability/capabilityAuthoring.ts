/**
 * Device-local authoring loop for `project-capability-v1`.
 *
 * `authorCapability` snapshots and freezes its task, photo rasters, and expected answers at entry
 * via `freezeCapabilityTask` and `freezeCapabilityPhotoSplit`, then drives an injectable
 * model/scripted `author` callback through a bounded sample-tuning loop backed by the single
 * shared `runAndScore` execution and scoring path (`capabilityProof.ts`). Held-out photos,
 * digests, and scores never enter any author request; request metadata is projected field-by-field
 * onto fresh plain objects; and sample pixel thumbnails are omitted unless `limits.shareThumbnails`
 * is explicitly true.
 *
 * Fail direction: invalid task/sample/held-out inputs, looser-than-default thresholds without an
 * explicit named policy, exact duplicate photos within samples or within held-out, cross-split
 * digest overlap, fewer than 3 held-out or distinct held-out similarity families, missing held-out
 * positives/negatives, or sandbox open failures return `refused` (or `not-proven` when no distinct
 * held-out positive exists) without rejecting; compile errors, fuel exhaustion, timeouts, memory
 * limits, and malformed or wrong-size outputs fail the attempt without ever counting as a pass;
 * any held-out failure stops immediately as `not-proven` with no further held-out execution and
 * no retry.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityProof.ts` owns the shared
 * `freezeCapabilityTask`, `freezeCapabilityPhotoSplit`, `runAndScore`, and `verifyCapabilityProof`
 * implementation.
 */
import { openBrowserCapabilitySandbox } from './capabilityBrowserSandbox';
import {
  ALLOWED_DOT_PROPERTIES,
  ALLOWED_KEYWORDS,
  MAX_CAPABILITY_AST_DEPTH,
} from './capabilityCompiler';
import {
  buildSavedCapability,
  CAPABILITY_PROOF_SCHEMA,
  CAPABILITY_RUNTIME_DIGEST,
  CAPABILITY_TASK_DIGEST_DOMAIN,
  DEFAULT_CAPABILITY_EXECUTION_LIMITS,
  encodeCapabilityProofBytes,
  finalizeCapabilityProof,
  freezeCapabilityPhotoSplit,
  freezeCapabilityTask,
  MAX_PROOF_ATTEMPTS,
  runAndScore,
  type CapabilityAuthoringStatus,
  type CapabilityNamedPhoto,
  type CapabilityProof,
  type CapabilityProofPhotoRecord,
  type CapabilitySandboxFactory,
  type CapabilityTaskKind,
  type SavedCapability,
} from './capabilityProof';
import {
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CAPABILITY_VERDICT_REASONS,
  computeCapabilitySourceDigest,
  sha256Utf8Sync,
  type CapabilityInputKind,
  type CapabilityLimits,
  type CapabilityMeasurementSpec,
  type CapabilityOutputKind,
  type CapabilityRegionBound,
  type CapabilitySandboxErrorCode,
  type CapabilityStage,
} from './capabilityProtocol';
import {
  buildSampleThumbnailRgba8,
  CAPABILITY_MASK_MIN_CLEAR_REQUIRED,
  CAPABILITY_MASK_MIN_COVER_REQUIRED,
  CAPABILITY_MASK_MIN_IOU,
  copyByteInput,
  summarizeExpectedAnswer,
  type CapabilityExpectedAnswer,
  type CapabilityExpectedSummary,
  type CapabilityMaskBoxTargetMode,
  type CapabilityMaskThresholds,
  type CapabilityPhotoScore,
  type CapabilityThresholdPolicy,
} from './capabilityScoring';
import { CAPABILITY_STD_MEMBER_NAMES } from './capabilityStd';

export const DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS = 4;
export const DEFAULT_CAPABILITY_AUTHORING_THUMBNAIL_MAX_EDGE = 256;
export const DEFAULT_CAPABILITY_AUTHORING_LIMITS: CapabilityLimits = DEFAULT_CAPABILITY_EXECUTION_LIMITS;

const EMPTY_REFUSED_TASK_DIGEST = sha256Utf8Sync('refused-invalid-task', CAPABILITY_TASK_DIGEST_DOMAIN);

export const CAPABILITY_LANGUAGE_REFERENCE: string = [
  `Language: ${CAPABILITY_RUNTIME_ID} | Std: ${CAPABILITY_STD_REVISION}`,
  'Entrypoints:',
  '  - function run(photo, std, summary): photo has { width, height, rgba } (Uint8Array length width*height*4).',
  '  - Optional two-phase reducer: function reduceSet(rasters, std) returning Uint8Array (<=262144 B); rasters has { count, width: 256, height: 256, rgba }.',
  'Return values:',
  '  - mask (exclusion-mask): std.u8(photo.width * photo.height) with 0 (keep) or 255 (mask).',
  '  - mask (subject-mask): std.u8(photo.width * photo.height) with 0..255.',
  '  - measure: std.f64(count) within declared [min, max].',
  `  - verdict: std.u8(2) where out[0] is 0|1 and out[1] is 0..${CAPABILITY_VERDICT_REASONS.length - 1} (0 when out[0]===1).`,
  `Keywords: ${[...ALLOWED_KEYWORDS].sort().join(', ')}.`,
  `Std methods: ${CAPABILITY_STD_MEMBER_NAMES.join(', ')}.`,
  `Allowed dot properties: ${[...ALLOWED_DOT_PROPERTIES].sort().join(', ')}.`,
  `Rules: printable ASCII only; no strings, regexes, objects, array literals, new, var, try/catch, async/await, or recursion; brace every if/for/while body; max AST depth ${MAX_CAPABILITY_AST_DEPTH}.`,
  `Mask pass bars: coverRequired >= ${CAPABILITY_MASK_MIN_COVER_REQUIRED}, clearRequired >= ${CAPABILITY_MASK_MIN_CLEAR_REQUIRED}, reference IoU >= ${CAPABILITY_MASK_MIN_IOU}.`,
].join('\n');

export interface CapabilityAuthoringSample<E extends CapabilityExpectedAnswer = CapabilityExpectedAnswer> {
  readonly photo: CapabilityNamedPhoto;
  readonly expected: E;
}

export interface CapabilityAuthoringTask {
  readonly kind: CapabilityTaskKind;
  readonly sentence: string;
  readonly capabilityId?: string;
  readonly name?: string;
  /** For mask tasks: defaults to `'exclusion-mask'` (`stage: 'pre-subject'`). */
  readonly maskKind?: 'exclusion-mask' | 'subject-mask';
  /** For mask tasks: region bound enforced by the sandbox. Defaults to `{ scope: 'full-frame', maxChangedFraction: 0.25 }`. */
  readonly regionBound?: CapabilityRegionBound;
  /** For mask tasks: when true, any masked pixel outside the grown allowed positive region fails the photo. */
  readonly maskMustStayNearCover?: boolean;
  /** For mask tasks: when true, negative-control photos have a false-positive pixel budget of zero. */
  readonly negativesMustBeEmpty?: boolean;
  /** For mask tasks: `'full-box'` (default) or `'non-background-ink'` for rough boxes over text/marks. */
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
  /** For measure tasks: required output slot count and [min, max] value range. */
  readonly measurementSpec?: CapabilityMeasurementSpec;
  /** True to require two-phase `reduceSet`, false to forbid it, undefined to accept either. */
  readonly useSetSummary?: boolean;
  /** Optional stricter-or-equal mask threshold overrides (looser thresholds are refused). */
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  /** Explicit named policy required when loosening any default mask threshold. */
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
  /** Optional authoritative execution limits for this task (runtime options cannot loosen them). */
  readonly limits?: Partial<CapabilityLimits>;
}

export interface CapabilityAuthoringLimits {
  /** Maximum authoring attempts on samples. Default: 4, ceiling: 16. */
  readonly maxAttempts?: number;
  /** Opt-in sharing of downscaled SAMPLE thumbnails only (default: false; held-out is never shared). */
  readonly shareThumbnails?: boolean;
  /** Maximum long edge (px) of sample thumbnails when `shareThumbnails` is true. Default: 256. */
  readonly thumbnailMaxEdge?: number;
  readonly maxCodeBytes?: number;
  readonly maxMemoryBytes?: number;
  readonly maxFuel?: number;
  readonly maxMilliseconds?: number;
}

export interface CapabilitySampleThumbnail {
  readonly photoId: string;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface CapabilitySampleSummary {
  readonly photoId: string;
  readonly width: number;
  readonly height: number;
  readonly expected: CapabilityExpectedSummary;
}

export interface CapabilitySampleFeedbackRow {
  readonly photoId: string;
  readonly passed: boolean;
  readonly score: CapabilityPhotoScore;
  readonly fuelUsed: number;
  readonly usedBytes: number;
}

export interface CapabilityAttemptFeedback {
  readonly attempt: number;
  readonly outcome: 'compile-error' | 'runtime-error' | 'score-failed';
  readonly compileError?: {
    readonly unit: 'run' | 'reduceSet';
    readonly line: number;
    readonly message: string;
  };
  readonly runtimeError?: {
    readonly photoId?: string;
    readonly code: CapabilitySandboxErrorCode;
    readonly message: string;
  };
  readonly sampleScores?: readonly CapabilitySampleFeedbackRow[];
}

export interface CapabilityAuthorRequest {
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly languageVersion: typeof CAPABILITY_RUNTIME_ID;
  readonly stdRevision: typeof CAPABILITY_STD_REVISION;
  readonly languageReference: string;
  readonly task: {
    readonly kind: CapabilityTaskKind;
    readonly sentence: string;
    readonly outputKind: CapabilityOutputKind;
    readonly useSetSummary: boolean;
    readonly regionBound?: CapabilityRegionBound;
    readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
    readonly measurementSpec?: CapabilityMeasurementSpec;
  };
  readonly samples: readonly CapabilitySampleSummary[];
  /** Present ONLY when `limits.shareThumbnails === true`; contains sample thumbnails only, never held-out. */
  readonly sampleThumbnails?: readonly CapabilitySampleThumbnail[];
  /** Feedback from the immediately preceding attempt (samples only — never held-out). */
  readonly previousAttempt: CapabilityAttemptFeedback | null;
}

export interface CapabilityAuthorResponse {
  readonly source: string;
  readonly setReducerSource?: string;
}

export type CapabilityAuthorFn = (
  request: CapabilityAuthorRequest,
) => Promise<CapabilityAuthorResponse>;

export interface CapabilityAuthoringAttemptRecord {
  readonly attempt: number;
  readonly outcome: 'refused' | 'sample-failed' | 'held-out-failed' | 'proven';
  readonly reason: string;
  readonly samplesPassed: number;
  readonly samplesTotal: number;
  readonly heldOutPassed: number | null;
  readonly heldOutTotal: number | null;
}

export interface AuthorCapabilityInput {
  readonly task: CapabilityAuthoringTask;
  readonly samples: readonly CapabilityAuthoringSample[];
  readonly heldOut: readonly CapabilityAuthoringSample[];
  readonly author: CapabilityAuthorFn;
  readonly limits?: CapabilityAuthoringLimits;
  /** Optional sandbox factory (Node CLI passes `openNodeCapabilitySandbox`; browser defaults to `openBrowserCapabilitySandbox`). */
  readonly openSandbox?: CapabilitySandboxFactory;
  /** Optional per-attempt progress callback (used by CLI to print one line per attempt). */
  readonly onAttempt?: (record: CapabilityAuthoringAttemptRecord) => void;
}

export interface CapabilityAuthoringResult {
  readonly status: CapabilityAuthoringStatus;
  readonly source: string;
  readonly setReducerSource?: string;
  readonly sourceDigest: string;
  readonly proof: CapabilityProof;
  /** Canonical deterministic proof bytes (`encodeCapabilityProofBytes(proof)`). */
  readonly proofBytes: Uint8Array;
  /** Ready-to-save capability artifact when `status === 'proven'`; `null` otherwise. */
  readonly saved: SavedCapability | null;
  readonly attempts: readonly CapabilityAuthoringAttemptRecord[];
  readonly refusalReason: string | null;
}

function resolveAuthoringLoopOptions(limits?: CapabilityAuthoringLimits): {
  readonly maxAttempts: number;
  readonly shareThumbnails: boolean;
  readonly thumbnailMaxEdge: number;
  readonly error: string | null;
} {
  const maxAttempts = limits?.maxAttempts ?? DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS;
  const shareThumbnails = limits?.shareThumbnails === true;
  const thumbnailMaxEdge = limits?.thumbnailMaxEdge ?? DEFAULT_CAPABILITY_AUTHORING_THUMBNAIL_MAX_EDGE;
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_PROOF_ATTEMPTS) {
    return { maxAttempts: 0, shareThumbnails: false, thumbnailMaxEdge: 256, error: 'invalid-max-attempts' };
  }
  if (!Number.isSafeInteger(thumbnailMaxEdge) || thumbnailMaxEdge < 16 || thumbnailMaxEdge > 512) {
    return { maxAttempts, shareThumbnails, thumbnailMaxEdge, error: 'invalid-thumbnail-max-edge' };
  }
  return { maxAttempts, shareThumbnails, thumbnailMaxEdge, error: null };
}

function buildResult(input: {
  readonly status: CapabilityAuthoringStatus;
  readonly capabilityId?: string;
  readonly name?: string;
  readonly sentence?: string;
  readonly taskDigest: string;
  readonly taskKind: CapabilityTaskKind;
  readonly outputKind: CapabilityOutputKind;
  readonly inputKind: CapabilityInputKind;
  readonly stage: CapabilityStage;
  readonly regionBound?: CapabilityRegionBound;
  readonly maskMustStayNearCover?: boolean;
  readonly negativesMustBeEmpty?: boolean;
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly thresholdPolicyName: string | null;
  readonly maskThresholds?: CapabilityMaskThresholds;
  readonly limits: CapabilityLimits;
  readonly source: string;
  readonly setReducerSource?: string;
  readonly setSummaryDigest: string | null;
  readonly attemptsUsed: number;
  readonly distinctHeldOut: number;
  readonly samplePhotoDigests: readonly string[];
  readonly heldOutPhotoDigests: readonly string[];
  readonly sampleRecords: readonly CapabilityProofPhotoRecord[];
  readonly heldOutRecords: readonly CapabilityProofPhotoRecord[];
  readonly attempts: readonly CapabilityAuthoringAttemptRecord[];
  readonly refusalReason: string | null;
}): CapabilityAuthoringResult {
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
  });
  const proof = finalizeCapabilityProof({
    schema: CAPABILITY_PROOF_SCHEMA,
    languageVersion: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    taskDigest: input.taskDigest,
    taskKind: input.taskKind,
    outputKind: input.outputKind,
    inputKind: input.inputKind,
    stage: input.stage,
    ...(input.regionBound !== undefined ? { regionBound: input.regionBound } : {}),
    ...(input.taskKind === 'mask'
      ? {
          maskMustStayNearCover: Boolean(input.maskMustStayNearCover),
          negativesMustBeEmpty: Boolean(input.negativesMustBeEmpty),
          ...(input.boxTargetMode === 'non-background-ink' ? { boxTargetMode: 'non-background-ink' as const } : {}),
        }
      : {}),
    ...(input.measurementSpec !== undefined ? { measurementSpec: input.measurementSpec } : {}),
    thresholdPolicyName: input.thresholdPolicyName,
    ...(input.maskThresholds !== undefined ? { maskThresholds: input.maskThresholds } : {}),
    limits: input.limits,
    sourceDigest,
    setSummaryDigest: input.setSummaryDigest,
    status: input.status,
    attemptsUsed: input.attemptsUsed,
    distinctHeldOut: input.distinctHeldOut,
    samplePhotoDigests: input.samplePhotoDigests,
    heldOutPhotoDigests: input.heldOutPhotoDigests,
    samples: input.sampleRecords,
    heldOut: input.heldOutRecords,
  });
  const proofBytes = encodeCapabilityProofBytes(proof);
  const saved = input.status === 'proven'
    ? buildSavedCapability({
        ...(input.capabilityId !== undefined ? { capabilityId: input.capabilityId } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.sentence !== undefined ? { sentence: input.sentence } : {}),
        source: input.source,
        ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
        proof,
      })
    : null;

  return Object.freeze({
    status: input.status,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    sourceDigest,
    proof,
    proofBytes,
    saved,
    attempts: Object.freeze([...input.attempts]),
    refusalReason: input.refusalReason,
  });
}

function projectAttemptFeedback(feedback: CapabilityAttemptFeedback | null): CapabilityAttemptFeedback | null {
  if (!feedback) return null;
  if (feedback.outcome === 'compile-error' && feedback.compileError) {
    return Object.freeze({
      attempt: Number(feedback.attempt),
      outcome: 'compile-error',
      compileError: Object.freeze({
        unit: feedback.compileError.unit,
        line: Number(feedback.compileError.line),
        message: String(feedback.compileError.message),
      }),
    });
  }
  if (feedback.outcome === 'runtime-error' && feedback.runtimeError) {
    return Object.freeze({
      attempt: Number(feedback.attempt),
      outcome: 'runtime-error',
      runtimeError: Object.freeze({
        ...(feedback.runtimeError.photoId !== undefined ? { photoId: String(feedback.runtimeError.photoId) } : {}),
        code: feedback.runtimeError.code,
        message: String(feedback.runtimeError.message),
      }),
    });
  }
  return Object.freeze({
    attempt: Number(feedback.attempt),
    outcome: 'score-failed',
    ...(feedback.sampleScores !== undefined
      ? {
          sampleScores: Object.freeze(
            feedback.sampleScores.map((row) => Object.freeze({
              photoId: String(row.photoId),
              passed: Boolean(row.passed),
              score: row.score,
              fuelUsed: Number(row.fuelUsed),
              usedBytes: Number(row.usedBytes),
            })),
          ),
        }
      : {}),
  });
}

/**
 * Authors and proves a `capability-js-v1` program through a bounded sample tuning loop followed by
 * one unretried held-out verification pass that stops at the first held-out failure. Snapshots
 * and freezes all task, photo, and expected-answer inputs at entry and executes through the single
 * shared `runAndScore` path.
 */
export async function authorCapability(
  input: AuthorCapabilityInput,
): Promise<CapabilityAuthoringResult> {
  // Snapshot task, limits, photos, and expected answers synchronously at entry BEFORE any await.
  const loopOpts = resolveAuthoringLoopOptions(input?.limits);
  const frozenTaskRes = freezeCapabilityTask(input?.task, {
    requireSentence: true,
    runtimeLimits: input?.limits,
  });

  const fallbackKind: CapabilityTaskKind = input?.task?.kind === 'measure' || input?.task?.kind === 'verdict'
    ? input.task.kind
    : 'mask';

  if (!frozenTaskRes.ok) {
    return buildResult({
      status: 'refused',
      taskDigest: EMPTY_REFUSED_TASK_DIGEST,
      taskKind: fallbackKind,
      outputKind: fallbackKind === 'measure' ? 'measurement' : fallbackKind === 'verdict' ? 'verdict' : 'exclusion-mask',
      inputKind: input?.task?.useSetSummary === true ? 'photo-and-set-summary' : 'photo-rgba8',
      stage: fallbackKind === 'mask' ? 'pre-subject' : 'pre-check',
      ...(fallbackKind === 'mask' ? { maskMustStayNearCover: false, negativesMustBeEmpty: false } : {}),
      thresholdPolicyName: null,
      limits: DEFAULT_CAPABILITY_EXECUTION_LIMITS,
      source: '',
      setSummaryDigest: null,
      attemptsUsed: 0,
      distinctHeldOut: 0,
      samplePhotoDigests: [],
      heldOutPhotoDigests: [],
      sampleRecords: [],
      heldOutRecords: [],
      attempts: [],
      refusalReason: frozenTaskRes.reason,
    });
  }

  const frozenTask = frozenTaskRes.task;
  const defaultInputKind: CapabilityInputKind = frozenTask.useSetSummary === true
    ? 'photo-and-set-summary'
    : 'photo-rgba8';
  const thresholdPolicyName = frozenTask.thresholdPolicy?.policyName ?? null;
  const maskThresholds = frozenTask.thresholdPolicy?.thresholds;

  const earlyOutcome = (
    status: 'refused' | 'not-proven',
    reason: string,
    extra?: {
      readonly taskDigest?: string;
      readonly distinctHeldOut?: number;
      readonly samplePhotoDigests?: readonly string[];
      readonly heldOutPhotoDigests?: readonly string[];
    },
  ): CapabilityAuthoringResult => buildResult({
    status,
    taskDigest: extra?.taskDigest ?? EMPTY_REFUSED_TASK_DIGEST,
    taskKind: frozenTask.kind,
    outputKind: frozenTask.outputKind,
    inputKind: defaultInputKind,
    stage: frozenTask.stage,
    regionBound: frozenTask.regionBound,
    maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
    negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
    boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
      ? 'non-background-ink'
      : undefined,
    measurementSpec: frozenTask.measurementSpec,
    thresholdPolicyName,
    maskThresholds,
    limits: frozenTask.limits,
    source: '',
    setSummaryDigest: null,
    attemptsUsed: 0,
    distinctHeldOut: extra?.distinctHeldOut ?? 0,
    samplePhotoDigests: extra?.samplePhotoDigests ?? [],
    heldOutPhotoDigests: extra?.heldOutPhotoDigests ?? [],
    sampleRecords: [],
    heldOutRecords: [],
    attempts: [],
    refusalReason: reason,
  });

  if (loopOpts.error !== null) return earlyOutcome('refused', loopOpts.error);

  const frozenSplitRes = freezeCapabilityPhotoSplit(input.samples, input.heldOut, frozenTask);
  if (!frozenSplitRes.ok) {
    return earlyOutcome(frozenSplitRes.statusForAuthoring, frozenSplitRes.reason, frozenSplitRes.partial);
  }
  const frozenPhotos = frozenSplitRes.split;

  const openSandbox: CapabilitySandboxFactory | null = input.openSandbox
    ?? (typeof document !== 'undefined' ? (def) => openBrowserCapabilitySandbox(def) : null);
  if (!openSandbox) {
    return earlyOutcome('refused', 'sandbox-unavailable', {
      taskDigest: frozenPhotos.taskDigest,
      distinctHeldOut: frozenPhotos.distinctHeldOut,
      samplePhotoDigests: frozenPhotos.samplePhotoDigests,
      heldOutPhotoDigests: frozenPhotos.heldOutPhotoDigests,
    });
  }

  // Project sample summaries strictly from frozen private copies (never pass caller objects through).
  const sampleSummaries: readonly CapabilitySampleSummary[] = Object.freeze(
    frozenPhotos.samples.map((s) => Object.freeze({
      photoId: String(s.photo.id),
      width: Number(s.photo.width),
      height: Number(s.photo.height),
      expected: summarizeExpectedAnswer(s.expected, s.photo.width, s.photo.height),
    })),
  );

  // Precompute sample thumbnails ONLY when explicitly opted in; held-out pixels are never touched here.
  const baseSampleThumbnails: readonly CapabilitySampleThumbnail[] | undefined = loopOpts.shareThumbnails
    ? Object.freeze(
        frozenPhotos.samples.map((s) => {
          const thumb = buildSampleThumbnailRgba8(
            s.photo.rgba,
            s.photo.width,
            s.photo.height,
            loopOpts.thumbnailMaxEdge,
          );
          return Object.freeze({
            photoId: String(s.photo.id),
            width: Number(thumb.width),
            height: Number(thumb.height),
            rgba: thumb.rgba,
          });
        }),
      )
    : undefined;

  const attempts: CapabilityAuthoringAttemptRecord[] = [];
  let previousAttempt: CapabilityAttemptFeedback | null = null;
  let lastSource = '';
  let lastSetReducerSource: string | undefined;
  let lastInputKind: CapabilityInputKind = defaultInputKind;
  let lastSetSummaryDigest: string | null = null;
  let lastSampleRecords: readonly CapabilityProofPhotoRecord[] = [];
  let anyCleanSampleRun = false;
  let lastRefusalReason: string | null = null;

  const recordAttempt = (rec: CapabilityAuthoringAttemptRecord): void => {
    const frozen = Object.freeze(rec);
    attempts.push(frozen);
    input.onAttempt?.(frozen);
  };

  for (let attempt = 1; attempt <= loopOpts.maxAttempts; attempt += 1) {
    const requestThumbnails = baseSampleThumbnails
      ? Object.freeze(
          baseSampleThumbnails.map((t) => Object.freeze({
            photoId: String(t.photoId),
            width: Number(t.width),
            height: Number(t.height),
            rgba: copyByteInput(t.rgba) ?? new Uint8Array(0),
          })),
        )
      : undefined;

    const projectedTask = Object.freeze({
      kind: frozenTask.kind,
      sentence: String(frozenTask.sentence),
      outputKind: frozenTask.outputKind,
      useSetSummary: Boolean(frozenTask.useSetSummary === true),
      ...(frozenTask.regionBound !== undefined
        ? {
            regionBound: Object.freeze({
              scope: frozenTask.regionBound.scope,
              maxChangedFraction: Number(frozenTask.regionBound.maxChangedFraction),
            }),
          }
        : {}),
      ...(frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
        ? { boxTargetMode: 'non-background-ink' as const }
        : {}),
      ...(frozenTask.measurementSpec !== undefined
        ? {
            measurementSpec: Object.freeze({
              count: Number(frozenTask.measurementSpec.count),
              min: Number(frozenTask.measurementSpec.min),
              max: Number(frozenTask.measurementSpec.max),
            }),
          }
        : {}),
    });

    const request: CapabilityAuthorRequest = Object.freeze({
      attempt: Number(attempt),
      maxAttempts: Number(loopOpts.maxAttempts),
      languageVersion: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      languageReference: String(CAPABILITY_LANGUAGE_REFERENCE),
      task: projectedTask,
      samples: sampleSummaries,
      ...(requestThumbnails !== undefined ? { sampleThumbnails: requestThumbnails } : {}),
      previousAttempt: projectAttemptFeedback(previousAttempt),
    });

    let response: CapabilityAuthorResponse;
    try {
      response = await input.author(request);
    } catch {
      lastRefusalReason = 'author-threw';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'run',
          line: 1,
          message: 'Author failed to return a candidate program.',
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'author-threw',
        samplesPassed: 0,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    const rawSource = response && typeof response === 'object' && typeof response.source === 'string'
      ? response.source.trim()
      : '';
    const rawReducer = response && typeof response === 'object' && typeof response.setReducerSource === 'string'
      && response.setReducerSource.trim().length > 0
      ? response.setReducerSource.trim()
      : undefined;

    const runOutcome = await runAndScore(
      frozenTask,
      {
        source: rawSource,
        ...(rawReducer !== undefined ? { setReducerSource: rawReducer } : {}),
      },
      frozenPhotos,
      { openSandbox, runHeldOut: 'after-samples-pass-stop-on-first-failure' },
    );

    if (rawSource.length > 0) {
      lastSource = rawSource;
      lastSetReducerSource = rawReducer;
      lastInputKind = runOutcome.inputKind;
    }

    if (runOutcome.outcome === 'compile-error') {
      lastRefusalReason = runOutcome.reason;
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: runOutcome.compileError,
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: runOutcome.reason.startsWith('compile-error:')
          ? `compile-error (${runOutcome.compileError.unit} line ${runOutcome.compileError.line}): ${runOutcome.compileError.message}`
          : runOutcome.reason,
        samplesPassed: 0,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    if (runOutcome.outcome === 'sandbox-open-failed') {
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'sandbox-open-failed',
        samplesPassed: 0,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      return buildResult({
        status: 'refused',
        taskDigest: frozenPhotos.taskDigest,
        taskKind: frozenTask.kind,
        outputKind: frozenTask.outputKind,
        inputKind: runOutcome.inputKind,
        stage: frozenTask.stage,
        regionBound: frozenTask.regionBound,
        maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
        negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
        boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
          ? 'non-background-ink'
          : undefined,
        measurementSpec: frozenTask.measurementSpec,
        thresholdPolicyName,
        maskThresholds,
        limits: frozenTask.limits,
        source: rawSource,
        setReducerSource: rawReducer,
        setSummaryDigest: null,
        attemptsUsed: attempt,
        distinctHeldOut: frozenPhotos.distinctHeldOut,
        samplePhotoDigests: frozenPhotos.samplePhotoDigests,
        heldOutPhotoDigests: frozenPhotos.heldOutPhotoDigests,
        sampleRecords: [],
        heldOutRecords: [],
        attempts,
        refusalReason: 'sandbox-open-failed',
      });
    }

    if (runOutcome.outcome === 'reduce-set-error') {
      lastRefusalReason = runOutcome.runtimeError.code;
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'runtime-error',
        runtimeError: runOutcome.runtimeError,
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: `runtime-error (reduceSet): ${runOutcome.runtimeError.code}`,
        samplesPassed: 0,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    if (runOutcome.outcome === 'sample-runtime-error') {
      lastRefusalReason = runOutcome.runtimeError.code;
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'runtime-error',
        runtimeError: runOutcome.runtimeError,
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: `runtime-error (${runOutcome.runtimeError.photoId}): ${runOutcome.runtimeError.code}`,
        samplesPassed: runOutcome.sampleRecords.filter((r) => r.passed).length,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    anyCleanSampleRun = true;
    lastSetSummaryDigest = runOutcome.setSummaryDigest;
    lastSampleRecords = runOutcome.sampleRecords;

    if (runOutcome.outcome === 'held-out-runtime-error') {
      const samplesPassedCount = runOutcome.sampleRecords.filter((r) => r.passed).length;
      const heldOutPassedCount = runOutcome.heldOutRecords.filter((r) => r.passed).length;
      const failureSummary = `held-out-runtime-error (${runOutcome.runtimeError.photoId}): ${runOutcome.runtimeError.code}`;
      recordAttempt({
        attempt,
        outcome: 'held-out-failed',
        reason: failureSummary,
        samplesPassed: samplesPassedCount,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: heldOutPassedCount,
        heldOutTotal: frozenPhotos.heldOut.length,
      });
      return buildResult({
        status: 'not-proven',
        taskDigest: frozenPhotos.taskDigest,
        taskKind: frozenTask.kind,
        outputKind: frozenTask.outputKind,
        inputKind: runOutcome.inputKind,
        stage: frozenTask.stage,
        regionBound: frozenTask.regionBound,
        maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
        negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
        boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
          ? 'non-background-ink'
          : undefined,
        measurementSpec: frozenTask.measurementSpec,
        thresholdPolicyName,
        maskThresholds,
        limits: frozenTask.limits,
        source: rawSource,
        setReducerSource: rawReducer,
        setSummaryDigest: runOutcome.setSummaryDigest,
        attemptsUsed: attempt,
        distinctHeldOut: frozenPhotos.distinctHeldOut,
        samplePhotoDigests: frozenPhotos.samplePhotoDigests,
        heldOutPhotoDigests: frozenPhotos.heldOutPhotoDigests,
        sampleRecords: runOutcome.sampleRecords,
        heldOutRecords: runOutcome.heldOutRecords,
        attempts,
        refusalReason: failureSummary,
      });
    }

    const samplesPassedCount = runOutcome.sampleRecords.filter((r) => r.passed).length;
    if (!runOutcome.allSamplesPassed) {
      const feedbackRows: CapabilitySampleFeedbackRow[] = runOutcome.sampleRecords.map((r) =>
        Object.freeze({
          photoId: r.photoId,
          passed: r.passed,
          score: r.score,
          fuelUsed: r.fuelUsed,
          usedBytes: r.usedBytes,
        }),
      );
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'score-failed',
        sampleScores: Object.freeze(feedbackRows),
      });
      recordAttempt({
        attempt,
        outcome: 'sample-failed',
        reason: `samples passed ${samplesPassedCount}/${frozenPhotos.samples.length}`,
        samplesPassed: samplesPassedCount,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    const heldOutPassedCount = runOutcome.heldOutRecords.filter((r) => r.passed).length;
    if (runOutcome.allHeldOutPassed) {
      recordAttempt({
        attempt,
        outcome: 'proven',
        reason: `samples ${samplesPassedCount}/${frozenPhotos.samples.length}, held-out ${heldOutPassedCount}/${frozenPhotos.heldOut.length}`,
        samplesPassed: samplesPassedCount,
        samplesTotal: frozenPhotos.samples.length,
        heldOutPassed: heldOutPassedCount,
        heldOutTotal: frozenPhotos.heldOut.length,
      });
      return buildResult({
        status: 'proven',
        capabilityId: frozenTask.capabilityId,
        name: frozenTask.name,
        sentence: frozenTask.sentence,
        taskDigest: frozenPhotos.taskDigest,
        taskKind: frozenTask.kind,
        outputKind: frozenTask.outputKind,
        inputKind: runOutcome.inputKind,
        stage: frozenTask.stage,
        regionBound: frozenTask.regionBound,
        maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
        negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
        boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
          ? 'non-background-ink'
          : undefined,
        measurementSpec: frozenTask.measurementSpec,
        thresholdPolicyName,
        maskThresholds,
        limits: frozenTask.limits,
        source: rawSource,
        setReducerSource: rawReducer,
        setSummaryDigest: runOutcome.setSummaryDigest,
        attemptsUsed: attempt,
        distinctHeldOut: frozenPhotos.distinctHeldOut,
        samplePhotoDigests: frozenPhotos.samplePhotoDigests,
        heldOutPhotoDigests: frozenPhotos.heldOutPhotoDigests,
        sampleRecords: runOutcome.sampleRecords,
        heldOutRecords: runOutcome.heldOutRecords,
        attempts,
        refusalReason: null,
      });
    }

    // Held-out failure terminates immediately as not-proven (no further held-out runs, no retry).
    const failureSummary = `held-out passed ${heldOutPassedCount}/${frozenPhotos.heldOut.length}`;
    recordAttempt({
      attempt,
      outcome: 'held-out-failed',
      reason: failureSummary,
      samplesPassed: samplesPassedCount,
      samplesTotal: frozenPhotos.samples.length,
      heldOutPassed: heldOutPassedCount,
      heldOutTotal: frozenPhotos.heldOut.length,
    });
    return buildResult({
      status: 'not-proven',
      taskDigest: frozenPhotos.taskDigest,
      taskKind: frozenTask.kind,
      outputKind: frozenTask.outputKind,
      inputKind: runOutcome.inputKind,
      stage: frozenTask.stage,
      regionBound: frozenTask.regionBound,
      maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
      negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
      boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
        ? 'non-background-ink'
        : undefined,
      measurementSpec: frozenTask.measurementSpec,
      thresholdPolicyName,
      maskThresholds,
      limits: frozenTask.limits,
      source: rawSource,
      setReducerSource: rawReducer,
      setSummaryDigest: runOutcome.setSummaryDigest,
      attemptsUsed: attempt,
      distinctHeldOut: frozenPhotos.distinctHeldOut,
      samplePhotoDigests: frozenPhotos.samplePhotoDigests,
      heldOutPhotoDigests: frozenPhotos.heldOutPhotoDigests,
      sampleRecords: runOutcome.sampleRecords,
      heldOutRecords: runOutcome.heldOutRecords,
      attempts,
      refusalReason: failureSummary,
    });
  }

  return buildResult({
    status: anyCleanSampleRun ? 'not-proven' : 'refused',
    taskDigest: frozenPhotos.taskDigest,
    taskKind: frozenTask.kind,
    outputKind: frozenTask.outputKind,
    inputKind: lastInputKind,
    stage: frozenTask.stage,
    regionBound: frozenTask.regionBound,
    maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
    negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
    boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
      ? 'non-background-ink'
      : undefined,
    measurementSpec: frozenTask.measurementSpec,
    thresholdPolicyName,
    maskThresholds,
    limits: frozenTask.limits,
    source: lastSource,
    setReducerSource: lastSetReducerSource,
    setSummaryDigest: lastSetSummaryDigest,
    attemptsUsed: loopOpts.maxAttempts,
    distinctHeldOut: frozenPhotos.distinctHeldOut,
    samplePhotoDigests: frozenPhotos.samplePhotoDigests,
    heldOutPhotoDigests: frozenPhotos.heldOutPhotoDigests,
    sampleRecords: lastSampleRecords,
    heldOutRecords: [],
    attempts,
    refusalReason: anyCleanSampleRun
      ? 'max-attempts-exhausted'
      : (lastRefusalReason ?? 'all-attempts-refused'),
  });
}
