/**
 * Device-local authoring loop for `project-capability-v1`.
 *
 * `authorCapability` drives an injectable model/scripted `author` callback through a bounded
 * compile → sandbox → score → feedback loop on sample photos, followed by a single unretried
 * verification pass on held-out photos that stops at the first held-out failure. Held-out photos,
 * digests, and scores never enter any author request; request metadata is projected field-by-field
 * onto fresh plain objects; and sample pixel thumbnails are omitted unless `limits.shareThumbnails`
 * is explicitly true.
 *
 * Fail direction: invalid task/sample/held-out inputs, looser-than-default thresholds without an
 * explicit named policy, cross-split photo digest overlap, fewer than 3 held-out or distinct
 * held-out photos, missing held-out positives/negatives, or sandbox open failures return `refused`
 * (or `not-proven` when no distinct held-out positive exists) without rejecting; compile policy
 * errors, fuel exhaustion, timeouts, memory limits, and malformed or wrong-size outputs fail the
 * attempt without ever counting as a pass; any held-out failure stops immediately as `not-proven`
 * with no further held-out execution and no retry.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityProof.ts` serializes, parses, and
 * re-verifies the resulting saved capability and deterministic proof bytes.
 */
import { openBrowserCapabilitySandbox } from './capabilityBrowserSandbox';
import {
  ALLOWED_DOT_PROPERTIES,
  ALLOWED_KEYWORDS,
  CapabilityCompileError,
  compileCapabilityUnit,
  MAX_CAPABILITY_AST_DEPTH,
} from './capabilityCompiler';
import {
  buildSandboxCapabilityDefinition,
  buildSavedCapability,
  CAPABILITY_PROOF_SCHEMA,
  CAPABILITY_RUNTIME_DIGEST,
  CAPABILITY_SET_REDUCTION_EDGE,
  CAPABILITY_TASK_DIGEST_DOMAIN,
  computeCapabilityOutputDigest,
  computeCapabilityPhotoDigest,
  computeCapabilitySetSummaryDigest,
  computeCapabilityTaskDigest,
  containsCredentialShapedString,
  encodeCapabilityProofBytes,
  finalizeCapabilityProof,
  MAX_PROOF_ATTEMPTS,
  MAX_PROOF_PHOTOS_PER_SPLIT,
  type CapabilityAuthoringStatus,
  type CapabilityNamedPhoto,
  type CapabilityProof,
  type CapabilityProofPhotoRecord,
  type CapabilitySandboxFactory,
  type CapabilitySandboxSession,
  type CapabilityTaskKind,
  type SavedCapability,
} from './capabilityProof';
import {
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_SANDBOX_ERROR_MESSAGES,
  CAPABILITY_STD_REVISION,
  CAPABILITY_VERDICT_REASONS,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  computeCapabilitySourceDigest,
  sha256Utf8Sync,
  utf8ByteLength,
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
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  computePhotoGrayscaleThumbnail96,
  isNearDuplicatePhoto96,
  projectMeasurementSpec,
  projectRegionBound,
  resampleRgba8Deterministic,
  resolveMaskThresholdPolicy,
  scoreValidatedResult,
  summarizeExpectedAnswer,
  validateExpectedAnswer,
  type CapabilityExpectedAnswer,
  type CapabilityExpectedSummary,
  type CapabilityMaskThresholds,
  type CapabilityPhotoScore,
  type CapabilityThresholdPolicy,
  type ResolvedMaskThresholdPolicy,
} from './capabilityScoring';
import { CAPABILITY_STD_MEMBER_NAMES } from './capabilityStd';

export const DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS = 4;
export const DEFAULT_CAPABILITY_AUTHORING_THUMBNAIL_MAX_EDGE = 256;
export const DEFAULT_CAPABILITY_AUTHORING_LIMITS: CapabilityLimits = Object.freeze({
  maxCodeBytes: CAPABILITY_HARD_CEILINGS.maxCodeBytes,
  maxMemoryBytes: 32 * 1024 * 1024,
  maxFuel: 45_000_000,
  maxMilliseconds: 500,
});

const EMPTY_REFUSED_TASK_DIGEST = sha256Utf8Sync('refused-invalid-task', CAPABILITY_TASK_DIGEST_DOMAIN);

export const CAPABILITY_LANGUAGE_REFERENCE: string = [
  `Language: ${CAPABILITY_RUNTIME_ID} | Std: ${CAPABILITY_STD_REVISION}`,
  'Entrypoints:',
  '  - function run(photo, std, summary): photo has { width, height, rgba } (Uint8Array length width*height*4).',
  '  - Optional two-phase reducer: function reduceSet(rasters, std) -> Uint8Array (<=262144 B); rasters has { count, width: 256, height: 256, rgba }.',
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
  /** For measure tasks: required output slot count and [min, max] value range. */
  readonly measurementSpec?: CapabilityMeasurementSpec;
  /** True to require two-phase `reduceSet`, false to forbid it, undefined to accept either. */
  readonly useSetSummary?: boolean;
  /** Optional stricter-or-equal mask threshold overrides (looser thresholds are refused). */
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  /** Explicit named policy required when loosening any default mask threshold. */
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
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

function roundMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.round(ms * 1_000) / 1_000;
}

function deriveCapabilityId(task: CapabilityAuthoringTask | undefined): string {
  if (task?.capabilityId && /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(task.capabilityId)) {
    return String(task.capabilityId);
  }
  const sentence = typeof task?.sentence === 'string' ? task.sentence : '';
  const kind = task?.kind === 'measure' || task?.kind === 'verdict' ? task.kind : 'mask';
  const slug = sentence
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const base = `cap-${kind}-${slug || 'authored'}`.replace(/-+$/g, '');
  return base.length >= 3 ? base.slice(0, 64) : `cap-${kind}-authored`;
}

function deriveCapabilityName(task: CapabilityAuthoringTask | undefined): string {
  if (
    task?.name
    && typeof task.name === 'string'
    && task.name.trim().length >= 1
    && task.name.trim().length <= 60
    && !/[\u0000-\u001f\u007f]/.test(task.name)
  ) {
    return String(task.name.trim());
  }
  const sentence = typeof task?.sentence === 'string' ? task.sentence : '';
  const clean = sentence.trim().replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 56).trim();
  return clean.length > 0 ? clean : 'Authored Capability';
}

function resolveTaskSpec(task: CapabilityAuthoringTask | undefined): {
  readonly outputKind: CapabilityOutputKind;
  readonly stage: CapabilityStage;
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly thresholdPolicy?: ResolvedMaskThresholdPolicy;
  readonly error: string | null;
} {
  if (!task || typeof task !== 'object') {
    return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'invalid-task' };
  }
  if (task.kind !== 'mask' && task.kind !== 'measure' && task.kind !== 'verdict') {
    return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'invalid-task-kind' };
  }
  if (
    typeof task.sentence !== 'string'
    || task.sentence.trim().length === 0
    || task.sentence.trim().length > 240
    || /[\u0000-\u001f\u007f]/.test(task.sentence)
  ) {
    return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'invalid-task-sentence' };
  }
  if (containsCredentialShapedString(task.sentence)) {
    return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'credential-in-task-sentence' };
  }
  if (task.name && containsCredentialShapedString(task.name)) {
    return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'credential-in-task-name' };
  }
  if (task.capabilityId && containsCredentialShapedString(task.capabilityId)) {
    return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'credential-in-capability-id' };
  }

  if (task.kind === 'mask') {
    const outputKind = task.maskKind ?? 'exclusion-mask';
    if (outputKind !== 'exclusion-mask' && outputKind !== 'subject-mask') {
      return { outputKind: 'exclusion-mask', stage: 'pre-subject', error: 'invalid-mask-kind' };
    }
    const stage: CapabilityStage = outputKind === 'exclusion-mask' ? 'pre-subject' : 'post-subject';
    const regionBound = task.regionBound !== undefined
      ? projectRegionBound(task.regionBound)
      : Object.freeze({
          scope: 'full-frame' as const,
          maxChangedFraction: CAPABILITY_HARD_CEILINGS.maxChangedFraction,
        });
    if (!regionBound) {
      return { outputKind, stage, error: 'invalid-region-bound' };
    }
    const policyRes = resolveMaskThresholdPolicy({
      maskThresholds: task.maskThresholds,
      thresholdPolicy: task.thresholdPolicy,
    });
    if (!policyRes.ok) {
      return { outputKind, stage, regionBound, error: policyRes.reason };
    }
    return {
      outputKind,
      stage,
      regionBound,
      thresholdPolicy: policyRes.policy,
      error: null,
    };
  }

  if (task.maskThresholds !== undefined || task.thresholdPolicy !== undefined) {
    return { outputKind: task.kind === 'measure' ? 'measurement' : 'verdict', stage: 'pre-check', error: 'unexpected-mask-thresholds' };
  }

  if (task.kind === 'measure') {
    const projectedSpec = projectMeasurementSpec(task.measurementSpec);
    if (!projectedSpec) {
      return { outputKind: 'measurement', stage: 'pre-check', error: 'invalid-measurement-spec' };
    }
    return {
      outputKind: 'measurement',
      stage: 'pre-check',
      measurementSpec: projectedSpec,
      error: null,
    };
  }

  return { outputKind: 'verdict', stage: 'pre-check', error: null };
}

function resolveAuthoringLimits(limits?: CapabilityAuthoringLimits): {
  readonly maxAttempts: number;
  readonly shareThumbnails: boolean;
  readonly thumbnailMaxEdge: number;
  readonly sandboxLimits: CapabilityLimits;
  readonly error: string | null;
} {
  const maxAttempts = limits?.maxAttempts ?? DEFAULT_CAPABILITY_AUTHORING_MAX_ATTEMPTS;
  const shareThumbnails = limits?.shareThumbnails === true;
  const thumbnailMaxEdge = limits?.thumbnailMaxEdge ?? DEFAULT_CAPABILITY_AUTHORING_THUMBNAIL_MAX_EDGE;
  const maxCodeBytes = limits?.maxCodeBytes ?? DEFAULT_CAPABILITY_AUTHORING_LIMITS.maxCodeBytes;
  const maxMemoryBytes = limits?.maxMemoryBytes ?? DEFAULT_CAPABILITY_AUTHORING_LIMITS.maxMemoryBytes;
  const maxFuel = limits?.maxFuel ?? DEFAULT_CAPABILITY_AUTHORING_LIMITS.maxFuel;
  const maxMilliseconds = limits?.maxMilliseconds ?? DEFAULT_CAPABILITY_AUTHORING_LIMITS.maxMilliseconds;

  const sandboxLimits: CapabilityLimits = Object.freeze({
    maxCodeBytes,
    maxMemoryBytes,
    maxFuel,
    maxMilliseconds,
  });

  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1 || maxAttempts > MAX_PROOF_ATTEMPTS) {
    return { maxAttempts: 0, shareThumbnails: false, thumbnailMaxEdge: 256, sandboxLimits, error: 'invalid-max-attempts' };
  }
  if (!Number.isSafeInteger(thumbnailMaxEdge) || thumbnailMaxEdge < 16 || thumbnailMaxEdge > 512) {
    return { maxAttempts, shareThumbnails, thumbnailMaxEdge, sandboxLimits, error: 'invalid-thumbnail-max-edge' };
  }
  if (
    !Number.isSafeInteger(maxCodeBytes) || maxCodeBytes < 1 || maxCodeBytes > CAPABILITY_HARD_CEILINGS.maxCodeBytes
    || !Number.isSafeInteger(maxMemoryBytes)
    || maxMemoryBytes < CAPABILITY_HARD_CEILINGS.minMemoryBytes
    || maxMemoryBytes > CAPABILITY_HARD_CEILINGS.maxMemoryBytes
    || !Number.isSafeInteger(maxFuel) || maxFuel < CAPABILITY_HARD_CEILINGS.minFuel || maxFuel > CAPABILITY_HARD_CEILINGS.maxFuel
    || !Number.isSafeInteger(maxMilliseconds)
    || maxMilliseconds < CAPABILITY_HARD_CEILINGS.minMilliseconds
    || maxMilliseconds > CAPABILITY_HARD_CEILINGS.maxMilliseconds
  ) {
    return { maxAttempts, shareThumbnails, thumbnailMaxEdge, sandboxLimits, error: 'invalid-sandbox-limits' };
  }

  return { maxAttempts, shareThumbnails, thumbnailMaxEdge, sandboxLimits, error: null };
}

function validatePhotoSplits(
  samples: readonly CapabilityAuthoringSample[],
  heldOut: readonly CapabilityAuthoringSample[],
  taskKind: CapabilityTaskKind,
  measurementSpec?: CapabilityMeasurementSpec,
): string | null {
  if (!Array.isArray(samples) || samples.length === 0 || samples.length > MAX_PROOF_PHOTOS_PER_SPLIT) {
    return 'invalid-samples-list';
  }
  if (!Array.isArray(heldOut) || heldOut.length === 0 || heldOut.length > MAX_PROOF_PHOTOS_PER_SPLIT) {
    return 'invalid-held-out-list';
  }
  if (heldOut.length < CAPABILITY_MIN_HELD_OUT_PHOTOS) {
    return 'too-few-held-out-photos';
  }
  const seenIds = new Set<string>();
  const validateOne = (entry: CapabilityAuthoringSample, label: string): string | null => {
    if (!entry || !entry.photo || !entry.expected) return `${label}-malformed`;
    const { photo, expected } = entry;
    if (
      typeof photo.id !== 'string'
      || photo.id.trim().length === 0
      || photo.id.length > 200
      || /[\u0000-\u001f\u007f]/.test(photo.id)
      || containsCredentialShapedString(photo.id)
    ) {
      return `${label}-invalid-photo-id`;
    }
    if (seenIds.has(photo.id)) return `duplicate-photo-id:${photo.id}`;
    seenIds.add(photo.id);
    if (
      !Number.isSafeInteger(photo.width)
      || !Number.isSafeInteger(photo.height)
      || photo.width < 1
      || photo.height < 1
      || photo.width > CAPABILITY_HARD_CEILINGS.maxInputDimension
      || photo.height > CAPABILITY_HARD_CEILINGS.maxInputDimension
      || photo.width * photo.height > CAPABILITY_HARD_CEILINGS.maxInputPixels
      || !(photo.rgba instanceof Uint8Array)
      || photo.rgba.byteLength !== photo.width * photo.height * 4
    ) {
      return `${label}-invalid-photo-raster`;
    }
    if (expected.kind !== taskKind) return `${label}-expected-kind-mismatch`;
    const expErr = validateExpectedAnswer(expected, photo.width, photo.height);
    if (expErr !== null) return `${label}-${expErr}`;
    if (expected.kind === 'measure' && measurementSpec && expected.min.length !== measurementSpec.count) {
      return `${label}-measurement-count-mismatch`;
    }
    return null;
  };

  for (let i = 0; i < samples.length; i += 1) {
    const err = validateOne(samples[i]!, `sample[${i}]`);
    if (err !== null) return err;
  }
  for (let i = 0; i < heldOut.length; i += 1) {
    const err = validateOne(heldOut[i]!, `heldOut[${i}]`);
    if (err !== null) return err;
  }

  if (taskKind === 'mask' || taskKind === 'verdict') {
    let heldOutPositives = 0;
    let heldOutNegatives = 0;
    for (let i = 0; i < heldOut.length; i += 1) {
      const polarity = classifyExpectedPolarity(heldOut[i]!.expected);
      if (polarity === 'positive') heldOutPositives += 1;
      else if (polarity === 'negative') heldOutNegatives += 1;
    }
    if (heldOutPositives < 1) return 'held-out-missing-positive';
    if (heldOutNegatives < 1) return 'held-out-missing-negative';
  }

  return null;
}

function toFixedModelRuntimeError(err: unknown): {
  readonly code: CapabilitySandboxErrorCode;
  readonly message: string;
} {
  if (err instanceof CapabilitySandboxError) {
    return err.toModelError();
  }
  const raw = err instanceof Error ? err.message : String(err);
  const code = classifyCapabilityRuntimeError(raw);
  return Object.freeze({
    code,
    message: CAPABILITY_SANDBOX_ERROR_MESSAGES[code],
  });
}

function buildResult(input: {
  readonly status: CapabilityAuthoringStatus;
  readonly capabilityId: string;
  readonly name: string;
  readonly taskDigest: string;
  readonly taskKind: CapabilityTaskKind;
  readonly taskSentence: string;
  readonly outputKind: CapabilityOutputKind;
  readonly inputKind: CapabilityInputKind;
  readonly stage: CapabilityStage;
  readonly regionBound?: CapabilityRegionBound;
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
    taskSentence: input.taskSentence,
    outputKind: input.outputKind,
    inputKind: input.inputKind,
    stage: input.stage,
    ...(input.regionBound !== undefined ? { regionBound: input.regionBound } : {}),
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
        capabilityId: input.capabilityId,
        name: input.name,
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
 * one unretried held-out verification pass that stops at the first held-out failure.
 */
export async function authorCapability(
  input: AuthorCapabilityInput,
): Promise<CapabilityAuthoringResult> {
  const taskSpec = resolveTaskSpec(input?.task);
  const limitsSpec = resolveAuthoringLimits(input?.limits);
  const capabilityId = deriveCapabilityId(input?.task);
  const name = deriveCapabilityName(input?.task);
  const sentence = typeof input?.task?.sentence === 'string' && input.task.sentence.trim().length > 0
    ? String(input.task.sentence.trim().slice(0, 240))
    : 'Invalid capability task.';
  const defaultInputKind: CapabilityInputKind = input?.task?.useSetSummary === true
    ? 'photo-and-set-summary'
    : 'photo-rgba8';
  const taskKind: CapabilityTaskKind = taskSpec.error === 'invalid-task-kind' || taskSpec.error === 'invalid-task'
    ? 'mask'
    : input.task.kind;
  const thresholdPolicyName = taskSpec.thresholdPolicy?.policyName ?? null;
  const maskThresholds = taskSpec.thresholdPolicy?.thresholds;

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
    capabilityId,
    name,
    taskDigest: extra?.taskDigest ?? EMPTY_REFUSED_TASK_DIGEST,
    taskKind,
    taskSentence: sentence,
    outputKind: taskSpec.outputKind,
    inputKind: defaultInputKind,
    stage: taskSpec.stage,
    regionBound: taskSpec.regionBound,
    measurementSpec: taskSpec.measurementSpec,
    thresholdPolicyName,
    maskThresholds,
    limits: limitsSpec.sandboxLimits,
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

  if (taskSpec.error !== null) return earlyOutcome('refused', taskSpec.error);
  if (limitsSpec.error !== null) return earlyOutcome('refused', limitsSpec.error);

  const splitErr = validatePhotoSplits(
    input.samples,
    input.heldOut,
    input.task.kind,
    taskSpec.measurementSpec,
  );
  if (splitErr !== null) return earlyOutcome('refused', splitErr);

  const samplePhotoDigests = input.samples.map((s) => computeCapabilityPhotoDigest(s.photo));
  const heldOutPhotoDigests = input.heldOut.map((h) => computeCapabilityPhotoDigest(h.photo));

  // Samples and held-out must be strictly disjoint by content digest before any author call.
  const sampleDigestSet = new Set<string>(samplePhotoDigests);
  for (let i = 0; i < heldOutPhotoDigests.length; i += 1) {
    if (sampleDigestSet.has(heldOutPhotoDigests[i]!)) {
      return earlyOutcome('refused', 'sample-held-out-digest-overlap');
    }
  }

  // Near-duplicate screen (96 x 96 grayscale correlation >= 0.90 between held-out and any sample).
  const sampleThumbs96 = input.samples.map((s) => computePhotoGrayscaleThumbnail96(s.photo));
  const heldOutLookAlike: boolean[] = [];
  let distinctHeldOut = 0;
  let distinctHeldOutPositives = 0;
  for (let i = 0; i < input.heldOut.length; i += 1) {
    const heldThumb = computePhotoGrayscaleThumbnail96(input.heldOut[i]!.photo);
    let lookAlike = false;
    for (let s = 0; s < sampleThumbs96.length; s += 1) {
      if (isNearDuplicatePhoto96(heldThumb, sampleThumbs96[s]!)) {
        lookAlike = true;
        break;
      }
    }
    heldOutLookAlike.push(lookAlike);
    if (!lookAlike) {
      distinctHeldOut += 1;
      if (classifyExpectedPolarity(input.heldOut[i]!.expected) === 'positive') {
        distinctHeldOutPositives += 1;
      }
    }
  }

  const taskDigest = computeCapabilityTaskDigest({
    taskKind: input.task.kind,
    outputKind: taskSpec.outputKind,
    stage: taskSpec.stage,
    regionBound: taskSpec.regionBound,
    measurementSpec: taskSpec.measurementSpec,
    thresholdPolicyName,
    maskThresholds,
    samples: input.samples.map((s, idx) => ({
      photoDigest: samplePhotoDigests[idx]!,
      width: s.photo.width,
      height: s.photo.height,
      expected: s.expected,
    })),
    heldOut: input.heldOut.map((h, idx) => ({
      photoDigest: heldOutPhotoDigests[idx]!,
      width: h.photo.width,
      height: h.photo.height,
      expected: h.expected,
    })),
  });

  if (distinctHeldOut < CAPABILITY_MIN_HELD_OUT_PHOTOS) {
    return earlyOutcome('refused', 'too-few-distinct-held-out-photos', {
      taskDigest,
      distinctHeldOut,
      samplePhotoDigests,
      heldOutPhotoDigests,
    });
  }

  if ((input.task.kind === 'mask' || input.task.kind === 'verdict') && distinctHeldOutPositives < 1) {
    return earlyOutcome('not-proven', 'too few distinct held-out positives', {
      taskDigest,
      distinctHeldOut,
      samplePhotoDigests,
      heldOutPhotoDigests,
    });
  }

  const openSandbox: CapabilitySandboxFactory | null = input.openSandbox
    ?? (typeof document !== 'undefined' ? (def) => openBrowserCapabilitySandbox(def) : null);
  if (!openSandbox) {
    return earlyOutcome('refused', 'sandbox-unavailable', {
      taskDigest,
      distinctHeldOut,
      samplePhotoDigests,
      heldOutPhotoDigests,
    });
  }

  // Project sample summaries strictly onto declared primitive fields (never pass caller objects through).
  const sampleSummaries: readonly CapabilitySampleSummary[] = Object.freeze(
    input.samples.map((s) => Object.freeze({
      photoId: String(s.photo.id),
      width: Number(s.photo.width),
      height: Number(s.photo.height),
      expected: summarizeExpectedAnswer(s.expected, s.photo.width, s.photo.height),
    })),
  );

  // Precompute sample thumbnails ONLY when explicitly opted in; held-out pixels are never touched here.
  const baseSampleThumbnails: readonly CapabilitySampleThumbnail[] | undefined = limitsSpec.shareThumbnails
    ? Object.freeze(
        input.samples.map((s) => {
          const thumb = buildSampleThumbnailRgba8(
            s.photo.rgba,
            s.photo.width,
            s.photo.height,
            limitsSpec.thumbnailMaxEdge,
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

  let cachedSampleSetRasters: { readonly count: number; readonly width: number; readonly height: number; readonly rgba: Uint8Array } | null = null;
  const getSampleSetRasters = () => {
    if (cachedSampleSetRasters) return cachedSampleSetRasters;
    const edge = CAPABILITY_SET_REDUCTION_EDGE;
    const stacked = new Uint8Array(input.samples.length * edge * edge * 4);
    for (let i = 0; i < input.samples.length; i += 1) {
      const p = input.samples[i]!.photo;
      const small = resampleRgba8Deterministic(p.rgba, p.width, p.height, edge, edge);
      stacked.set(small, i * edge * edge * 4);
    }
    cachedSampleSetRasters = {
      count: input.samples.length,
      width: edge,
      height: edge,
      rgba: stacked,
    };
    return cachedSampleSetRasters;
  };

  const attempts: CapabilityAuthoringAttemptRecord[] = [];
  let previousAttempt: CapabilityAttemptFeedback | null = null;
  let lastSource = '';
  let lastSetReducerSource: string | undefined;
  let lastInputKind: CapabilityInputKind = defaultInputKind;
  let lastSetSummaryDigest: string | null = null;
  let lastSampleRecords: CapabilityProofPhotoRecord[] = [];
  let anyCleanSampleRun = false;
  let lastRefusalReason: string | null = null;

  const recordAttempt = (rec: CapabilityAuthoringAttemptRecord): void => {
    const frozen = Object.freeze(rec);
    attempts.push(frozen);
    input.onAttempt?.(frozen);
  };

  for (let attempt = 1; attempt <= limitsSpec.maxAttempts; attempt += 1) {
    // Provide detached thumbnail copies if opted in; omit the key completely otherwise.
    const requestThumbnails = baseSampleThumbnails
      ? Object.freeze(
          baseSampleThumbnails.map((t) => Object.freeze({
            photoId: String(t.photoId),
            width: Number(t.width),
            height: Number(t.height),
            rgba: t.rgba.slice(),
          })),
        )
      : undefined;

    // Build author request strictly by field-by-field projection onto fresh plain objects.
    const projectedTask = Object.freeze({
      kind: input.task.kind,
      sentence: String(sentence),
      outputKind: taskSpec.outputKind,
      useSetSummary: Boolean(input.task.useSetSummary === true),
      ...(taskSpec.regionBound !== undefined
        ? {
            regionBound: Object.freeze({
              scope: taskSpec.regionBound.scope,
              maxChangedFraction: Number(taskSpec.regionBound.maxChangedFraction),
            }),
          }
        : {}),
      ...(taskSpec.measurementSpec !== undefined
        ? {
            measurementSpec: Object.freeze({
              count: Number(taskSpec.measurementSpec.count),
              min: Number(taskSpec.measurementSpec.min),
              max: Number(taskSpec.measurementSpec.max),
            }),
          }
        : {}),
    });

    const request: CapabilityAuthorRequest = Object.freeze({
      attempt: Number(attempt),
      maxAttempts: Number(limitsSpec.maxAttempts),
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
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    const rawSource = response && typeof response === 'object' && typeof response.source === 'string'
      ? response.source.trim()
      : '';
    const rawReducer = response && typeof response === 'object' && typeof response.setReducerSource === 'string'
      ? response.setReducerSource.trim()
      : undefined;

    if (rawSource.length === 0) {
      lastRefusalReason = 'empty-source';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'run',
          line: 1,
          message: 'Candidate source must be a non-empty capability-js-v1 function.',
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'empty-source',
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    if (containsCredentialShapedString(rawSource) || (rawReducer !== undefined && containsCredentialShapedString(rawReducer))) {
      lastRefusalReason = 'credential-in-source';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'run',
          line: 1,
          message: 'Capability source cannot contain credential-shaped strings.',
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'credential-in-source',
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    if (input.task.useSetSummary === true && (!rawReducer || rawReducer.length === 0)) {
      lastRefusalReason = 'missing-set-reducer';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'reduceSet',
          line: 1,
          message: 'Task requires a reduceSet(rasters, std) function.',
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'missing-set-reducer',
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    if (input.task.useSetSummary === false && rawReducer !== undefined && rawReducer.length > 0) {
      lastRefusalReason = 'unexpected-set-reducer';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'reduceSet',
          line: 1,
          message: 'Task does not allow a set reducer.',
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'unexpected-set-reducer',
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    const activeReducer = rawReducer && rawReducer.length > 0 ? rawReducer : undefined;
    const activeInputKind: CapabilityInputKind = activeReducer !== undefined
      ? 'photo-and-set-summary'
      : 'photo-rgba8';

    lastSource = rawSource;
    lastSetReducerSource = activeReducer;
    lastInputKind = activeInputKind;

    const totalCodeBytes = utf8ByteLength(rawSource) + (activeReducer ? utf8ByteLength(activeReducer) : 0);
    if (totalCodeBytes > limitsSpec.sandboxLimits.maxCodeBytes) {
      lastRefusalReason = 'code-size-exceeded';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'run',
          line: 1,
          message: `Program byte length (${totalCodeBytes}) exceeds maxCodeBytes (${limitsSpec.sandboxLimits.maxCodeBytes}).`,
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: `compile-error: code size ${totalCodeBytes} > ${limitsSpec.sandboxLimits.maxCodeBytes}`,
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    // Compile strictly with the existing compiler before opening any sandbox.
    let compileFailed: { unit: 'run' | 'reduceSet'; line: number; message: string } | null = null;
    try {
      const runUnit = compileCapabilityUnit(rawSource, 'run', 0);
      if (activeReducer !== undefined) {
        try {
          compileCapabilityUnit(activeReducer, 'reduceSet', runUnit.nextVarIndex);
        } catch (err) {
          compileFailed = err instanceof CapabilityCompileError
            ? { unit: 'reduceSet', line: err.line, message: err.message }
            : { unit: 'reduceSet', line: 1, message: 'Set reducer failed to compile.' };
        }
      }
    } catch (err) {
      compileFailed = err instanceof CapabilityCompileError
        ? { unit: 'run', line: err.line, message: err.message }
        : { unit: 'run', line: 1, message: 'Capability function failed to compile.' };
    }

    if (compileFailed !== null) {
      lastRefusalReason = `compile-error:${compileFailed.unit}:line-${compileFailed.line}`;
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze(compileFailed),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: `compile-error (${compileFailed.unit} line ${compileFailed.line}): ${compileFailed.message}`,
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    let def;
    try {
      def = buildSandboxCapabilityDefinition({
        capabilityId,
        name,
        description: sentence,
        stage: taskSpec.stage,
        inputKind: activeInputKind,
        outputKind: taskSpec.outputKind,
        regionBound: taskSpec.regionBound,
        measurementSpec: taskSpec.measurementSpec,
        limits: limitsSpec.sandboxLimits,
        source: rawSource,
        setReducerSource: activeReducer,
      });
    } catch {
      lastRefusalReason = 'invalid-capability-definition';
      previousAttempt = Object.freeze({
        attempt,
        outcome: 'compile-error',
        compileError: Object.freeze({
          unit: 'run',
          line: 1,
          message: 'Candidate capability failed definition validation.',
        }),
      });
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'invalid-capability-definition',
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      continue;
    }

    let session: CapabilitySandboxSession;
    try {
      session = await openSandbox(def);
    } catch {
      recordAttempt({
        attempt,
        outcome: 'refused',
        reason: 'sandbox-open-failed',
        samplesPassed: 0,
        samplesTotal: input.samples.length,
        heldOutPassed: null,
        heldOutTotal: null,
      });
      return buildResult({
        status: 'refused',
        capabilityId,
        name,
        taskDigest,
        taskKind: input.task.kind,
        taskSentence: sentence,
        outputKind: taskSpec.outputKind,
        inputKind: activeInputKind,
        stage: taskSpec.stage,
        regionBound: taskSpec.regionBound,
        measurementSpec: taskSpec.measurementSpec,
        thresholdPolicyName,
        maskThresholds,
        limits: limitsSpec.sandboxLimits,
        source: rawSource,
        setReducerSource: activeReducer,
        setSummaryDigest: null,
        attemptsUsed: attempt,
        distinctHeldOut,
        samplePhotoDigests,
        heldOutPhotoDigests,
        sampleRecords: [],
        heldOutRecords: [],
        attempts,
        refusalReason: 'sandbox-open-failed',
      });
    }

    try {
      let summaryBytes: Uint8Array | undefined;
      let summaryDigest: string | null = null;
      if (activeInputKind === 'photo-and-set-summary') {
        try {
          const reduced = await session.reduceSet(getSampleSetRasters());
          summaryBytes = reduced.summary;
          summaryDigest = computeCapabilitySetSummaryDigest(summaryBytes);
        } catch (err) {
          const modelErr = toFixedModelRuntimeError(err);
          lastRefusalReason = modelErr.code;
          previousAttempt = Object.freeze({
            attempt,
            outcome: 'runtime-error',
            runtimeError: Object.freeze({
              code: modelErr.code,
              message: modelErr.message,
            }),
          });
          recordAttempt({
            attempt,
            outcome: 'refused',
            reason: `runtime-error (reduceSet): ${modelErr.code}`,
            samplesPassed: 0,
            samplesTotal: input.samples.length,
            heldOutPassed: null,
            heldOutTotal: null,
          });
          continue;
        }
      }

      const sampleRecords: CapabilityProofPhotoRecord[] = [];
      const feedbackRows: CapabilitySampleFeedbackRow[] = [];
      let sampleRuntimeErr: { readonly photoId: string; readonly code: CapabilitySandboxErrorCode; readonly message: string } | null = null;

      for (let i = 0; i < input.samples.length; i += 1) {
        const sample = input.samples[i]!;
        const photoDigest = samplePhotoDigests[i]!;
        try {
          const exec = await session.executePhoto(sample.photo, summaryBytes);
          const score = scoreValidatedResult(
            exec.result,
            sample.photo.width,
            sample.photo.height,
            sample.expected,
            taskSpec.thresholdPolicy,
          );
          const fuelUsed = Math.max(0, limitsSpec.sandboxLimits.maxFuel - exec.fuelRemaining);
          const outputDigest = computeCapabilityOutputDigest(exec.result);
          const record: CapabilityProofPhotoRecord = Object.freeze({
            photoId: String(sample.photo.id),
            photoDigest,
            width: sample.photo.width,
            height: sample.photo.height,
            passed: score.passed,
            score,
            fuelUsed,
            usedBytes: exec.usedBytes,
            outputDigest,
            timeMs: roundMs(exec.elapsedMs),
          });
          sampleRecords.push(record);
          feedbackRows.push(Object.freeze({
            photoId: String(sample.photo.id),
            passed: score.passed,
            score,
            fuelUsed,
            usedBytes: exec.usedBytes,
          }));
        } catch (err) {
          const modelErr = toFixedModelRuntimeError(err);
          sampleRuntimeErr = Object.freeze({
            photoId: String(sample.photo.id),
            code: modelErr.code,
            message: modelErr.message,
          });
          break;
        }
      }

      if (sampleRuntimeErr !== null) {
        lastRefusalReason = sampleRuntimeErr.code;
        previousAttempt = Object.freeze({
          attempt,
          outcome: 'runtime-error',
          runtimeError: sampleRuntimeErr,
        });
        recordAttempt({
          attempt,
          outcome: 'refused',
          reason: `runtime-error (${sampleRuntimeErr.photoId}): ${sampleRuntimeErr.code}`,
          samplesPassed: sampleRecords.filter((r) => r.passed).length,
          samplesTotal: input.samples.length,
          heldOutPassed: null,
          heldOutTotal: null,
        });
        continue;
      }

      anyCleanSampleRun = true;
      lastSetSummaryDigest = summaryDigest;
      lastSampleRecords = sampleRecords;

      const samplesPassedCount = sampleRecords.filter((r) => r.passed).length;
      if (samplesPassedCount < input.samples.length) {
        previousAttempt = Object.freeze({
          attempt,
          outcome: 'score-failed',
          sampleScores: Object.freeze(feedbackRows),
        });
        recordAttempt({
          attempt,
          outcome: 'sample-failed',
          reason: `samples passed ${samplesPassedCount}/${input.samples.length}`,
          samplesPassed: samplesPassedCount,
          samplesTotal: input.samples.length,
          heldOutPassed: null,
          heldOutTotal: null,
        });
        continue;
      }

      // Every sample met the pass bar: run ONCE on the held-out photos, stopping at the FIRST failure.
      const heldOutRecords: CapabilityProofPhotoRecord[] = [];
      let heldOutErrorReason: string | null = null;

      for (let i = 0; i < input.heldOut.length; i += 1) {
        const held = input.heldOut[i]!;
        const photoDigest = heldOutPhotoDigests[i]!;
        const lookAlike = heldOutLookAlike[i]!;
        try {
          const exec = await session.executePhoto(held.photo, summaryBytes);
          const score = scoreValidatedResult(
            exec.result,
            held.photo.width,
            held.photo.height,
            held.expected,
            taskSpec.thresholdPolicy,
          );
          const fuelUsed = Math.max(0, limitsSpec.sandboxLimits.maxFuel - exec.fuelRemaining);
          const outputDigest = computeCapabilityOutputDigest(exec.result);
          heldOutRecords.push(Object.freeze({
            photoId: String(held.photo.id),
            photoDigest,
            width: held.photo.width,
            height: held.photo.height,
            passed: score.passed,
            score,
            fuelUsed,
            usedBytes: exec.usedBytes,
            outputDigest,
            lookAlike,
            timeMs: roundMs(exec.elapsedMs),
          }));
          if (!score.passed) {
            break;
          }
        } catch (err) {
          const modelErr = toFixedModelRuntimeError(err);
          heldOutErrorReason = `held-out-runtime-error (${held.photo.id}): ${modelErr.code}`;
          break;
        }
      }

      const heldOutPassedCount = heldOutRecords.filter((r) => r.passed).length;
      const allHeldOutPassed = heldOutErrorReason === null
        && heldOutRecords.length === input.heldOut.length
        && heldOutPassedCount === input.heldOut.length;

      if (allHeldOutPassed) {
        recordAttempt({
          attempt,
          outcome: 'proven',
          reason: `samples ${samplesPassedCount}/${input.samples.length}, held-out ${heldOutPassedCount}/${input.heldOut.length}`,
          samplesPassed: samplesPassedCount,
          samplesTotal: input.samples.length,
          heldOutPassed: heldOutPassedCount,
          heldOutTotal: input.heldOut.length,
        });
        return buildResult({
          status: 'proven',
          capabilityId,
          name,
          taskDigest,
          taskKind: input.task.kind,
          taskSentence: sentence,
          outputKind: taskSpec.outputKind,
          inputKind: activeInputKind,
          stage: taskSpec.stage,
          regionBound: taskSpec.regionBound,
          measurementSpec: taskSpec.measurementSpec,
          thresholdPolicyName,
          maskThresholds,
          limits: limitsSpec.sandboxLimits,
          source: rawSource,
          setReducerSource: activeReducer,
          setSummaryDigest: summaryDigest,
          attemptsUsed: attempt,
          distinctHeldOut,
          samplePhotoDigests,
          heldOutPhotoDigests,
          sampleRecords,
          heldOutRecords,
          attempts,
          refusalReason: null,
        });
      }

      // Held-out failure terminates immediately as not-proven (no further held-out runs, no retry).
      const failureSummary = heldOutErrorReason
        ?? `held-out passed ${heldOutPassedCount}/${input.heldOut.length}`;
      recordAttempt({
        attempt,
        outcome: 'held-out-failed',
        reason: failureSummary,
        samplesPassed: samplesPassedCount,
        samplesTotal: input.samples.length,
        heldOutPassed: heldOutPassedCount,
        heldOutTotal: input.heldOut.length,
      });
      return buildResult({
        status: 'not-proven',
        capabilityId,
        name,
        taskDigest,
        taskKind: input.task.kind,
        taskSentence: sentence,
        outputKind: taskSpec.outputKind,
        inputKind: activeInputKind,
        stage: taskSpec.stage,
        regionBound: taskSpec.regionBound,
        measurementSpec: taskSpec.measurementSpec,
        thresholdPolicyName,
        maskThresholds,
        limits: limitsSpec.sandboxLimits,
        source: rawSource,
        setReducerSource: activeReducer,
        setSummaryDigest: summaryDigest,
        attemptsUsed: attempt,
        distinctHeldOut,
        samplePhotoDigests,
        heldOutPhotoDigests,
        sampleRecords,
        heldOutRecords,
        attempts,
        refusalReason: failureSummary,
      });
    } finally {
      try {
        await session.close();
      } catch {
        // Never allow sandbox teardown errors to reject authoring.
      }
    }
  }

  return buildResult({
    status: anyCleanSampleRun ? 'not-proven' : 'refused',
    capabilityId,
    name,
    taskDigest,
    taskKind: input.task.kind,
    taskSentence: sentence,
    outputKind: taskSpec.outputKind,
    inputKind: lastInputKind,
    stage: taskSpec.stage,
    regionBound: taskSpec.regionBound,
    measurementSpec: taskSpec.measurementSpec,
    thresholdPolicyName,
    maskThresholds,
    limits: limitsSpec.sandboxLimits,
    source: lastSource,
    setReducerSource: lastSetReducerSource,
    setSummaryDigest: lastSetSummaryDigest,
    attemptsUsed: limitsSpec.maxAttempts,
    distinctHeldOut,
    samplePhotoDigests,
    heldOutPhotoDigests,
    sampleRecords: lastSampleRecords,
    heldOutRecords: [],
    attempts,
    refusalReason: anyCleanSampleRun
      ? 'max-attempts-exhausted'
      : (lastRefusalReason ?? 'all-attempts-refused'),
  });
}
