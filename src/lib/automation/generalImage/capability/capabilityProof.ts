/**
 * Saved capability artifacts, deterministic proof and task digests, strict untrusted parsing, and
 * re-execution proof verification for `project-capability-v1`.
 *
 * A saved capability pairs source code (`source` and optional `setReducerSource`) with its
 * deterministic `CapabilityProof` (language version, source-file-backed `runtimeDigest`,
 * `taskDigest` binding the task kind, effective threshold policy, and every photo's expected
 * answer, sample and held-out photo digests, `distinctHeldOut`, per-photo scores and `lookAlike`
 * flags, attempts used, fuel, and optional wall-clock time).
 *
 * `parseSavedCapabilityJson` checks raw string length before UTF-8 encoding or parsing, rejects
 * duplicate JSON keys (including escaped keys) at every depth, refuses unknown keys, credential-
 * shaped strings, digest mismatches, cross-split photo overlap, looser-than-default thresholds
 * without a named policy, and any `proven` status whose rows are incomplete or failed (status is
 * derived from rows, never trusted).
 *
 * `verifyCapabilityProof` requires the task with expected answers for every sample and held-out
 * photo, checks the threshold policy, task digest, disjoint splits, distinct held-out count,
 * runtime digest, source digest, proof digest, compilation, and sandbox re-execution, returning
 * `stale` on any mismatch or sandbox failure without rejecting.
 *
 * Fail direction: any structural error, duplicate JSON key, credential string, missing expected
 * answers, digest mismatch, threshold-policy violation, compile failure, sandbox open/execution
 * failure, or score mismatch returns `null` from parsers and `{ status: 'stale', valid: false }`
 * from verification.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` produces saved proofs;
 * `capabilityRuntimeManifest.ts` holds the runtime source-file byte digests.
 */
import { canonicalStableJson, type CanonicalJsonBudget } from '@/lib/automation/core/canonicalJson';
import { readDenseDataArray, readExactDataRecord } from '@/lib/automation/core/exactData';
import { hasPortableCredentialOrToken } from '@/lib/automation/core/planningGoalSafety';

import {
  openBrowserCapabilitySandbox,
  type CapabilityExecutionMetrics,
  type CapabilityPhotoInput,
  type CapabilitySetRastersInput,
} from './capabilityBrowserSandbox';
import { compileCapabilityUnit } from './capabilityCompiler';
import {
  buildCapabilityDefinition,
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_JSON_BUDGET,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CAPABILITY_VERDICT_REASONS,
  computeCapabilitySourceDigest,
  PROJECT_CAPABILITY_SCHEMA,
  sha256BytesSync,
  sha256Utf8Sync,
  utf8ByteLength,
  type CapabilityDefinition,
  type CapabilityInputKind,
  type CapabilityLimits,
  type CapabilityMeasurementSpec,
  type CapabilityOutputKind,
  type CapabilityRegionBound,
  type CapabilitySelfTest,
  type CapabilityStage,
  type CapabilityValidatedResult,
} from './capabilityProtocol';
import {
  CAPABILITY_RUNTIME_FILE_DIGESTS,
  CAPABILITY_RUNTIME_SOURCE_FILES,
} from './capabilityRuntimeManifest';
import {
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  computePhotoGrayscaleThumbnail96,
  isMaskThresholdsAtLeastAsStrictAsDefault,
  isNearDuplicatePhoto96,
  isValidThresholdPolicyName,
  projectMaskBox,
  projectMaskThresholds,
  projectMeasurementSpec,
  projectRegionBound,
  resampleRgba8Deterministic,
  resolveMaskThresholdPolicy,
  scoreValidatedResult,
  validateExpectedAnswer,
  type CapabilityExpectedAnswer,
  type CapabilityMaskScore,
  type CapabilityMaskThresholds,
  type CapabilityMeasureScore,
  type CapabilityPhotoScore,
  type CapabilityThresholdPolicy,
  type CapabilityVerdictScore,
  type ResolvedMaskThresholdPolicy,
} from './capabilityScoring';

export const SAVED_CAPABILITY_SCHEMA = 'saved-capability-proof-v1' as const;
export const CAPABILITY_PROOF_SCHEMA = 'capability-proof-v1' as const;
export const CAPABILITY_PROOF_DIGEST_DOMAIN = 'capability-proof-v1' as const;
export const CAPABILITY_RUNTIME_DIGEST_DOMAIN = 'capability-runtime-v2' as const;
export const CAPABILITY_TASK_DIGEST_DOMAIN = 'capability-task-v1' as const;
export const CAPABILITY_REFERENCE_MASK_DIGEST_DOMAIN = 'capability-reference-mask-v1' as const;
export const CAPABILITY_PHOTO_DIGEST_DOMAIN = 'capability-photo-rgba8-v1' as const;
export const CAPABILITY_SET_SUMMARY_DIGEST_DOMAIN = 'capability-set-summary-v1' as const;
export const CAPABILITY_SET_REDUCTION_EDGE = 256 as const;

export const MAX_SAVED_CAPABILITY_JSON_BYTES = 512 * 1024;
export const MAX_PROOF_PHOTOS_PER_SPLIT = 256;
export const MAX_PROOF_ATTEMPTS = 16;

export const SAVED_CAPABILITY_JSON_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 10,
  maxNodes: 50_000,
  // `canonicalStableJson` counts `maxStringCodeUnits` cumulatively across all keys and values.
  // A 256-photo saved proof plus 16 KiB source stays well below the 512 KiB JSON byte ceiling.
  maxStringCodeUnits: 400_000,
  maxUtf8Bytes: MAX_SAVED_CAPABILITY_JSON_BYTES,
});

export type CapabilityTaskKind = 'mask' | 'measure' | 'verdict';
export type CapabilityAuthoringStatus = 'proven' | 'not-proven' | 'refused';

export interface CapabilitySandboxSession {
  reduceSet(rasters: CapabilitySetRastersInput): Promise<{
    readonly summary: Uint8Array;
    readonly elapsedMs: number;
    readonly usedBytes: number;
    readonly fuelRemaining: number;
  }>;
  executePhoto(
    photo: CapabilityPhotoInput,
    summary?: Uint8Array,
  ): Promise<{ readonly result: CapabilityValidatedResult } & CapabilityExecutionMetrics>;
  close(): void | Promise<void>;
}

export type CapabilitySandboxFactory = (
  definition: CapabilityDefinition,
) => CapabilitySandboxSession | Promise<CapabilitySandboxSession>;

export interface CapabilityNamedPhoto extends CapabilityPhotoInput {
  readonly id: string;
}

export interface CapabilityProofPhotoRecord {
  readonly photoId: string;
  readonly photoDigest: string;
  readonly width: number;
  readonly height: number;
  readonly passed: boolean;
  readonly score: CapabilityPhotoScore;
  readonly fuelUsed: number;
  readonly usedBytes: number;
  readonly outputDigest: string;
  /** Present on held-out rows: true when 96 x 96 grayscale correlation >= 0.90 with any sample. */
  readonly lookAlike?: boolean;
  /** Observed wall-clock latency in ms (informational; excluded from deterministic `proofDigest`). */
  readonly timeMs?: number;
}

export interface CapabilityProof {
  readonly schema: typeof CAPABILITY_PROOF_SCHEMA;
  readonly languageVersion: typeof CAPABILITY_RUNTIME_ID;
  readonly stdRevision: typeof CAPABILITY_STD_REVISION;
  readonly runtimeDigest: string;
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
  readonly sourceDigest: string;
  readonly setSummaryDigest: string | null;
  readonly status: CapabilityAuthoringStatus;
  readonly attemptsUsed: number;
  readonly distinctHeldOut: number;
  readonly samplePhotoDigests: readonly string[];
  readonly heldOutPhotoDigests: readonly string[];
  readonly samples: readonly CapabilityProofPhotoRecord[];
  readonly heldOut: readonly CapabilityProofPhotoRecord[];
  readonly proofDigest: string;
}

export type CapabilityProofInput = Omit<CapabilityProof, 'proofDigest'>;

export interface SavedCapability {
  readonly schema: typeof SAVED_CAPABILITY_SCHEMA;
  readonly capabilityId: string;
  readonly name: string;
  readonly source: string;
  readonly setReducerSource?: string;
  readonly sourceDigest: string;
  readonly proof: CapabilityProof;
}

export type CapabilityProofStaleReason =
  | 'invalid-saved-capability'
  | 'no-expected-answers'
  | 'invalid-threshold-policy'
  | 'invalid-task'
  | 'task-digest-mismatch'
  | 'photo-split-overlap'
  | 'insufficient-held-out'
  | 'source-digest-mismatch'
  | 'proof-digest-mismatch'
  | 'runtime-digest-mismatch'
  | 'proof-not-proven'
  | 'photo-set-mismatch'
  | 'compile-failed'
  | 'sandbox-unavailable'
  | 'execution-failed'
  | 'set-summary-digest-mismatch'
  | 'output-digest-mismatch'
  | 'fuel-mismatch'
  | 'score-mismatch';

export interface CapabilityVerificationSampleEntry {
  readonly photo: CapabilityNamedPhoto;
  readonly expected?: CapabilityExpectedAnswer;
}

export interface CapabilityVerificationTaskSpec {
  readonly kind?: CapabilityTaskKind;
  readonly maskKind?: 'exclusion-mask' | 'subject-mask';
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
}

export type CapabilityVerificationPhotoInput =
  | readonly CapabilityNamedPhoto[]
  | {
      readonly samples: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
      readonly heldOut: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
      readonly task?: CapabilityVerificationTaskSpec;
    };

export interface CapabilityProofVerificationOptions {
  readonly openSandbox?: CapabilitySandboxFactory;
  /** Override for tests checking stale-on-runtime-change; defaults to `CAPABILITY_RUNTIME_DIGEST`. */
  readonly expectedRuntimeDigest?: string;
  readonly task?: CapabilityVerificationTaskSpec;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
}

export interface CapabilityProofVerificationResult {
  readonly status: 'valid' | 'stale';
  readonly valid: boolean;
  readonly reasons: readonly CapabilityProofStaleReason[];
  readonly details: readonly string[];
  readonly runtimeDigest: string;
}

const textEncoder = new TextEncoder();

const isSha256Hex = (v: unknown): v is string => typeof v === 'string' && /^[a-f0-9]{64}$/.test(v);
const isCapabilityId = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-z0-9](?:[a-z0-9-]{1,62}[a-z0-9])$/.test(v);
const isSafeIntInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= min && v <= max;
const isFiniteInRange = (v: unknown, min: number, max: number): v is number =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const isPlainSingleLine = (v: unknown, maxLen: number): v is string =>
  typeof v === 'string'
  && v.length >= 1
  && v.length <= maxLen
  && v.trim() === v
  && !/[\u0000-\u001f\u007f]/.test(v);

/** Narrow helper binding the same credential scanner used by portable automation metadata. */
export function containsCredentialShapedString(value: string): boolean {
  return hasPortableCredentialOrToken(value);
}

/**
 * Recursively scans a bounded parsed JSON value for credential-shaped strings.
 * Returns `true` if any string key or value matches a credential/token pattern.
 */
function hasCredentialAnywhere(root: unknown): boolean {
  const stack: unknown[] = [root];
  let visited = 0;
  while (stack.length > 0) {
    visited += 1;
    if (visited > SAVED_CAPABILITY_JSON_BUDGET.maxNodes) return true;
    const cur = stack.pop();
    if (typeof cur === 'string') {
      if (containsCredentialShapedString(cur)) return true;
      continue;
    }
    if (Array.isArray(cur)) {
      for (let i = 0; i < cur.length; i += 1) {
        stack.push(cur[i]);
      }
      continue;
    }
    if (typeof cur === 'object' && cur !== null) {
      for (const [k, v] of Object.entries(cur)) {
        if (containsCredentialShapedString(k)) return true;
        stack.push(v);
      }
    }
  }
  return false;
}

/**
 * Validates RFC 8259 JSON syntax, nesting depth, and duplicate-key absence at every depth
 * (including Unicode-escaped duplicates such as `\u006eame` vs `name`).
 */
export function hasNoDuplicateJsonKeys(text: string, maxDepth: number): boolean {
  const len = text.length;
  let pos = 0;

  const skipWs = (): void => {
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x20 || ch === 0x09 || ch === 0x0a || ch === 0x0d) {
        pos += 1;
      } else {
        break;
      }
    }
  };

  const isHex = (code: number): boolean =>
    (code >= 0x30 && code <= 0x39)
    || (code >= 0x41 && code <= 0x46)
    || (code >= 0x61 && code <= 0x66);

  const parseStringSlice = (): string | null => {
    if (pos >= len || text.charCodeAt(pos) !== 0x22) return null;
    const start = pos;
    pos += 1;
    while (pos < len) {
      const ch = text.charCodeAt(pos);
      if (ch === 0x22) {
        pos += 1;
        return text.slice(start, pos);
      }
      if (ch < 0x20) return null;
      if (ch === 0x5c) {
        pos += 1;
        if (pos >= len) return null;
        const esc = text.charCodeAt(pos);
        if (
          esc === 0x22 || esc === 0x5c || esc === 0x2f
          || esc === 0x62 || esc === 0x66 || esc === 0x6e
          || esc === 0x72 || esc === 0x74
        ) {
          pos += 1;
        } else if (esc === 0x75) {
          if (pos + 4 >= len) return null;
          for (let h = 1; h <= 4; h += 1) {
            if (!isHex(text.charCodeAt(pos + h))) return null;
          }
          pos += 5;
        } else {
          return null;
        }
      } else {
        pos += 1;
      }
    }
    return null;
  };

  const parseNumber = (): boolean => {
    if (pos < len && text.charCodeAt(pos) === 0x2d) pos += 1;
    if (pos >= len) return false;
    const first = text.charCodeAt(pos);
    if (first === 0x30) {
      pos += 1;
    } else if (first >= 0x31 && first <= 0x39) {
      pos += 1;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
    } else {
      return false;
    }
    if (pos < len && text.charCodeAt(pos) === 0x2e) {
      pos += 1;
      const fracStart = pos;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
      if (pos === fracStart) return false;
    }
    if (pos < len && (text.charCodeAt(pos) === 0x65 || text.charCodeAt(pos) === 0x45)) {
      pos += 1;
      if (pos < len && (text.charCodeAt(pos) === 0x2b || text.charCodeAt(pos) === 0x2d)) {
        pos += 1;
      }
      const expStart = pos;
      while (pos < len) {
        const d = text.charCodeAt(pos);
        if (d >= 0x30 && d <= 0x39) pos += 1;
        else break;
      }
      if (pos === expStart) return false;
    }
    return true;
  };

  const parseValue = (depth: number): boolean => {
    skipWs();
    if (pos >= len) return false;
    const ch = text.charCodeAt(pos);
    if (ch === 0x7b) {
      if (depth + 1 > maxDepth) return false;
      pos += 1;
      skipWs();
      if (pos < len && text.charCodeAt(pos) === 0x7d) {
        pos += 1;
        return true;
      }
      const seenKeys = new Set<string>();
      for (;;) {
        skipWs();
        const rawKey = parseStringSlice();
        if (rawKey === null) return false;
        let decodedKey: string;
        try {
          decodedKey = JSON.parse(rawKey) as string;
        } catch {
          return false;
        }
        if (seenKeys.has(decodedKey)) return false;
        seenKeys.add(decodedKey);
        skipWs();
        if (pos >= len || text.charCodeAt(pos) !== 0x3a) return false;
        pos += 1;
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (pos >= len) return false;
        const sep = text.charCodeAt(pos);
        if (sep === 0x2c) {
          pos += 1;
          continue;
        }
        if (sep === 0x7d) {
          pos += 1;
          return true;
        }
        return false;
      }
    }
    if (ch === 0x5b) {
      if (depth + 1 > maxDepth) return false;
      pos += 1;
      skipWs();
      if (pos < len && text.charCodeAt(pos) === 0x5d) {
        pos += 1;
        return true;
      }
      for (;;) {
        if (!parseValue(depth + 1)) return false;
        skipWs();
        if (pos >= len) return false;
        const sep = text.charCodeAt(pos);
        if (sep === 0x2c) {
          pos += 1;
          continue;
        }
        if (sep === 0x5d) {
          pos += 1;
          return true;
        }
        return false;
      }
    }
    if (ch === 0x22) {
      return parseStringSlice() !== null;
    }
    if (ch === 0x74) {
      if (text.startsWith('true', pos)) {
        pos += 4;
        return true;
      }
      return false;
    }
    if (ch === 0x66) {
      if (text.startsWith('false', pos)) {
        pos += 5;
        return true;
      }
      return false;
    }
    if (ch === 0x6e) {
      if (text.startsWith('null', pos)) {
        pos += 4;
        return true;
      }
      return false;
    }
    if (ch === 0x2d || (ch >= 0x30 && ch <= 0x39)) {
      return parseNumber();
    }
    return false;
  };

  if (!parseValue(0)) return false;
  skipWs();
  return pos === len;
}

let cachedDefaultRuntimeDigest: string | null = null;

/**
 * Computes a deterministic digest over the actual source-file byte digests of the compiler,
 * standard library, worker source, protocol, browser sandbox, and Node sandbox (never a probe
 * program fingerprint).
 */
export function computeCapabilityRuntimeDigest(
  fileDigests: Readonly<Record<string, string>> = CAPABILITY_RUNTIME_FILE_DIGESTS,
): string {
  const isDefault = fileDigests === CAPABILITY_RUNTIME_FILE_DIGESTS;
  if (isDefault && cachedDefaultRuntimeDigest !== null) return cachedDefaultRuntimeDigest;

  const files: Record<string, string> = {};
  for (let i = 0; i < CAPABILITY_RUNTIME_SOURCE_FILES.length; i += 1) {
    const relPath = CAPABILITY_RUNTIME_SOURCE_FILES[i]!;
    const digest = fileDigests[relPath];
    if (!isSha256Hex(digest)) {
      throw new Error(`Missing or invalid runtime source digest for '${relPath}'.`);
    }
    files[relPath] = digest;
  }

  const payload = canonicalStableJson(
    {
      schema: 'capability-runtime-source-digest-v2',
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      files,
    },
    CAPABILITY_JSON_BUDGET,
  );
  const digest = sha256Utf8Sync(payload, CAPABILITY_RUNTIME_DIGEST_DOMAIN);
  if (isDefault) cachedDefaultRuntimeDigest = digest;
  return digest;
}

export const CAPABILITY_RUNTIME_DIGEST: string = computeCapabilityRuntimeDigest();

export function computeCapabilityPhotoDigest(photo: CapabilityPhotoInput): string {
  const buf = new Uint8Array(8 + photo.rgba.byteLength);
  const view = new DataView(buf.buffer);
  view.setUint32(0, photo.width >>> 0, false);
  view.setUint32(4, photo.height >>> 0, false);
  buf.set(photo.rgba, 8);
  return sha256BytesSync(buf, CAPABILITY_PHOTO_DIGEST_DOMAIN);
}

export function computeCapabilitySetSummaryDigest(summary: Uint8Array): string {
  return sha256BytesSync(summary, CAPABILITY_SET_SUMMARY_DIGEST_DOMAIN);
}

export function computeCapabilityOutputDigest(result: CapabilityValidatedResult): string {
  if (result.kind === 'measurement') {
    const buf = new ArrayBuffer(result.values.length * 8);
    const view = new DataView(buf);
    for (let i = 0; i < result.values.length; i += 1) {
      const raw = result.values[i]!;
      view.setFloat64(i * 8, Object.is(raw, -0) ? 0 : raw, true);
    }
    return sha256BytesSync(new Uint8Array(buf), 'capability-output-measurement-v1');
  }
  if (result.kind === 'verdict') {
    return sha256BytesSync(
      new Uint8Array([result.pass ? 1 : 0, result.reasonCode & 0xff]),
      'capability-output-verdict-v1',
    );
  }
  return sha256BytesSync(result.mask, `capability-output-${result.kind}-v1`);
}

function canonicalizeExpectedAnswerForDigest(expected: CapabilityExpectedAnswer): Record<string, unknown> {
  if (expected.kind === 'mask') {
    const mustCoverBoxes = (expected.mustCoverBoxes ?? []).map((b) => {
      const p = projectMaskBox(b);
      if (!p) throw new Error('Invalid cover box during task digest canonicalization.');
      return { x: p.x, y: p.y, width: p.width, height: p.height };
    });
    const mustStayClearBoxes = (expected.mustStayClearBoxes ?? []).map((b) => {
      const p = projectMaskBox(b);
      if (!p) throw new Error('Invalid clear box during task digest canonicalization.');
      return { x: p.x, y: p.y, width: p.width, height: p.height };
    });
    const referenceMaskDigest = expected.referenceMask !== undefined
      ? sha256BytesSync(expected.referenceMask, CAPABILITY_REFERENCE_MASK_DIGEST_DOMAIN)
      : null;
    return {
      kind: 'mask',
      expectEmpty: expected.expectEmpty === true,
      referenceMaskDigest,
      mustCoverBoxes,
      mustStayClearBoxes,
    };
  }

  if (expected.kind === 'measure') {
    return {
      kind: 'measure',
      min: expected.min.map((v) => (Object.is(v, -0) ? 0 : Number(v))),
      max: expected.max.map((v) => (Object.is(v, -0) ? 0 : Number(v))),
    };
  }

  return {
    kind: 'verdict',
    pass: Boolean(expected.pass),
    allowedReasonCodes: (expected.allowedReasonCodes ?? []).map((v) => Number(v)),
  };
}

export interface CapabilityTaskDigestEntry {
  readonly photoDigest: string;
  readonly width: number;
  readonly height: number;
  readonly expected: CapabilityExpectedAnswer;
}

/**
 * Canonicalises the task definition — kind, output/stage, region bound / measurement spec,
 * effective threshold policy, and every sample and held-out photo's expected answer — into a
 * domain-separated SHA-256 `taskDigest` covered by the proof digest.
 */
export function computeCapabilityTaskDigest(input: {
  readonly taskKind: CapabilityTaskKind;
  readonly outputKind: CapabilityOutputKind;
  readonly stage: CapabilityStage;
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly thresholdPolicyName: string | null;
  readonly maskThresholds?: CapabilityMaskThresholds;
  readonly samples: readonly CapabilityTaskDigestEntry[];
  readonly heldOut: readonly CapabilityTaskDigestEntry[];
}): string {
  const regionBound = input.regionBound !== undefined ? projectRegionBound(input.regionBound) : undefined;
  const measurementSpec = input.measurementSpec !== undefined ? projectMeasurementSpec(input.measurementSpec) : undefined;
  const maskThresholds = input.maskThresholds !== undefined ? projectMaskThresholds(input.maskThresholds) : undefined;

  const mapEntry = (entry: CapabilityTaskDigestEntry) => ({
    photoDigest: entry.photoDigest,
    width: entry.width,
    height: entry.height,
    expected: canonicalizeExpectedAnswerForDigest(entry.expected),
  });

  const payload = canonicalStableJson(
    {
      schema: 'capability-task-v1',
      taskKind: input.taskKind,
      outputKind: input.outputKind,
      stage: input.stage,
      ...(regionBound ? { regionBound: { scope: regionBound.scope, maxChangedFraction: regionBound.maxChangedFraction } } : {}),
      ...(measurementSpec ? { measurementSpec: { count: measurementSpec.count, min: measurementSpec.min, max: measurementSpec.max } } : {}),
      thresholdPolicyName: input.thresholdPolicyName,
      ...(maskThresholds
        ? {
            maskThresholds: {
              minCoverRequired: maskThresholds.minCoverRequired,
              minClearRequired: maskThresholds.minClearRequired,
              minIoU: maskThresholds.minIoU,
              maxEmptyFalsePositiveFraction: maskThresholds.maxEmptyFalsePositiveFraction,
              maxExtraOutsideCoverRatio: maskThresholds.maxExtraOutsideCoverRatio,
            },
          }
        : {}),
      samples: input.samples.map(mapEntry),
      heldOut: input.heldOut.map(mapEntry),
    },
    SAVED_CAPABILITY_JSON_BUDGET,
  );
  return sha256Utf8Sync(payload, CAPABILITY_TASK_DIGEST_DOMAIN);
}

function toPlainScore(score: CapabilityPhotoScore): Record<string, unknown> {
  if (score.kind === 'mask') {
    return {
      kind: 'mask',
      passed: score.passed,
      coverRequired: score.coverRequired,
      clearRequired: score.clearRequired,
      iou: score.iou,
      maskedPixels: score.maskedPixels,
      totalPixels: score.totalPixels,
      failureReason: score.failureReason,
    };
  }
  if (score.kind === 'measure') {
    return {
      kind: 'measure',
      passed: score.passed,
      values: [...score.values],
      maxError: score.maxError,
      outOfRangeCount: score.outOfRangeCount,
      failureReason: score.failureReason,
    };
  }
  return {
    kind: 'verdict',
    passed: score.passed,
    actualPass: score.actualPass,
    expectedPass: score.expectedPass,
    reasonCode: score.reasonCode,
    failureReason: score.failureReason,
  };
}

function toPlainPhotoRecord(
  record: CapabilityProofPhotoRecord,
  includeTiming: boolean,
): Record<string, unknown> {
  return {
    photoId: record.photoId,
    photoDigest: record.photoDigest,
    width: record.width,
    height: record.height,
    passed: record.passed,
    score: toPlainScore(record.score),
    fuelUsed: record.fuelUsed,
    usedBytes: record.usedBytes,
    outputDigest: record.outputDigest,
    ...(record.lookAlike !== undefined ? { lookAlike: Boolean(record.lookAlike) } : {}),
    ...(includeTiming && record.timeMs !== undefined ? { timeMs: record.timeMs } : {}),
  };
}

function toPlainProofCore(
  proof: CapabilityProofInput,
  includeTiming: boolean,
): Record<string, unknown> {
  return {
    schema: proof.schema,
    languageVersion: proof.languageVersion,
    stdRevision: proof.stdRevision,
    runtimeDigest: proof.runtimeDigest,
    taskDigest: proof.taskDigest,
    taskKind: proof.taskKind,
    taskSentence: proof.taskSentence,
    outputKind: proof.outputKind,
    inputKind: proof.inputKind,
    stage: proof.stage,
    ...(proof.regionBound !== undefined
      ? {
          regionBound: {
            scope: proof.regionBound.scope,
            maxChangedFraction: proof.regionBound.maxChangedFraction,
          },
        }
      : {}),
    ...(proof.measurementSpec !== undefined
      ? {
          measurementSpec: {
            count: proof.measurementSpec.count,
            min: proof.measurementSpec.min,
            max: proof.measurementSpec.max,
          },
        }
      : {}),
    thresholdPolicyName: proof.thresholdPolicyName,
    ...(proof.maskThresholds !== undefined
      ? {
          maskThresholds: {
            minCoverRequired: proof.maskThresholds.minCoverRequired,
            minClearRequired: proof.maskThresholds.minClearRequired,
            minIoU: proof.maskThresholds.minIoU,
            maxEmptyFalsePositiveFraction: proof.maskThresholds.maxEmptyFalsePositiveFraction,
            maxExtraOutsideCoverRatio: proof.maskThresholds.maxExtraOutsideCoverRatio,
          },
        }
      : {}),
    limits: {
      maxCodeBytes: proof.limits.maxCodeBytes,
      maxMemoryBytes: proof.limits.maxMemoryBytes,
      maxFuel: proof.limits.maxFuel,
      maxMilliseconds: proof.limits.maxMilliseconds,
    },
    sourceDigest: proof.sourceDigest,
    setSummaryDigest: proof.setSummaryDigest,
    status: proof.status,
    attemptsUsed: proof.attemptsUsed,
    distinctHeldOut: proof.distinctHeldOut,
    samplePhotoDigests: [...proof.samplePhotoDigests],
    heldOutPhotoDigests: [...proof.heldOutPhotoDigests],
    samples: proof.samples.map((r) => toPlainPhotoRecord(r, includeTiming)),
    heldOut: proof.heldOut.map((r) => toPlainPhotoRecord(r, includeTiming)),
  };
}

/**
 * Encodes the deterministic canonical UTF-8 bytes of a proof (excluding volatile wall-clock `timeMs`
 * so repeated runs on identical inputs always produce byte-identical proof bytes).
 */
export function encodeCapabilityProofBytes(proof: CapabilityProofInput | CapabilityProof): Uint8Array {
  const json = canonicalStableJson(toPlainProofCore(proof, false), SAVED_CAPABILITY_JSON_BUDGET);
  return textEncoder.encode(json);
}

export function computeCapabilityProofDigest(proof: CapabilityProofInput | CapabilityProof): string {
  return sha256BytesSync(encodeCapabilityProofBytes(proof), CAPABILITY_PROOF_DIGEST_DOMAIN);
}

export function finalizeCapabilityProof(input: CapabilityProofInput): CapabilityProof {
  const proofDigest = computeCapabilityProofDigest(input);
  return Object.freeze({
    schema: input.schema,
    languageVersion: input.languageVersion,
    stdRevision: input.stdRevision,
    runtimeDigest: input.runtimeDigest,
    taskDigest: input.taskDigest,
    taskKind: input.taskKind,
    taskSentence: input.taskSentence,
    outputKind: input.outputKind,
    inputKind: input.inputKind,
    stage: input.stage,
    ...(input.regionBound !== undefined
      ? {
          regionBound: Object.freeze({
            scope: input.regionBound.scope,
            maxChangedFraction: input.regionBound.maxChangedFraction,
          }),
        }
      : {}),
    ...(input.measurementSpec !== undefined
      ? {
          measurementSpec: Object.freeze({
            count: input.measurementSpec.count,
            min: input.measurementSpec.min,
            max: input.measurementSpec.max,
          }),
        }
      : {}),
    thresholdPolicyName: input.thresholdPolicyName,
    ...(input.maskThresholds !== undefined
      ? {
          maskThresholds: Object.freeze({
            minCoverRequired: input.maskThresholds.minCoverRequired,
            minClearRequired: input.maskThresholds.minClearRequired,
            minIoU: input.maskThresholds.minIoU,
            maxEmptyFalsePositiveFraction: input.maskThresholds.maxEmptyFalsePositiveFraction,
            maxExtraOutsideCoverRatio: input.maskThresholds.maxExtraOutsideCoverRatio,
          }),
        }
      : {}),
    limits: Object.freeze({
      maxCodeBytes: input.limits.maxCodeBytes,
      maxMemoryBytes: input.limits.maxMemoryBytes,
      maxFuel: input.limits.maxFuel,
      maxMilliseconds: input.limits.maxMilliseconds,
    }),
    sourceDigest: input.sourceDigest,
    setSummaryDigest: input.setSummaryDigest,
    status: input.status,
    attemptsUsed: input.attemptsUsed,
    distinctHeldOut: input.distinctHeldOut,
    samplePhotoDigests: Object.freeze([...input.samplePhotoDigests]),
    heldOutPhotoDigests: Object.freeze([...input.heldOutPhotoDigests]),
    samples: Object.freeze(input.samples.map((r) => Object.freeze({ ...r }))),
    heldOut: Object.freeze(input.heldOut.map((r) => Object.freeze({ ...r }))),
    proofDigest,
  });
}

export function buildSavedCapability(input: {
  readonly capabilityId: string;
  readonly name: string;
  readonly source: string;
  readonly setReducerSource?: string;
  readonly proof: CapabilityProof;
}): SavedCapability {
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
  });
  const candidate: SavedCapability = Object.freeze({
    schema: SAVED_CAPABILITY_SCHEMA,
    capabilityId: input.capabilityId,
    name: input.name,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    sourceDigest,
    proof: input.proof,
  });
  const parsed = parseSavedCapability(candidate);
  if (!parsed) {
    throw new Error(`Invalid saved capability artifact '${input.capabilityId}'.`);
  }
  return parsed;
}

/**
 * Serializes a saved capability to canonical JSON. Defaults `includeTiming` to `false` so
 * repeated authoring runs on the same inputs produce byte-for-byte identical saved JSON.
 */
export function serializeSavedCapability(
  saved: SavedCapability,
  options?: { readonly includeTiming?: boolean },
): string {
  const includeTiming = options?.includeTiming === true;
  const plain: Record<string, unknown> = {
    schema: saved.schema,
    capabilityId: saved.capabilityId,
    name: saved.name,
    source: saved.source,
    ...(saved.setReducerSource !== undefined ? { setReducerSource: saved.setReducerSource } : {}),
    sourceDigest: saved.sourceDigest,
    proof: {
      ...toPlainProofCore(saved.proof, includeTiming),
      proofDigest: saved.proof.proofDigest,
    },
  };
  return canonicalStableJson(plain, SAVED_CAPABILITY_JSON_BUDGET);
}

/**
 * Builds a minimal valid `CapabilityDefinition` for driving the existing browser and Node
 * sandboxes without altering their contract parser (which requires 1..8 self-tests).
 */
export function buildSandboxCapabilityDefinition(input: {
  readonly capabilityId: string;
  readonly name: string;
  readonly description: string;
  readonly stage: CapabilityStage;
  readonly inputKind: CapabilityInputKind;
  readonly outputKind: CapabilityOutputKind;
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly limits: CapabilityLimits;
  readonly source: string;
  readonly setReducerSource?: string;
}): CapabilityDefinition {
  const placeholderSelfTest: CapabilitySelfTest = input.outputKind === 'measurement'
    ? {
        name: 'schema-placeholder',
        width: 1,
        height: 1,
        rgba: [255, 255, 255, 255],
        expectMin: new Array<number>(input.measurementSpec?.count ?? 1).fill(input.measurementSpec?.min ?? 0),
        expectMax: new Array<number>(input.measurementSpec?.count ?? 1).fill(input.measurementSpec?.max ?? 1),
      }
    : input.outputKind === 'verdict'
      ? {
          name: 'schema-placeholder',
          width: 1,
          height: 1,
          rgba: [255, 255, 255, 255],
          expectPass: 1,
          expectReasonCode: 0,
        }
      : {
          name: 'schema-placeholder',
          width: 1,
          height: 1,
          rgba: [255, 255, 255, 255],
          expectNonZeroMin: 0,
          expectNonZeroMax: 1,
        };

  return buildCapabilityDefinition({
    schema: PROJECT_CAPABILITY_SCHEMA,
    capabilityId: input.capabilityId,
    version: 1,
    name: input.name,
    description: input.description.slice(0, 160),
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    stage: input.stage,
    inputKind: input.inputKind,
    outputKind: input.outputKind,
    ...(input.regionBound !== undefined ? { regionBound: input.regionBound } : {}),
    ...(input.measurementSpec !== undefined ? { measurementSpec: input.measurementSpec } : {}),
    limits: input.limits,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    selfTests: [placeholderSelfTest],
  });
}

function parseScoreRecord(value: unknown, expectedKind: CapabilityTaskKind): CapabilityPhotoScore | null {
  if (expectedKind === 'mask') {
    const rec = readExactDataRecord(value, {
      required: ['kind', 'passed', 'coverRequired', 'clearRequired', 'iou', 'maskedPixels', 'totalPixels', 'failureReason'],
    });
    if (!rec || rec.kind !== 'mask') return null;
    if (typeof rec.passed !== 'boolean') return null;
    if (!isFiniteInRange(rec.coverRequired, 0, 1)) return null;
    if (!isFiniteInRange(rec.clearRequired, 0, 1)) return null;
    if (rec.iou !== null && !isFiniteInRange(rec.iou, 0, 1)) return null;
    if (!isSafeIntInRange(rec.totalPixels, 0, CAPABILITY_HARD_CEILINGS.maxInputPixels)) return null;
    if (!isSafeIntInRange(rec.maskedPixels, 0, rec.totalPixels)) return null;
    if (rec.failureReason !== null && !isPlainSingleLine(rec.failureReason, 512)) return null;
    if (rec.passed && rec.failureReason !== null) return null;
    const parsed: CapabilityMaskScore = Object.freeze({
      kind: 'mask',
      passed: rec.passed,
      coverRequired: rec.coverRequired,
      clearRequired: rec.clearRequired,
      iou: rec.iou,
      maskedPixels: rec.maskedPixels,
      totalPixels: rec.totalPixels,
      failureReason: rec.failureReason,
    });
    return parsed;
  }

  if (expectedKind === 'measure') {
    const rec = readExactDataRecord(value, {
      required: ['kind', 'passed', 'values', 'maxError', 'outOfRangeCount', 'failureReason'],
    });
    if (!rec || rec.kind !== 'measure') return null;
    if (typeof rec.passed !== 'boolean') return null;
    const valsRaw = readDenseDataArray(rec.values, CAPABILITY_HARD_CEILINGS.maxMeasurementCount);
    if (!valsRaw) return null;
    const values: number[] = [];
    for (let i = 0; i < valsRaw.length; i += 1) {
      const v = valsRaw[i];
      if (!isFiniteInRange(v, -CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude, CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude)) {
        return null;
      }
      values.push(v);
    }
    if (!isFiniteInRange(rec.maxError, 0, CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude * 2)) return null;
    if (!isSafeIntInRange(rec.outOfRangeCount, 0, CAPABILITY_HARD_CEILINGS.maxMeasurementCount)) return null;
    if (rec.failureReason !== null && !isPlainSingleLine(rec.failureReason, 512)) return null;
    if (rec.passed && (rec.outOfRangeCount !== 0 || rec.failureReason !== null)) return null;
    const parsed: CapabilityMeasureScore = Object.freeze({
      kind: 'measure',
      passed: rec.passed,
      values: Object.freeze(values),
      maxError: rec.maxError,
      outOfRangeCount: rec.outOfRangeCount,
      failureReason: rec.failureReason,
    });
    return parsed;
  }

  const rec = readExactDataRecord(value, {
    required: ['kind', 'passed', 'actualPass', 'expectedPass', 'reasonCode', 'failureReason'],
  });
  if (!rec || rec.kind !== 'verdict') return null;
  if (typeof rec.passed !== 'boolean' || typeof rec.actualPass !== 'boolean' || typeof rec.expectedPass !== 'boolean') {
    return null;
  }
  if (!isSafeIntInRange(rec.reasonCode, 0, CAPABILITY_VERDICT_REASONS.length - 1)) return null;
  if (rec.failureReason !== null && !isPlainSingleLine(rec.failureReason, 512)) return null;
  if (rec.passed && (rec.actualPass !== rec.expectedPass || rec.failureReason !== null)) return null;
  const parsed: CapabilityVerdictScore = Object.freeze({
    kind: 'verdict',
    passed: rec.passed,
    actualPass: rec.actualPass,
    expectedPass: rec.expectedPass,
    reasonCode: rec.reasonCode,
    failureReason: rec.failureReason,
  });
  return parsed;
}

function parsePhotoRecord(
  value: unknown,
  taskKind: CapabilityTaskKind,
  limits: CapabilityLimits,
  isHeldOut: boolean,
): CapabilityProofPhotoRecord | null {
  const required = isHeldOut
    ? ['photoId', 'photoDigest', 'width', 'height', 'passed', 'score', 'fuelUsed', 'usedBytes', 'outputDigest', 'lookAlike']
    : ['photoId', 'photoDigest', 'width', 'height', 'passed', 'score', 'fuelUsed', 'usedBytes', 'outputDigest'];
  const rec = readExactDataRecord(value, {
    required,
    optional: ['timeMs'],
  });
  if (!rec) return null;
  if (!isPlainSingleLine(rec.photoId, 200)) return null;
  if (!isSha256Hex(rec.photoDigest) || !isSha256Hex(rec.outputDigest)) return null;
  if (!isSafeIntInRange(rec.width, 1, CAPABILITY_HARD_CEILINGS.maxInputDimension)) return null;
  if (!isSafeIntInRange(rec.height, 1, CAPABILITY_HARD_CEILINGS.maxInputDimension)) return null;
  if (rec.width * rec.height > CAPABILITY_HARD_CEILINGS.maxInputPixels) return null;
  if (typeof rec.passed !== 'boolean') return null;
  if (isHeldOut && typeof rec.lookAlike !== 'boolean') return null;
  if (!isSafeIntInRange(rec.fuelUsed, 0, limits.maxFuel)) return null;
  if (!isSafeIntInRange(rec.usedBytes, 0, CAPABILITY_HARD_CEILINGS.maxMemoryBytes)) return null;
  if (rec.timeMs !== undefined && !isFiniteInRange(rec.timeMs, 0, 3_600_000)) return null;

  const score = parseScoreRecord(rec.score, taskKind);
  if (!score || score.passed !== rec.passed) return null;

  return Object.freeze({
    photoId: rec.photoId,
    photoDigest: rec.photoDigest,
    width: rec.width,
    height: rec.height,
    passed: rec.passed,
    score,
    fuelUsed: rec.fuelUsed,
    usedBytes: rec.usedBytes,
    outputDigest: rec.outputDigest,
    ...(isHeldOut ? { lookAlike: rec.lookAlike as boolean } : {}),
    ...(rec.timeMs !== undefined ? { timeMs: rec.timeMs } : {}),
  });
}

function validTaskOutputStage(
  taskKind: CapabilityTaskKind,
  outputKind: CapabilityOutputKind,
  stage: CapabilityStage,
): boolean {
  if (taskKind === 'mask') {
    return (outputKind === 'exclusion-mask' && stage === 'pre-subject')
      || (outputKind === 'subject-mask' && stage === 'post-subject');
  }
  if (taskKind === 'measure') {
    return outputKind === 'measurement' && stage === 'pre-check';
  }
  return outputKind === 'verdict' && stage === 'pre-check';
}

function parseSavedCapabilityStructure(
  value: unknown,
  checkDigests: boolean,
): SavedCapability | null {
  try {
    canonicalStableJson(value, SAVED_CAPABILITY_JSON_BUDGET);
  } catch {
    return null;
  }
  if (hasCredentialAnywhere(value)) return null;

  const rec = readExactDataRecord(value, {
    required: ['schema', 'capabilityId', 'name', 'source', 'sourceDigest', 'proof'],
    optional: ['setReducerSource'],
  });
  if (!rec) return null;
  if (rec.schema !== SAVED_CAPABILITY_SCHEMA) return null;
  if (!isCapabilityId(rec.capabilityId)) return null;
  if (!isPlainSingleLine(rec.name, 60)) return null;
  if (typeof rec.source !== 'string' || rec.source.trim().length === 0) return null;
  if (!isSha256Hex(rec.sourceDigest)) return null;
  if (rec.setReducerSource !== undefined && (typeof rec.setReducerSource !== 'string' || rec.setReducerSource.trim().length === 0)) {
    return null;
  }

  const proofRec = readExactDataRecord(rec.proof, {
    required: [
      'schema', 'languageVersion', 'stdRevision', 'runtimeDigest', 'taskDigest',
      'taskKind', 'taskSentence', 'outputKind', 'inputKind', 'stage',
      'thresholdPolicyName', 'limits', 'sourceDigest', 'setSummaryDigest',
      'status', 'attemptsUsed', 'distinctHeldOut',
      'samplePhotoDigests', 'heldOutPhotoDigests', 'samples', 'heldOut', 'proofDigest',
    ],
    optional: ['regionBound', 'measurementSpec', 'maskThresholds'],
  });
  if (!proofRec) return null;
  if (proofRec.schema !== CAPABILITY_PROOF_SCHEMA) return null;
  if (typeof proofRec.languageVersion !== 'string' || proofRec.languageVersion.length === 0 || proofRec.languageVersion.length > 64) {
    return null;
  }
  if (typeof proofRec.stdRevision !== 'string' || proofRec.stdRevision.length === 0 || proofRec.stdRevision.length > 64) {
    return null;
  }
  if (checkDigests) {
    if (proofRec.languageVersion !== CAPABILITY_RUNTIME_ID) return null;
    if (proofRec.stdRevision !== CAPABILITY_STD_REVISION) return null;
  }
  if (!isSha256Hex(proofRec.runtimeDigest) || !isSha256Hex(proofRec.taskDigest)) return null;
  if (proofRec.taskKind !== 'mask' && proofRec.taskKind !== 'measure' && proofRec.taskKind !== 'verdict') return null;
  if (!isPlainSingleLine(proofRec.taskSentence, 240)) return null;
  if (
    proofRec.outputKind !== 'exclusion-mask'
    && proofRec.outputKind !== 'subject-mask'
    && proofRec.outputKind !== 'measurement'
    && proofRec.outputKind !== 'verdict'
  ) {
    return null;
  }
  if (proofRec.inputKind !== 'photo-rgba8' && proofRec.inputKind !== 'photo-and-set-summary') return null;
  if (proofRec.stage !== 'pre-subject' && proofRec.stage !== 'post-subject' && proofRec.stage !== 'pre-check') return null;
  if (!validTaskOutputStage(proofRec.taskKind, proofRec.outputKind, proofRec.stage)) return null;
  if (proofRec.inputKind === 'photo-and-set-summary' && rec.setReducerSource === undefined) return null;
  if (proofRec.inputKind === 'photo-rgba8' && rec.setReducerSource !== undefined) return null;

  const thresholdPolicyName: string | null = proofRec.thresholdPolicyName === null
    ? null
    : (isValidThresholdPolicyName(proofRec.thresholdPolicyName) ? proofRec.thresholdPolicyName : undefined as unknown as null);
  if (thresholdPolicyName === undefined) return null;

  const limitsRec = readExactDataRecord(proofRec.limits, {
    required: ['maxCodeBytes', 'maxMemoryBytes', 'maxFuel', 'maxMilliseconds'],
  });
  if (!limitsRec) return null;
  if (!isSafeIntInRange(limitsRec.maxCodeBytes, 1, CAPABILITY_HARD_CEILINGS.maxCodeBytes)) return null;
  if (!isSafeIntInRange(limitsRec.maxMemoryBytes, CAPABILITY_HARD_CEILINGS.minMemoryBytes, CAPABILITY_HARD_CEILINGS.maxMemoryBytes)) {
    return null;
  }
  if (!isSafeIntInRange(limitsRec.maxFuel, CAPABILITY_HARD_CEILINGS.minFuel, CAPABILITY_HARD_CEILINGS.maxFuel)) return null;
  if (!isSafeIntInRange(limitsRec.maxMilliseconds, CAPABILITY_HARD_CEILINGS.minMilliseconds, CAPABILITY_HARD_CEILINGS.maxMilliseconds)) {
    return null;
  }
  const limits: CapabilityLimits = Object.freeze({
    maxCodeBytes: limitsRec.maxCodeBytes,
    maxMemoryBytes: limitsRec.maxMemoryBytes,
    maxFuel: limitsRec.maxFuel,
    maxMilliseconds: limitsRec.maxMilliseconds,
  });

  const totalCodeBytes = utf8ByteLength(rec.source) + (rec.setReducerSource ? utf8ByteLength(rec.setReducerSource) : 0);
  if (totalCodeBytes > limits.maxCodeBytes) return null;

  let regionBound: CapabilityRegionBound | undefined;
  let maskThresholds: CapabilityMaskThresholds | undefined;
  if (proofRec.taskKind === 'mask') {
    const rb = readExactDataRecord(proofRec.regionBound, { required: ['scope', 'maxChangedFraction'] });
    if (!rb) return null;
    const projectedRb = projectRegionBound(rb);
    if (!projectedRb) return null;
    regionBound = projectedRb;

    const mt = readExactDataRecord(proofRec.maskThresholds, {
      required: [
        'minCoverRequired',
        'minClearRequired',
        'minIoU',
        'maxEmptyFalsePositiveFraction',
        'maxExtraOutsideCoverRatio',
      ],
    });
    if (!mt) return null;
    const projectedMt = projectMaskThresholds(mt);
    if (!projectedMt) return null;
    // Refuse thresholds looser than the exported defaults unless an explicit named policy was recorded.
    if (thresholdPolicyName === null && !isMaskThresholdsAtLeastAsStrictAsDefault(projectedMt)) {
      return null;
    }
    maskThresholds = projectedMt;
  } else {
    if (proofRec.regionBound !== undefined || proofRec.maskThresholds !== undefined) return null;
    if (thresholdPolicyName !== null) return null;
  }

  let measurementSpec: CapabilityMeasurementSpec | undefined;
  if (proofRec.taskKind === 'measure') {
    const ms = readExactDataRecord(proofRec.measurementSpec, { required: ['count', 'min', 'max'] });
    if (!ms) return null;
    const projectedMs = projectMeasurementSpec(ms);
    if (!projectedMs) return null;
    measurementSpec = projectedMs;
  } else if (proofRec.measurementSpec !== undefined) {
    return null;
  }

  if (!isSha256Hex(proofRec.sourceDigest)) return null;
  if (proofRec.setSummaryDigest !== null && !isSha256Hex(proofRec.setSummaryDigest)) return null;
  if (proofRec.status !== 'proven' && proofRec.status !== 'not-proven' && proofRec.status !== 'refused') return null;
  if (!isSafeIntInRange(proofRec.attemptsUsed, 0, MAX_PROOF_ATTEMPTS)) return null;
  if (!isSafeIntInRange(proofRec.distinctHeldOut, 0, MAX_PROOF_PHOTOS_PER_SPLIT)) return null;
  if (!isSha256Hex(proofRec.proofDigest)) return null;

  const rawSampleDigests = readDenseDataArray(proofRec.samplePhotoDigests, MAX_PROOF_PHOTOS_PER_SPLIT);
  const rawHeldOutDigests = readDenseDataArray(proofRec.heldOutPhotoDigests, MAX_PROOF_PHOTOS_PER_SPLIT);
  const rawSamples = readDenseDataArray(proofRec.samples, MAX_PROOF_PHOTOS_PER_SPLIT);
  const rawHeldOut = readDenseDataArray(proofRec.heldOut, MAX_PROOF_PHOTOS_PER_SPLIT);
  if (!rawSampleDigests || !rawHeldOutDigests || !rawSamples || !rawHeldOut) return null;

  const samplePhotoDigests: string[] = [];
  const sampleDigestSet = new Set<string>();
  for (let i = 0; i < rawSampleDigests.length; i += 1) {
    const d = rawSampleDigests[i];
    if (!isSha256Hex(d)) return null;
    samplePhotoDigests.push(d);
    sampleDigestSet.add(d);
  }
  const heldOutPhotoDigests: string[] = [];
  for (let i = 0; i < rawHeldOutDigests.length; i += 1) {
    const d = rawHeldOutDigests[i];
    if (!isSha256Hex(d)) return null;
    // Samples and held-out must be disjoint by content digest.
    if (sampleDigestSet.has(d)) return null;
    heldOutPhotoDigests.push(d);
  }

  if (rawSamples.length > samplePhotoDigests.length || rawHeldOut.length > heldOutPhotoDigests.length) {
    return null;
  }

  const samples: CapabilityProofPhotoRecord[] = [];
  for (let i = 0; i < rawSamples.length; i += 1) {
    const parsedRow = parsePhotoRecord(rawSamples[i], proofRec.taskKind, limits, false);
    if (!parsedRow) return null;
    if (parsedRow.photoDigest !== samplePhotoDigests[i]) return null;
    samples.push(parsedRow);
  }
  const heldOut: CapabilityProofPhotoRecord[] = [];
  for (let i = 0; i < rawHeldOut.length; i += 1) {
    const parsedRow = parsePhotoRecord(rawHeldOut[i], proofRec.taskKind, limits, true);
    if (!parsedRow) return null;
    if (parsedRow.photoDigest !== heldOutPhotoDigests[i]) return null;
    heldOut.push(parsedRow);
  }

  if (proofRec.distinctHeldOut > heldOutPhotoDigests.length) return null;

  // Status `proven` is derived strictly from the rows — never trusted on its own.
  if (proofRec.status === 'proven') {
    if (samples.length === 0 || samples.length !== samplePhotoDigests.length) return null;
    if (heldOut.length < CAPABILITY_MIN_HELD_OUT_PHOTOS || heldOut.length !== heldOutPhotoDigests.length) return null;
    if (proofRec.inputKind === 'photo-and-set-summary' && proofRec.setSummaryDigest === null) return null;
    if (proofRec.inputKind === 'photo-rgba8' && proofRec.setSummaryDigest !== null) return null;
    for (let i = 0; i < samples.length; i += 1) {
      if (!samples[i]!.passed || !samples[i]!.score.passed) return null;
    }
    let derivedDistinctHeldOut = 0;
    for (let i = 0; i < heldOut.length; i += 1) {
      const row = heldOut[i]!;
      if (!row.passed || !row.score.passed) return null;
      if (row.lookAlike === false) derivedDistinctHeldOut += 1;
    }
    if (derivedDistinctHeldOut !== proofRec.distinctHeldOut) return null;
    if (derivedDistinctHeldOut < CAPABILITY_MIN_HELD_OUT_PHOTOS) return null;
  }

  const proof: CapabilityProof = Object.freeze({
    schema: proofRec.schema,
    languageVersion: proofRec.languageVersion as typeof CAPABILITY_RUNTIME_ID,
    stdRevision: proofRec.stdRevision as typeof CAPABILITY_STD_REVISION,
    runtimeDigest: proofRec.runtimeDigest,
    taskDigest: proofRec.taskDigest,
    taskKind: proofRec.taskKind,
    taskSentence: proofRec.taskSentence,
    outputKind: proofRec.outputKind,
    inputKind: proofRec.inputKind,
    stage: proofRec.stage,
    ...(regionBound !== undefined ? { regionBound } : {}),
    ...(measurementSpec !== undefined ? { measurementSpec } : {}),
    thresholdPolicyName,
    ...(maskThresholds !== undefined ? { maskThresholds } : {}),
    limits,
    sourceDigest: proofRec.sourceDigest,
    setSummaryDigest: proofRec.setSummaryDigest,
    status: proofRec.status,
    attemptsUsed: proofRec.attemptsUsed,
    distinctHeldOut: proofRec.distinctHeldOut,
    samplePhotoDigests: Object.freeze(samplePhotoDigests),
    heldOutPhotoDigests: Object.freeze(heldOutPhotoDigests),
    samples: Object.freeze(samples),
    heldOut: Object.freeze(heldOut),
    proofDigest: proofRec.proofDigest,
  });

  if (checkDigests) {
    const expectedSourceDigest = computeCapabilitySourceDigest({
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      source: rec.source,
      ...(rec.setReducerSource !== undefined ? { setReducerSource: rec.setReducerSource } : {}),
    });
    if (rec.sourceDigest !== expectedSourceDigest || proof.sourceDigest !== expectedSourceDigest) {
      return null;
    }
    const expectedProofDigest = computeCapabilityProofDigest(proof);
    if (proof.proofDigest !== expectedProofDigest) {
      return null;
    }
  }

  return Object.freeze({
    schema: rec.schema,
    capabilityId: rec.capabilityId,
    name: rec.name,
    source: rec.source,
    ...(rec.setReducerSource !== undefined ? { setReducerSource: rec.setReducerSource } : {}),
    sourceDigest: rec.sourceDigest,
    proof,
  });
}

/**
 * Strict fail-closed parser for untrusted saved capability records. Refuses unknown keys,
 * oversized payloads, credential-shaped strings, invalid bounds, cross-split photo overlap,
 * looser-than-default thresholds without a named policy, forged `proven` status on failed or
 * missing rows, and digest mismatches.
 */
export function parseSavedCapability(value: unknown): SavedCapability | null {
  return parseSavedCapabilityStructure(value, true);
}

/**
 * Checks raw string length BEFORE UTF-8 encoding or parsing, rejects duplicate JSON keys
 * (including escaped keys) at every depth, then runs `parseSavedCapability`.
 */
export function parseSavedCapabilityJson(jsonText: string): SavedCapability | null {
  if (typeof jsonText !== 'string' || jsonText.length === 0) return null;
  // Every JS UTF-16 code unit encodes to >= 1 UTF-8 byte, so this rejects oversized inputs in O(1)
  // without invoking `TextEncoder` or `JSON.parse`.
  if (jsonText.length > MAX_SAVED_CAPABILITY_JSON_BYTES) return null;
  if (utf8ByteLength(jsonText) > MAX_SAVED_CAPABILITY_JSON_BYTES) return null;
  if (containsCredentialShapedString(jsonText)) return null;
  if (!hasNoDuplicateJsonKeys(jsonText, SAVED_CAPABILITY_JSON_BUDGET.maxDepth)) return null;
  try {
    return parseSavedCapability(JSON.parse(jsonText));
  } catch {
    return null;
  }
}

function normalizeVerificationPhotos(
  photos: CapabilityVerificationPhotoInput,
): {
  readonly samples: readonly CapabilityVerificationSampleEntry[];
  readonly heldOut: readonly CapabilityVerificationSampleEntry[];
  readonly task?: CapabilityVerificationTaskSpec;
} | null {
  if (Array.isArray(photos)) {
    return null;
  }
  if (!photos || typeof photos !== 'object') return null;
  const split = photos as {
    readonly samples?: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
    readonly heldOut?: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
    readonly task?: CapabilityVerificationTaskSpec;
  };
  if (!Array.isArray(split.samples) || !Array.isArray(split.heldOut)) return null;
  const mapEntry = (
    item: CapabilityNamedPhoto | CapabilityVerificationSampleEntry,
  ): CapabilityVerificationSampleEntry => ('photo' in item ? item : { photo: item });

  return {
    samples: split.samples.map(mapEntry),
    heldOut: split.heldOut.map(mapEntry),
    task: split.task,
  };
}

function scoresEqual(a: CapabilityPhotoScore, b: CapabilityPhotoScore): boolean {
  return canonicalStableJson(toPlainScore(a), SAVED_CAPABILITY_JSON_BUDGET)
    === canonicalStableJson(toPlainScore(b), SAVED_CAPABILITY_JSON_BUDGET);
}

/**
 * Re-verifies a saved capability against its proof, task, expected answers, and photo split.
 * Requires expected answers for every sample and held-out photo; without them returns `stale`
 * (`no-expected-answers`). Re-checks thresholds, task digest, disjoint splits, distinct held-out
 * counts, source/proof/runtime digests, compilation, sandbox execution, and per-photo scores.
 * Never lets a sandbox open or close rejection escape.
 */
export async function verifyCapabilityProof(
  saved: unknown,
  photos: CapabilityVerificationPhotoInput,
  options?: CapabilityProofVerificationOptions,
): Promise<CapabilityProofVerificationResult> {
  const expectedRuntimeDigest = options?.expectedRuntimeDigest ?? CAPABILITY_RUNTIME_DIGEST;
  const parsed = parseSavedCapabilityStructure(saved, false);
  if (!parsed) {
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(['invalid-saved-capability'] as const),
      details: Object.freeze(['Saved capability failed strict structural, row-status, threshold, or credential validation.']),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  const reasons: CapabilityProofStaleReason[] = [];
  const details: string[] = [];
  const addReason = (reason: CapabilityProofStaleReason, detail: string): void => {
    if (!reasons.includes(reason)) reasons.push(reason);
    details.push(detail);
  };

  const { proof } = parsed;

  const actualSourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    source: parsed.source,
    ...(parsed.setReducerSource !== undefined ? { setReducerSource: parsed.setReducerSource } : {}),
  });
  if (parsed.sourceDigest !== actualSourceDigest || proof.sourceDigest !== actualSourceDigest) {
    addReason('source-digest-mismatch', 'Capability source does not match its recorded sourceDigest.');
  }

  const actualProofDigest = computeCapabilityProofDigest(proof);
  if (proof.proofDigest !== actualProofDigest) {
    addReason('proof-digest-mismatch', 'Proof payload does not match its recorded proofDigest.');
  }

  if (
    proof.languageVersion !== CAPABILITY_RUNTIME_ID
    || proof.stdRevision !== CAPABILITY_STD_REVISION
    || proof.runtimeDigest !== expectedRuntimeDigest
  ) {
    addReason('runtime-digest-mismatch', 'Runtime language, std revision, or runtimeDigest has changed.');
  }

  if (proof.status !== 'proven') {
    addReason('proof-not-proven', `Saved proof status is '${proof.status}', not 'proven'.`);
  }

  const normalized = normalizeVerificationPhotos(photos);
  if (!normalized) {
    addReason(
      'no-expected-answers',
      'no expected answers: verification requires split samples and held-out entries with expected answers.',
    );
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  const callerTask = options?.task ?? normalized.task;
  const callerMaskThresholds = options?.maskThresholds ?? callerTask?.maskThresholds;
  const callerThresholdPolicy = options?.thresholdPolicy ?? callerTask?.thresholdPolicy;

  let resolvedPolicy: ResolvedMaskThresholdPolicy | null = null;
  if (proof.taskKind === 'mask') {
    const policyRes = resolveMaskThresholdPolicy({
      maskThresholds: callerMaskThresholds,
      thresholdPolicy: callerThresholdPolicy,
    });
    if (!policyRes.ok) {
      addReason('invalid-threshold-policy', `Verification threshold policy refused: ${policyRes.reason}.`);
    } else {
      resolvedPolicy = policyRes.policy;
    }
  } else if (callerMaskThresholds !== undefined || callerThresholdPolicy !== undefined) {
    addReason('invalid-threshold-policy', 'Mask threshold overrides/policy cannot be supplied for non-mask tasks.');
  }

  if (callerTask?.kind !== undefined && callerTask.kind !== proof.taskKind) {
    addReason('task-digest-mismatch', `Caller task kind '${callerTask.kind}' differs from proof '${proof.taskKind}'.`);
  }

  if (
    proof.samples.length === 0
    || proof.heldOut.length < CAPABILITY_MIN_HELD_OUT_PHOTOS
    || proof.samples.length !== proof.samplePhotoDigests.length
    || proof.heldOut.length !== proof.heldOutPhotoDigests.length
  ) {
    addReason('photo-set-mismatch', 'Proof sample or held-out photo records are incomplete.');
  }

  if (
    normalized.samples.length !== proof.samples.length
    || normalized.heldOut.length !== proof.heldOut.length
  ) {
    addReason('photo-set-mismatch', 'Provided sample or held-out count does not match the proof.');
  }

  const missingExpected = normalized.samples.some((e) => e.expected === undefined)
    || normalized.heldOut.some((e) => e.expected === undefined);
  if (missingExpected) {
    addReason(
      'no-expected-answers',
      'no expected answers: every sample and held-out photo must supply its expected answer for verification.',
    );
  }

  // Validate photo rasters, digests, expected answers, cross-split disjointness, and near-duplicates.
  const sampleDigestEntries: CapabilityTaskDigestEntry[] = [];
  const heldOutDigestEntries: CapabilityTaskDigestEntry[] = [];
  const sampleDigestSet = new Set<string>();
  const sampleThumbs: Float64Array[] = [];
  const computedHeldOutLookAlike: boolean[] = [];

  if (
    !missingExpected
    && normalized.samples.length === proof.samples.length
    && normalized.heldOut.length === proof.heldOut.length
  ) {
    for (let i = 0; i < normalized.samples.length; i += 1) {
      const entry = normalized.samples[i]!;
      const rec = proof.samples[i]!;
      const expectedDigest = proof.samplePhotoDigests[i]!;
      if (
        !(entry.photo.rgba instanceof Uint8Array)
        || entry.photo.rgba.byteLength !== entry.photo.width * entry.photo.height * 4
      ) {
        addReason('photo-set-mismatch', `sample[${i}] has invalid RGBA8 raster bytes.`);
        continue;
      }
      const actualPhotoDigest = computeCapabilityPhotoDigest(entry.photo);
      sampleDigestSet.add(actualPhotoDigest);
      if (
        actualPhotoDigest !== rec.photoDigest
        || actualPhotoDigest !== expectedDigest
        || entry.photo.width !== rec.width
        || entry.photo.height !== rec.height
      ) {
        addReason('photo-set-mismatch', `sample[${i}] ('${entry.photo.id}') digest or dimensions differ from proof.`);
      }
      const expected = entry.expected!;
      if (expected.kind !== proof.taskKind) {
        addReason('invalid-task', `sample[${i}] expected kind '${expected.kind}' differs from task '${proof.taskKind}'.`);
      } else {
        const expErr = validateExpectedAnswer(expected, entry.photo.width, entry.photo.height);
        if (expErr !== null) {
          addReason('invalid-task', `sample[${i}] expected answer invalid: ${expErr}.`);
        } else {
          sampleDigestEntries.push({
            photoDigest: actualPhotoDigest,
            width: entry.photo.width,
            height: entry.photo.height,
            expected,
          });
        }
      }
      sampleThumbs.push(computePhotoGrayscaleThumbnail96(entry.photo));
    }

    let distinctHeldOut = 0;
    let heldOutPositives = 0;
    let heldOutNegatives = 0;
    let distinctHeldOutPositives = 0;

    for (let i = 0; i < normalized.heldOut.length; i += 1) {
      const entry = normalized.heldOut[i]!;
      const rec = proof.heldOut[i]!;
      const expectedDigest = proof.heldOutPhotoDigests[i]!;
      if (
        !(entry.photo.rgba instanceof Uint8Array)
        || entry.photo.rgba.byteLength !== entry.photo.width * entry.photo.height * 4
      ) {
        addReason('photo-set-mismatch', `heldOut[${i}] has invalid RGBA8 raster bytes.`);
        continue;
      }
      const actualPhotoDigest = computeCapabilityPhotoDigest(entry.photo);
      if (sampleDigestSet.has(actualPhotoDigest)) {
        addReason('photo-split-overlap', `heldOut[${i}] ('${entry.photo.id}') has the same content digest as a sample photo.`);
      }
      if (
        actualPhotoDigest !== rec.photoDigest
        || actualPhotoDigest !== expectedDigest
        || entry.photo.width !== rec.width
        || entry.photo.height !== rec.height
      ) {
        addReason('photo-set-mismatch', `heldOut[${i}] ('${entry.photo.id}') digest or dimensions differ from proof.`);
      }

      const thumb = computePhotoGrayscaleThumbnail96(entry.photo);
      let lookAlike = false;
      for (let s = 0; s < sampleThumbs.length; s += 1) {
        if (isNearDuplicatePhoto96(thumb, sampleThumbs[s]!)) {
          lookAlike = true;
          break;
        }
      }
      computedHeldOutLookAlike.push(lookAlike);
      if (rec.lookAlike !== lookAlike) {
        addReason('photo-set-mismatch', `heldOut[${i}] lookAlike=${lookAlike} differs from proof (${rec.lookAlike}).`);
      }
      if (!lookAlike) distinctHeldOut += 1;

      const expected = entry.expected!;
      if (expected.kind !== proof.taskKind) {
        addReason('invalid-task', `heldOut[${i}] expected kind '${expected.kind}' differs from task '${proof.taskKind}'.`);
      } else {
        const expErr = validateExpectedAnswer(expected, entry.photo.width, entry.photo.height);
        if (expErr !== null) {
          addReason('invalid-task', `heldOut[${i}] expected answer invalid: ${expErr}.`);
        } else {
          heldOutDigestEntries.push({
            photoDigest: actualPhotoDigest,
            width: entry.photo.width,
            height: entry.photo.height,
            expected,
          });
          const polarity = classifyExpectedPolarity(expected);
          if (polarity === 'positive') {
            heldOutPositives += 1;
            if (!lookAlike) distinctHeldOutPositives += 1;
          } else if (polarity === 'negative') {
            heldOutNegatives += 1;
          }
        }
      }
    }

    if (distinctHeldOut !== proof.distinctHeldOut || distinctHeldOut < CAPABILITY_MIN_HELD_OUT_PHOTOS) {
      addReason(
        'insufficient-held-out',
        `distinctHeldOut=${distinctHeldOut} (proof=${proof.distinctHeldOut}) is below minimum ${CAPABILITY_MIN_HELD_OUT_PHOTOS}.`,
      );
    }
    if (proof.taskKind === 'mask' || proof.taskKind === 'verdict') {
      if (heldOutPositives < 1 || heldOutNegatives < 1) {
        addReason('insufficient-held-out', 'Held-out split must contain at least one positive and one negative photo.');
      } else if (distinctHeldOutPositives < 1) {
        addReason('insufficient-held-out', 'too few distinct held-out positives.');
      }
    }

    if (
      reasons.length === 0
      && sampleDigestEntries.length === normalized.samples.length
      && heldOutDigestEntries.length === normalized.heldOut.length
    ) {
      const effectiveRegionBound = proof.taskKind === 'mask'
        ? (callerTask?.regionBound ? projectRegionBound(callerTask.regionBound) ?? undefined : proof.regionBound)
        : undefined;
      const effectiveMeasurementSpec = proof.taskKind === 'measure'
        ? (callerTask?.measurementSpec ? projectMeasurementSpec(callerTask.measurementSpec) ?? undefined : proof.measurementSpec)
        : undefined;
      const effectiveOutputKind: CapabilityOutputKind = proof.taskKind === 'mask' && callerTask?.maskKind !== undefined
        ? callerTask.maskKind
        : proof.outputKind;
      const effectiveStage: CapabilityStage = proof.taskKind === 'mask' && callerTask?.maskKind !== undefined
        ? (callerTask.maskKind === 'exclusion-mask' ? 'pre-subject' : 'post-subject')
        : proof.stage;

      const actualTaskDigest = computeCapabilityTaskDigest({
        taskKind: proof.taskKind,
        outputKind: effectiveOutputKind,
        stage: effectiveStage,
        regionBound: effectiveRegionBound,
        measurementSpec: effectiveMeasurementSpec,
        thresholdPolicyName: resolvedPolicy ? resolvedPolicy.policyName : null,
        maskThresholds: resolvedPolicy ? resolvedPolicy.thresholds : undefined,
        samples: sampleDigestEntries,
        heldOut: heldOutDigestEntries,
      });
      if (actualTaskDigest !== proof.taskDigest) {
        addReason('task-digest-mismatch', 'Task definition, threshold policy, or expected answers do not match proof.taskDigest.');
      }
    }
  }

  // Never execute tampered source or mismatched runtime/task/photo inputs.
  if (reasons.length > 0) {
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  try {
    const runUnit = compileCapabilityUnit(parsed.source, 'run', 0);
    if (parsed.setReducerSource !== undefined) {
      compileCapabilityUnit(parsed.setReducerSource, 'reduceSet', runUnit.nextVarIndex);
    }
  } catch {
    addReason('compile-failed', 'Saved capability source no longer compiles under the active compiler.');
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  const openSandbox: CapabilitySandboxFactory | null = options?.openSandbox
    ?? (typeof document !== 'undefined' ? (def) => openBrowserCapabilitySandbox(def) : null);
  if (!openSandbox) {
    addReason('sandbox-unavailable', 'No capability sandbox factory was provided in a non-browser environment.');
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  let def: CapabilityDefinition;
  try {
    def = buildSandboxCapabilityDefinition({
      capabilityId: parsed.capabilityId,
      name: parsed.name,
      description: proof.taskSentence,
      stage: proof.stage,
      inputKind: proof.inputKind,
      outputKind: proof.outputKind,
      regionBound: proof.regionBound,
      measurementSpec: proof.measurementSpec,
      limits: proof.limits,
      source: parsed.source,
      setReducerSource: parsed.setReducerSource,
    });
  } catch {
    addReason('invalid-saved-capability', 'Could not build sandbox definition from saved capability.');
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  let session: CapabilitySandboxSession;
  try {
    session = await openSandbox(def);
  } catch {
    addReason('sandbox-unavailable', 'Capability sandbox failed to open during proof verification.');
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

  try {
    let summaryBytes: Uint8Array | undefined;
    if (proof.inputKind === 'photo-and-set-summary') {
      const edge = CAPABILITY_SET_REDUCTION_EDGE;
      const stacked = new Uint8Array(normalized.samples.length * edge * edge * 4);
      for (let i = 0; i < normalized.samples.length; i += 1) {
        const p = normalized.samples[i]!.photo;
        const thumb = resampleRgba8Deterministic(p.rgba, p.width, p.height, edge, edge);
        stacked.set(thumb, i * edge * edge * 4);
      }
      const reduced = await session.reduceSet({
        count: normalized.samples.length,
        width: edge,
        height: edge,
        rgba: stacked,
      });
      summaryBytes = reduced.summary;
      const actualSummaryDigest = computeCapabilitySetSummaryDigest(summaryBytes);
      if (actualSummaryDigest !== proof.setSummaryDigest) {
        addReason('set-summary-digest-mismatch', 'Re-executed set summary digest differs from proof.');
      }
    }

    const verifySplit = async (
      entries: readonly CapabilityVerificationSampleEntry[],
      recorded: readonly CapabilityProofPhotoRecord[],
      label: string,
    ): Promise<void> => {
      for (let i = 0; i < recorded.length; i += 1) {
        const entry = entries[i]!;
        const rec = recorded[i]!;
        const exec = await session.executePhoto(entry.photo, summaryBytes);
        const actualOutputDigest = computeCapabilityOutputDigest(exec.result);
        const actualFuelUsed = Math.max(0, proof.limits.maxFuel - exec.fuelRemaining);

        if (actualOutputDigest !== rec.outputDigest) {
          addReason('output-digest-mismatch', `${label}[${i}] output digest differs from proof.`);
        }
        if (actualFuelUsed !== rec.fuelUsed) {
          addReason('fuel-mismatch', `${label}[${i}] fuelUsed=${actualFuelUsed} differs from proof (${rec.fuelUsed}).`);
        }
        const actualScore = scoreValidatedResult(
          exec.result,
          entry.photo.width,
          entry.photo.height,
          entry.expected!,
          resolvedPolicy ?? undefined,
        );
        if (!actualScore.passed || !scoresEqual(actualScore, rec.score)) {
          addReason('score-mismatch', `${label}[${i}] re-evaluated score failed or differs from proof.`);
        }
      }
    };

    await verifySplit(normalized.samples, proof.samples, 'sample');
    await verifySplit(normalized.heldOut, proof.heldOut, 'heldOut');
  } catch {
    addReason('execution-failed', 'Sandbox execution failed during proof verification.');
  } finally {
    try {
      await session.close();
    } catch {
      // Never allow sandbox teardown errors to reject verification.
    }
  }

  return Object.freeze({
    status: reasons.length === 0 ? 'valid' : 'stale',
    valid: reasons.length === 0,
    reasons: Object.freeze(reasons),
    details: Object.freeze(details),
    runtimeDigest: expectedRuntimeDigest,
  });
}
