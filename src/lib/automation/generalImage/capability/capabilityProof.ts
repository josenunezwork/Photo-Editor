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
import { CapabilityCompileError, compileCapabilityUnit } from './capabilityCompiler';
import {
  buildCapabilityDefinition,
  CAPABILITY_HARD_CEILINGS,
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_SANDBOX_ERROR_MESSAGES,
  CAPABILITY_STD_REVISION,
  CAPABILITY_VERDICT_REASONS,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  computeCapabilityDigest,
  computeCapabilitySourceDigest,
  isSupportedCapabilityStdRevision,
  maxChangedFractionForOutputKind,
  parseCapabilityDefinition,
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
  type CapabilitySandboxErrorCode,
  type CapabilitySelfTest,
  type CapabilityStage,
  type CapabilityStdRevision,
  type CapabilityValidatedResult,
} from './capabilityProtocol';
import {
  CAPABILITY_RUNTIME_FILE_DIGESTS,
  CAPABILITY_RUNTIME_SOURCE_FILES,
} from './capabilityRuntimeManifest';
import {
  CAPABILITY_MIN_HELD_OUT_PHOTOS,
  classifyExpectedPolarity,
  cloneExpectedAnswerFrozen,
  computePhotoGrayscaleThumbnail96,
  copyByteInput,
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
  type CapabilityExpectedAnswer,
  type CapabilityMaskBoxTargetMode,
  type CapabilityMaskScore,
  type CapabilityMaskThresholds,
  type CapabilityMeasureScore,
  type CapabilityPhotoScore,
  type CapabilityThresholdPolicy,
  type CapabilityVerdictScore,
  type ResolvedMaskThresholdPolicy,
} from './capabilityScoring';

// SECTION MAP (ADR 0068 — deliberately large; do not split for size)
//   1. Schema, limits and record shapes — Saved-capability schema, size caps and the proof and verification types.
//   2. Untrusted text checks — Credential scan and duplicate-key-aware JSON reading for saved records.
//   3. Digests and canonical encoding — Photo, task and proof digests and the deterministic proof bytes.
//   4. Saved record build and strict parse — Builds a saved capability and parses one from untrusted input.
//   5. Frozen task and shared run-and-score — Copies the caller task once and runs and scores a program for authoring and verification.
//   6. Proof verification — Replays a saved program against the caller task and reports valid or stale.
// Search for "── N." to jump. Readers that parse this file as text: none.

// ── 1. Schema, limits and record shapes ────────────────────────────────────────

export const SAVED_CAPABILITY_SCHEMA = 'saved-capability-proof-v1' as const;
export const CAPABILITY_PROOF_SCHEMA = 'capability-proof-v1' as const;
export const CAPABILITY_PROOF_DIGEST_DOMAIN = 'capability-proof-v1' as const;
export const CAPABILITY_RUNTIME_DIGEST_DOMAIN = 'capability-runtime-v2' as const;
export const CAPABILITY_TASK_DIGEST_DOMAIN = 'capability-task-v1' as const;
export const CAPABILITY_REFERENCE_MASK_DIGEST_DOMAIN = 'capability-reference-mask-v1' as const;
export const CAPABILITY_PROTECTED_MASK_DIGEST_DOMAIN = 'capability-protected-mask-v1' as const;
export const CAPABILITY_PHOTO_DIGEST_DOMAIN = 'capability-photo-rgba8-v1' as const;
export const CAPABILITY_SET_SUMMARY_DIGEST_DOMAIN = 'capability-set-summary-v1' as const;
export const CAPABILITY_SET_REDUCTION_EDGE = 256 as const;

export const MAX_SAVED_CAPABILITY_JSON_BYTES = 512 * 1024;
export const MAX_PROOF_PHOTOS_PER_SPLIT = 256;
export const MAX_PROOF_ATTEMPTS = 16;

// Literal ceilings mirror `CAPABILITY_HARD_CEILINGS` so module evaluation stays TDZ-safe
// regardless of whether `capabilityProtocol.ts` or `capabilityProof.ts` is imported first.
export const DEFAULT_CAPABILITY_EXECUTION_LIMITS: CapabilityLimits = Object.freeze({
  maxCodeBytes: 16_384,
  maxMemoryBytes: 96 * 1024 * 1024,
  maxFuel: 45_000_000,
  maxMilliseconds: 500,
});

const RUNTIME_DIGEST_JSON_BUDGET: CanonicalJsonBudget = Object.freeze({
  maxDepth: 10,
  maxNodes: 300_000,
  maxStringCodeUnits: 48_000,
  maxUtf8Bytes: 256 * 1024,
});

const verifiedSavedEmptySelfTestDefs = new WeakSet<CapabilityDefinition>();

/**
 * Read-only predicate used by `capabilityProtocol.parseCapabilityDefinition` to recognize exact
 * frozen `CapabilityDefinition` objects minted privately inside `verifyAndOpenSavedCapabilitySandbox`
 * after proof verification succeeds. No minting function is exported anywhere.
 */
export function isVerifiedSavedEmptySelfTestDefinition(value: unknown): value is CapabilityDefinition {
  return typeof value === 'object'
    && value !== null
    && verifiedSavedEmptySelfTestDefs.has(value as CapabilityDefinition);
}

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
  readonly stdRevision: CapabilityStdRevision;
  readonly runtimeDigest: string;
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

/**
 * Non-authoritative display-only string carried on a saved capability for UI presentation.
 * Excluded from `sourceDigest` and `proofDigest`, never read by `verifyCapabilityProof`, and
 * credential-scanned and length-capped by `parseSavedCapability`.
 */
export type SavedCapabilityDisplayOnly<T extends string = string> = T & {
  readonly __savedCapabilityDisplayOnly?: true;
};

export const SAVED_CAPABILITY_DISPLAY_LIMITS = Object.freeze({
  maxCapabilityIdChars: 64,
  maxNameChars: 60,
  maxSentenceChars: 240,
});

export interface SavedCapability {
  readonly schema: typeof SAVED_CAPABILITY_SCHEMA;
  /** Display-only identifier (outside `proofDigest`; never read by verification). */
  readonly capabilityId?: SavedCapabilityDisplayOnly;
  /** Display-only short label (<= 60 chars, outside `proofDigest`; never read by verification). */
  readonly name?: SavedCapabilityDisplayOnly;
  /** Display-only plain sentence (<= 240 chars, outside `proofDigest`; never read by verification). */
  readonly sentence?: SavedCapabilityDisplayOnly;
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
  | 'duplicate-photo-digest'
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
  readonly kind: CapabilityTaskKind;
  readonly sentence?: string;
  readonly capabilityId?: string;
  readonly name?: string;
  readonly maskKind?: 'exclusion-mask' | 'subject-mask';
  readonly regionBound?: CapabilityRegionBound;
  readonly maskMustStayNearCover?: boolean;
  readonly negativesMustBeEmpty?: boolean;
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly useSetSummary?: boolean;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
  readonly thresholdPolicy?: CapabilityThresholdPolicy;
  readonly limits?: Partial<CapabilityLimits>;
}

export type CapabilityVerificationPhotoInput =
  | readonly CapabilityNamedPhoto[]
  | {
      readonly samples: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
      readonly heldOut: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
      readonly task?: CapabilityVerificationTaskSpec;
    };

export interface CapabilityProofVerificationRuntimeOptions {
  readonly openSandbox?: CapabilitySandboxFactory;
  /** Override for tests checking stale-on-runtime-change; defaults to `CAPABILITY_RUNTIME_DIGEST`. */
  readonly expectedRuntimeDigest?: string;
  readonly limits?: Partial<CapabilityLimits>;
}

export interface CapabilityProofVerificationOptions extends CapabilityProofVerificationRuntimeOptions {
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

// ── 2. Untrusted text checks ────────────────────────────────────────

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
      runtime: 'capability-js-v1',
      stdRevision: 'capability-std-v2',
      files,
    },
    RUNTIME_DIGEST_JSON_BUDGET,
  );
  const digest = sha256Utf8Sync(payload, CAPABILITY_RUNTIME_DIGEST_DOMAIN);
  if (isDefault) cachedDefaultRuntimeDigest = digest;
  return digest;
}

export const CAPABILITY_RUNTIME_DIGEST: string = computeCapabilityRuntimeDigest();

// ── 3. Digests and canonical encoding ────────────────────────────────────────

export function computeCapabilityPhotoDigest(photo: CapabilityPhotoInput): string {
  const rgba = copyByteInput(photo.rgba);
  if (!rgba) throw new RangeError('Invalid RGBA8 byte view for photo digest.');
  const buf = new Uint8Array(8 + rgba.byteLength);
  const view = new DataView(buf.buffer);
  view.setUint32(0, photo.width >>> 0, false);
  view.setUint32(4, photo.height >>> 0, false);
  buf.set(rgba, 8);
  return sha256BytesSync(buf, CAPABILITY_PHOTO_DIGEST_DOMAIN);
}

export function computeCapabilitySetSummaryDigest(summary: Uint8Array): string {
  const bytes = copyByteInput(summary);
  if (!bytes) throw new RangeError('Invalid byte view for set summary digest.');
  return sha256BytesSync(bytes, CAPABILITY_SET_SUMMARY_DIGEST_DOMAIN);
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
    const protectedBoxes = (expected.protectedBoxes ?? []).map((b) => {
      const p = projectMaskBox(b);
      if (!p) throw new Error('Invalid protected box during task digest canonicalization.');
      return { x: p.x, y: p.y, width: p.width, height: p.height };
    });
    const referenceMaskDigest = expected.referenceMask !== undefined
      ? sha256BytesSync(expected.referenceMask, CAPABILITY_REFERENCE_MASK_DIGEST_DOMAIN)
      : null;
    const protectedMaskDigest = expected.protectedMask !== undefined
      ? sha256BytesSync(expected.protectedMask, CAPABILITY_PROTECTED_MASK_DIGEST_DOMAIN)
      : null;
    return {
      kind: 'mask',
      expectEmpty: expected.expectEmpty === true,
      referenceMaskDigest,
      mustCoverBoxes,
      mustStayClearBoxes,
      protectedMaskDigest,
      protectedBoxes,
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
  readonly maskMustStayNearCover?: boolean;
  readonly negativesMustBeEmpty?: boolean;
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly thresholdPolicyName: string | null;
  readonly maskThresholds?: CapabilityMaskThresholds;
  readonly limits?: CapabilityLimits;
  readonly samples: readonly CapabilityTaskDigestEntry[];
  readonly heldOut: readonly CapabilityTaskDigestEntry[];
}): string {
  const regionBound = input.regionBound !== undefined
    ? projectRegionBound(
        input.regionBound,
        input.outputKind === 'subject-mask' ? 'subject-mask' : 'exclusion-mask',
      )
    : undefined;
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
      ...(input.taskKind === 'mask'
        ? {
            maskMustStayNearCover: Boolean(input.maskMustStayNearCover === true),
            negativesMustBeEmpty: Boolean(input.negativesMustBeEmpty === true),
            ...(input.boxTargetMode === 'non-background-ink' ? { boxTargetMode: 'non-background-ink' } : {}),
          }
        : {}),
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
      ...(input.limits
        ? {
            limits: {
              maxCodeBytes: input.limits.maxCodeBytes,
              maxMemoryBytes: input.limits.maxMemoryBytes,
              maxFuel: input.limits.maxFuel,
              maxMilliseconds: input.limits.maxMilliseconds,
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
    ...(proof.maskMustStayNearCover !== undefined
      ? { maskMustStayNearCover: Boolean(proof.maskMustStayNearCover) }
      : {}),
    ...(proof.negativesMustBeEmpty !== undefined
      ? { negativesMustBeEmpty: Boolean(proof.negativesMustBeEmpty) }
      : {}),
    ...(proof.boxTargetMode !== undefined
      ? { boxTargetMode: proof.boxTargetMode }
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
    ...(input.maskMustStayNearCover !== undefined
      ? { maskMustStayNearCover: Boolean(input.maskMustStayNearCover) }
      : {}),
    ...(input.negativesMustBeEmpty !== undefined
      ? { negativesMustBeEmpty: Boolean(input.negativesMustBeEmpty) }
      : {}),
    ...(input.boxTargetMode !== undefined
      ? { boxTargetMode: input.boxTargetMode }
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

// ── 4. Saved record build and strict parse ────────────────────────────────────────

export function buildSavedCapability(input: {
  readonly capabilityId?: SavedCapabilityDisplayOnly;
  readonly name?: SavedCapabilityDisplayOnly;
  readonly sentence?: SavedCapabilityDisplayOnly;
  readonly source: string;
  readonly setReducerSource?: string;
  readonly proof: CapabilityProof;
}): SavedCapability {
  const sourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: input.proof.stdRevision,
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
  });
  const candidate: SavedCapability = Object.freeze({
    schema: SAVED_CAPABILITY_SCHEMA,
    ...(input.capabilityId !== undefined ? { capabilityId: input.capabilityId } : {}),
    ...(input.name !== undefined ? { name: input.name } : {}),
    ...(input.sentence !== undefined ? { sentence: input.sentence } : {}),
    source: input.source,
    ...(input.setReducerSource !== undefined ? { setReducerSource: input.setReducerSource } : {}),
    sourceDigest,
    proof: input.proof,
  });
  const parsed = parseSavedCapability(candidate);
  if (!parsed) {
    throw new Error('Invalid saved capability artifact.');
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
    ...(saved.capabilityId !== undefined ? { capabilityId: saved.capabilityId } : {}),
    ...(saved.name !== undefined ? { name: saved.name } : {}),
    ...(saved.sentence !== undefined ? { sentence: saved.sentence } : {}),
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

/**
 * Projects an untrusted saved capability onto its executable fields (`schema`, `source`,
 * `setReducerSource`, `sourceDigest`, `proof`), excluding display-only metadata (`capabilityId`,
 * `name`, `sentence`) so display edits or overlength labels never affect verification while unknown
 * keys and getters are still rejected fail-closed.
 */
function parseExecutableSavedCapability(value: unknown): SavedCapability | null {
  const rec = readExactDataRecord(value, {
    required: ['schema', 'source', 'sourceDigest', 'proof'],
    optional: ['setReducerSource', 'capabilityId', 'name', 'sentence'],
  });
  if (!rec) return null;
  const executableProjection: Record<string, unknown> = {
    schema: rec.schema,
    source: rec.source,
    sourceDigest: rec.sourceDigest,
    proof: rec.proof,
    ...(rec.setReducerSource !== undefined ? { setReducerSource: rec.setReducerSource } : {}),
  };
  return parseSavedCapabilityStructure(executableProjection, false);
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
    required: ['schema', 'source', 'sourceDigest', 'proof'],
    optional: ['setReducerSource', 'capabilityId', 'name', 'sentence'],
  });
  if (!rec) return null;
  if (rec.schema !== SAVED_CAPABILITY_SCHEMA) return null;
  let displayCapabilityId: SavedCapabilityDisplayOnly | undefined;
  if (rec.capabilityId !== undefined) {
    if (!isCapabilityId(rec.capabilityId) || containsCredentialShapedString(rec.capabilityId)) return null;
    displayCapabilityId = rec.capabilityId;
  }
  let displayName: SavedCapabilityDisplayOnly | undefined;
  if (rec.name !== undefined) {
    if (
      !isPlainSingleLine(rec.name, SAVED_CAPABILITY_DISPLAY_LIMITS.maxNameChars)
      || containsCredentialShapedString(rec.name)
    ) {
      return null;
    }
    displayName = rec.name;
  }
  let displaySentence: SavedCapabilityDisplayOnly | undefined;
  if (rec.sentence !== undefined) {
    if (
      !isPlainSingleLine(rec.sentence, SAVED_CAPABILITY_DISPLAY_LIMITS.maxSentenceChars)
      || containsCredentialShapedString(rec.sentence)
    ) {
      return null;
    }
    displaySentence = rec.sentence;
  }
  if (typeof rec.source !== 'string' || rec.source.trim().length === 0) return null;
  if (!isSha256Hex(rec.sourceDigest)) return null;
  if (rec.setReducerSource !== undefined && (typeof rec.setReducerSource !== 'string' || rec.setReducerSource.trim().length === 0)) {
    return null;
  }

  const proofRec = readExactDataRecord(rec.proof, {
    required: [
      'schema', 'languageVersion', 'stdRevision', 'runtimeDigest', 'taskDigest',
      'taskKind', 'outputKind', 'inputKind', 'stage',
      'thresholdPolicyName', 'limits', 'sourceDigest', 'setSummaryDigest',
      'status', 'attemptsUsed', 'distinctHeldOut',
      'samplePhotoDigests', 'heldOutPhotoDigests', 'samples', 'heldOut', 'proofDigest',
    ],
    optional: ['regionBound', 'maskMustStayNearCover', 'negativesMustBeEmpty', 'boxTargetMode', 'measurementSpec', 'maskThresholds'],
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
    if (!isSupportedCapabilityStdRevision(proofRec.stdRevision)) return null;
  }
  if (!isSha256Hex(proofRec.runtimeDigest) || !isSha256Hex(proofRec.taskDigest)) return null;
  if (proofRec.taskKind !== 'mask' && proofRec.taskKind !== 'measure' && proofRec.taskKind !== 'verdict') return null;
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
  let maskMustStayNearCover: boolean | undefined;
  let negativesMustBeEmpty: boolean | undefined;
  let boxTargetMode: CapabilityMaskBoxTargetMode | undefined;
  let maskThresholds: CapabilityMaskThresholds | undefined;
  if (proofRec.taskKind === 'mask') {
    const rb = readExactDataRecord(proofRec.regionBound, { required: ['scope', 'maxChangedFraction'] });
    if (!rb) return null;
    const projectedRb = projectRegionBound(
      rb,
      proofRec.outputKind === 'subject-mask' ? 'subject-mask' : 'exclusion-mask',
    );
    if (!projectedRb) return null;
    regionBound = projectedRb;

    if (typeof proofRec.maskMustStayNearCover !== 'boolean') return null;
    maskMustStayNearCover = proofRec.maskMustStayNearCover;

    if (typeof proofRec.negativesMustBeEmpty !== 'boolean') return null;
    negativesMustBeEmpty = proofRec.negativesMustBeEmpty;

    if (proofRec.boxTargetMode !== undefined) {
      if (proofRec.boxTargetMode !== 'full-box' && proofRec.boxTargetMode !== 'non-background-ink') return null;
      boxTargetMode = proofRec.boxTargetMode;
    }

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
    if (
      proofRec.regionBound !== undefined
      || proofRec.maskMustStayNearCover !== undefined
      || proofRec.negativesMustBeEmpty !== undefined
      || proofRec.boxTargetMode !== undefined
      || proofRec.maskThresholds !== undefined
    ) {
      return null;
    }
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
    // Exact duplicate photos within samples are refused.
    if (sampleDigestSet.has(d)) return null;
    samplePhotoDigests.push(d);
    sampleDigestSet.add(d);
  }
  const heldOutPhotoDigests: string[] = [];
  const heldOutDigestSet = new Set<string>();
  for (let i = 0; i < rawHeldOutDigests.length; i += 1) {
    const d = rawHeldOutDigests[i];
    if (!isSha256Hex(d)) return null;
    // Samples and held-out must be disjoint, and exact duplicates within held-out are refused.
    if (sampleDigestSet.has(d) || heldOutDigestSet.has(d)) return null;
    heldOutPhotoDigests.push(d);
    heldOutDigestSet.add(d);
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
  // Because distinctHeldOut counts similarity families within held-out, it can never exceed the
  // non-sample-look-alike row count and must meet the minimum floor; verification recomputes the
  // exact family count from pixel rasters.
  if (proofRec.status === 'proven') {
    if (samples.length === 0 || samples.length !== samplePhotoDigests.length) return null;
    if (heldOut.length < CAPABILITY_MIN_HELD_OUT_PHOTOS || heldOut.length !== heldOutPhotoDigests.length) return null;
    if (proofRec.inputKind === 'photo-and-set-summary' && proofRec.setSummaryDigest === null) return null;
    if (proofRec.inputKind === 'photo-rgba8' && proofRec.setSummaryDigest !== null) return null;
    for (let i = 0; i < samples.length; i += 1) {
      if (!samples[i]!.passed || !samples[i]!.score.passed) return null;
    }
    let nonLookAlikeRows = 0;
    for (let i = 0; i < heldOut.length; i += 1) {
      const row = heldOut[i]!;
      if (!row.passed || !row.score.passed) return null;
      if (row.lookAlike === false) nonLookAlikeRows += 1;
    }
    if (proofRec.distinctHeldOut > nonLookAlikeRows) return null;
    if (proofRec.distinctHeldOut < CAPABILITY_MIN_HELD_OUT_PHOTOS) return null;
  }

  const proof: CapabilityProof = Object.freeze({
    schema: proofRec.schema,
    languageVersion: proofRec.languageVersion as typeof CAPABILITY_RUNTIME_ID,
    stdRevision: proofRec.stdRevision as CapabilityStdRevision,
    runtimeDigest: proofRec.runtimeDigest,
    taskDigest: proofRec.taskDigest,
    taskKind: proofRec.taskKind,
    outputKind: proofRec.outputKind,
    inputKind: proofRec.inputKind,
    stage: proofRec.stage,
    ...(regionBound !== undefined ? { regionBound } : {}),
    ...(maskMustStayNearCover !== undefined ? { maskMustStayNearCover } : {}),
    ...(negativesMustBeEmpty !== undefined ? { negativesMustBeEmpty } : {}),
    ...(boxTargetMode !== undefined ? { boxTargetMode } : {}),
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
      stdRevision: proof.stdRevision,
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
    ...(displayCapabilityId !== undefined ? { capabilityId: displayCapabilityId } : {}),
    ...(displayName !== undefined ? { name: displayName } : {}),
    ...(displaySentence !== undefined ? { sentence: displaySentence } : {}),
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

const OWN = Object.prototype.hasOwnProperty;

// ── 5. Frozen task and shared run-and-score ────────────────────────────────────────

function readOwnProp(obj: unknown, key: string): { readonly present: boolean; readonly value: unknown } {
  if (typeof obj !== 'object' || obj === null) return { present: false, value: undefined };
  const desc = Object.getOwnPropertyDescriptor(obj, key);
  if (!desc || !OWN.call(desc, 'value')) return { present: false, value: undefined };
  return { present: true, value: desc.value };
}

function roundMs(ms: number): number {
  if (!Number.isFinite(ms) || ms < 0) return 0;
  return Math.round(ms * 1_000) / 1_000;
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

function deriveTaskCapabilityId(
  capabilityId: string | undefined,
  kind: CapabilityTaskKind,
  sentence: string,
): string {
  if (capabilityId && isCapabilityId(capabilityId)) {
    return String(capabilityId);
  }
  const slug = sentence
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  const base = `cap-${kind}-${slug || 'authored'}`.replace(/-+$/g, '');
  return base.length >= 3 ? base.slice(0, 64) : `cap-${kind}-authored`;
}

function deriveTaskCapabilityName(name: string | undefined, sentence: string): string {
  if (name && isPlainSingleLine(name.trim(), 60)) {
    return String(name.trim());
  }
  const clean = sentence.trim().replace(/[\u0000-\u001f\u007f]+/g, ' ').slice(0, 56).trim();
  return clean.length > 0 ? clean : 'Authored Capability';
}

export interface FrozenCapabilityTask {
  readonly kind: CapabilityTaskKind;
  readonly sentence: string;
  readonly capabilityId: string;
  readonly name: string;
  readonly outputKind: CapabilityOutputKind;
  readonly stage: CapabilityStage;
  readonly regionBound?: CapabilityRegionBound;
  readonly maskMustStayNearCover: boolean;
  readonly negativesMustBeEmpty: boolean;
  readonly boxTargetMode: CapabilityMaskBoxTargetMode;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly useSetSummary: boolean | undefined;
  readonly thresholdPolicy?: ResolvedMaskThresholdPolicy;
  readonly limits: CapabilityLimits;
}

export interface FrozenCapabilityPhotoEntry {
  readonly photo: CapabilityNamedPhoto;
  readonly photoDigest: string;
  readonly expected: CapabilityExpectedAnswer;
}

export interface FrozenCapabilityPhotoSplit {
  readonly samples: readonly FrozenCapabilityPhotoEntry[];
  readonly heldOut: readonly FrozenCapabilityPhotoEntry[];
  readonly samplePhotoDigests: readonly string[];
  readonly heldOutPhotoDigests: readonly string[];
  readonly heldOutLookAlike: readonly boolean[];
  readonly distinctHeldOut: number;
  readonly distinctHeldOutPositives: number;
  readonly heldOutPositives: number;
  readonly heldOutNegatives: number;
  readonly taskDigest: string;
  readonly getSampleSetRasters: () => CapabilitySetRastersInput;
}

export interface CapabilityProgramSource {
  readonly source: string;
  readonly setReducerSource?: string;
}

export interface RunAndScoreOptions {
  readonly openSandbox: CapabilitySandboxFactory;
  readonly runHeldOut: 'after-samples-pass-stop-on-first-failure' | 'always-all';
}

export type RunAndScoreOutcome =
  | {
      readonly outcome: 'compile-error';
      readonly inputKind: CapabilityInputKind;
      readonly reason: string;
      readonly compileError: {
        readonly unit: 'run' | 'reduceSet';
        readonly line: number;
        readonly message: string;
      };
    }
  | {
      readonly outcome: 'sandbox-open-failed';
      readonly inputKind: CapabilityInputKind;
      readonly reason: 'sandbox-open-failed';
    }
  | {
      readonly outcome: 'reduce-set-error';
      readonly inputKind: CapabilityInputKind;
      readonly runtimeError: {
        readonly code: CapabilitySandboxErrorCode;
        readonly message: string;
      };
    }
  | {
      readonly outcome: 'sample-runtime-error';
      readonly inputKind: CapabilityInputKind;
      readonly setSummaryDigest: string | null;
      readonly sampleRecords: readonly CapabilityProofPhotoRecord[];
      readonly runtimeError: {
        readonly photoId: string;
        readonly code: CapabilitySandboxErrorCode;
        readonly message: string;
      };
    }
  | {
      readonly outcome: 'held-out-runtime-error';
      readonly inputKind: CapabilityInputKind;
      readonly setSummaryDigest: string | null;
      readonly sampleRecords: readonly CapabilityProofPhotoRecord[];
      readonly heldOutRecords: readonly CapabilityProofPhotoRecord[];
      readonly runtimeError: {
        readonly photoId: string;
        readonly code: CapabilitySandboxErrorCode;
        readonly message: string;
      };
    }
  | {
      readonly outcome: 'completed';
      readonly inputKind: CapabilityInputKind;
      readonly setSummaryDigest: string | null;
      readonly sampleRecords: readonly CapabilityProofPhotoRecord[];
      readonly heldOutRecords: readonly CapabilityProofPhotoRecord[];
      readonly allSamplesPassed: boolean;
      readonly allHeldOutPassed: boolean;
    };

function resolveFrozenLimits(
  rawTaskLimits: unknown,
  rawRuntimeLimits?: unknown,
): CapabilityLimits | null {
  const readPartial = (raw: unknown): Partial<CapabilityLimits> | null => {
    if (raw === undefined) return {};
    if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
    const out: {
      maxCodeBytes?: number;
      maxMemoryBytes?: number;
      maxFuel?: number;
      maxMilliseconds?: number;
    } = {};
    const readField = (key: keyof CapabilityLimits): boolean => {
      const prop = readOwnProp(raw, key);
      if (!prop.present || prop.value === undefined) return true;
      if (typeof prop.value !== 'number' || !Number.isSafeInteger(prop.value)) return false;
      out[key] = prop.value;
      return true;
    };
    if (
      !readField('maxCodeBytes')
      || !readField('maxMemoryBytes')
      || !readField('maxFuel')
      || !readField('maxMilliseconds')
    ) {
      return null;
    }
    return out;
  };

  const taskPart = readPartial(rawTaskLimits);
  const runtimePart = readPartial(rawRuntimeLimits);
  if (!taskPart || !runtimePart) return null;

  const checkRanges = (lim: CapabilityLimits): boolean =>
    lim.maxCodeBytes >= 1
    && lim.maxCodeBytes <= CAPABILITY_HARD_CEILINGS.maxCodeBytes
    && lim.maxMemoryBytes >= CAPABILITY_HARD_CEILINGS.minMemoryBytes
    && lim.maxMemoryBytes <= CAPABILITY_HARD_CEILINGS.maxMemoryBytes
    && lim.maxFuel >= CAPABILITY_HARD_CEILINGS.minFuel
    && lim.maxFuel <= CAPABILITY_HARD_CEILINGS.maxFuel
    && lim.maxMilliseconds >= CAPABILITY_HARD_CEILINGS.minMilliseconds
    && lim.maxMilliseconds <= CAPABILITY_HARD_CEILINGS.maxMilliseconds;

  const taskEffective: CapabilityLimits = {
    maxCodeBytes: taskPart.maxCodeBytes ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxCodeBytes,
    maxMemoryBytes: taskPart.maxMemoryBytes ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxMemoryBytes,
    maxFuel: taskPart.maxFuel ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxFuel,
    maxMilliseconds: taskPart.maxMilliseconds ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxMilliseconds,
  };
  if (!checkRanges(taskEffective)) return null;

  const runtimeCheck: CapabilityLimits = {
    maxCodeBytes: runtimePart.maxCodeBytes ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxCodeBytes,
    maxMemoryBytes: runtimePart.maxMemoryBytes ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxMemoryBytes,
    maxFuel: runtimePart.maxFuel ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxFuel,
    maxMilliseconds: runtimePart.maxMilliseconds ?? DEFAULT_CAPABILITY_EXECUTION_LIMITS.maxMilliseconds,
  };
  if (!checkRanges(runtimeCheck)) return null;

  // Task limits are authoritative: runtime options can tighten limits further, never loosen them.
  return Object.freeze({
    maxCodeBytes: runtimePart.maxCodeBytes !== undefined
      ? Math.min(taskEffective.maxCodeBytes, runtimePart.maxCodeBytes)
      : taskEffective.maxCodeBytes,
    maxMemoryBytes: runtimePart.maxMemoryBytes !== undefined
      ? Math.min(taskEffective.maxMemoryBytes, runtimePart.maxMemoryBytes)
      : taskEffective.maxMemoryBytes,
    maxFuel: runtimePart.maxFuel !== undefined
      ? Math.min(taskEffective.maxFuel, runtimePart.maxFuel)
      : taskEffective.maxFuel,
    maxMilliseconds: runtimePart.maxMilliseconds !== undefined
      ? Math.min(taskEffective.maxMilliseconds, runtimePart.maxMilliseconds)
      : taskEffective.maxMilliseconds,
  });
}

/**
 * Snapshots and freezes a caller task specification at entry (own data properties only; zero
 * getters invoked; zero references retained to caller objects). Used identically by authoring
 * and proof verification.
 */
export function freezeCapabilityTask(
  rawTask: unknown,
  options: {
    readonly requireSentence: boolean;
    readonly runtimeLimits?: unknown;
    readonly maskThresholdsFallback?: unknown;
    readonly thresholdPolicyFallback?: unknown;
  },
):
  | { readonly ok: true; readonly task: FrozenCapabilityTask }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly staleReason: 'invalid-task' | 'invalid-threshold-policy';
    } {
  if (typeof rawTask !== 'object' || rawTask === null || Array.isArray(rawTask)) {
    return { ok: false, reason: 'invalid-task', staleReason: 'invalid-task' };
  }

  const kindProp = readOwnProp(rawTask, 'kind');
  if (kindProp.value !== 'mask' && kindProp.value !== 'measure' && kindProp.value !== 'verdict') {
    return { ok: false, reason: 'invalid-task-kind', staleReason: 'invalid-task' };
  }
  const kind: CapabilityTaskKind = kindProp.value;

  const sentenceProp = readOwnProp(rawTask, 'sentence');
  let sentence: string;
  if (sentenceProp.present && sentenceProp.value !== undefined) {
    if (
      typeof sentenceProp.value !== 'string'
      || sentenceProp.value.trim().length === 0
      || sentenceProp.value.trim().length > 240
      || /[\u0000-\u001f\u007f]/.test(sentenceProp.value)
    ) {
      return { ok: false, reason: 'invalid-task-sentence', staleReason: 'invalid-task' };
    }
    if (containsCredentialShapedString(sentenceProp.value)) {
      return { ok: false, reason: 'credential-in-task-sentence', staleReason: 'invalid-task' };
    }
    sentence = String(sentenceProp.value.trim());
  } else if (options.requireSentence) {
    return { ok: false, reason: 'invalid-task-sentence', staleReason: 'invalid-task' };
  } else {
    sentence = 'Verified capability task.';
  }

  const nameProp = readOwnProp(rawTask, 'name');
  let rawName: string | undefined;
  if (nameProp.present && nameProp.value !== undefined) {
    if (typeof nameProp.value !== 'string') {
      return { ok: false, reason: 'invalid-task-name', staleReason: 'invalid-task' };
    }
    if (containsCredentialShapedString(nameProp.value)) {
      return { ok: false, reason: 'credential-in-task-name', staleReason: 'invalid-task' };
    }
    rawName = String(nameProp.value);
  }

  const capIdProp = readOwnProp(rawTask, 'capabilityId');
  let rawCapabilityId: string | undefined;
  if (capIdProp.present && capIdProp.value !== undefined) {
    if (typeof capIdProp.value !== 'string') {
      return { ok: false, reason: 'invalid-capability-id', staleReason: 'invalid-task' };
    }
    if (containsCredentialShapedString(capIdProp.value)) {
      return { ok: false, reason: 'credential-in-capability-id', staleReason: 'invalid-task' };
    }
    rawCapabilityId = String(capIdProp.value);
  }

  const useSetProp = readOwnProp(rawTask, 'useSetSummary');
  let useSetSummary: boolean | undefined;
  if (useSetProp.present && useSetProp.value !== undefined) {
    if (typeof useSetProp.value !== 'boolean') {
      return { ok: false, reason: 'invalid-use-set-summary', staleReason: 'invalid-task' };
    }
    useSetSummary = useSetProp.value;
  }

  const taskLimitsProp = readOwnProp(rawTask, 'limits');
  const limits = resolveFrozenLimits(
    taskLimitsProp.present ? taskLimitsProp.value : undefined,
    options.runtimeLimits,
  );
  if (!limits) {
    return { ok: false, reason: 'invalid-sandbox-limits', staleReason: 'invalid-task' };
  }

  const rawMaskThresholdsProp = readOwnProp(rawTask, 'maskThresholds');
  const rawThresholdPolicyProp = readOwnProp(rawTask, 'thresholdPolicy');
  const rawMaskThresholds = rawMaskThresholdsProp.present && rawMaskThresholdsProp.value !== undefined
    ? rawMaskThresholdsProp.value
    : options.maskThresholdsFallback;
  const rawThresholdPolicy = rawThresholdPolicyProp.present && rawThresholdPolicyProp.value !== undefined
    ? rawThresholdPolicyProp.value
    : options.thresholdPolicyFallback;

  const maskNearProp = readOwnProp(rawTask, 'maskMustStayNearCover');
  const negEmptyProp = readOwnProp(rawTask, 'negativesMustBeEmpty');
  const boxTargetProp = readOwnProp(rawTask, 'boxTargetMode');
  const maskKindProp = readOwnProp(rawTask, 'maskKind');
  const regionBoundProp = readOwnProp(rawTask, 'regionBound');
  const measSpecProp = readOwnProp(rawTask, 'measurementSpec');

  const capabilityId = deriveTaskCapabilityId(rawCapabilityId, kind, sentence);
  const name = deriveTaskCapabilityName(rawName, sentence);

  if (kind === 'mask') {
    if (measSpecProp.present && measSpecProp.value !== undefined) {
      return { ok: false, reason: 'unexpected-measurement-spec', staleReason: 'invalid-task' };
    }
    const outputKind = maskKindProp.present && maskKindProp.value !== undefined
      ? maskKindProp.value
      : 'exclusion-mask';
    if (outputKind !== 'exclusion-mask' && outputKind !== 'subject-mask') {
      return { ok: false, reason: 'invalid-mask-kind', staleReason: 'invalid-task' };
    }
    const stage: CapabilityStage = outputKind === 'exclusion-mask' ? 'pre-subject' : 'post-subject';
    const regionBound = regionBoundProp.present && regionBoundProp.value !== undefined
      ? projectRegionBound(regionBoundProp.value, outputKind)
      : Object.freeze({
          scope: 'full-frame' as const,
          maxChangedFraction: maxChangedFractionForOutputKind(outputKind),
        });
    if (!regionBound) {
      return { ok: false, reason: 'invalid-region-bound', staleReason: 'invalid-task' };
    }
    let maskMustStayNearCover = false;
    if (maskNearProp.present && maskNearProp.value !== undefined) {
      if (typeof maskNearProp.value !== 'boolean') {
        return { ok: false, reason: 'invalid-mask-near-cover', staleReason: 'invalid-task' };
      }
      maskMustStayNearCover = maskNearProp.value;
    }
    let negativesMustBeEmpty = false;
    if (negEmptyProp.present && negEmptyProp.value !== undefined) {
      if (typeof negEmptyProp.value !== 'boolean') {
        return { ok: false, reason: 'invalid-negatives-must-be-empty', staleReason: 'invalid-task' };
      }
      negativesMustBeEmpty = negEmptyProp.value;
    }
    let boxTargetMode: CapabilityMaskBoxTargetMode = 'full-box';
    if (boxTargetProp.present && boxTargetProp.value !== undefined) {
      if (boxTargetProp.value !== 'full-box' && boxTargetProp.value !== 'non-background-ink') {
        return { ok: false, reason: 'invalid-box-target-mode', staleReason: 'invalid-task' };
      }
      boxTargetMode = boxTargetProp.value;
    }
    const policyRes = resolveMaskThresholdPolicy({
      maskThresholds: rawMaskThresholds as Partial<CapabilityMaskThresholds> | undefined,
      thresholdPolicy: rawThresholdPolicy as CapabilityThresholdPolicy | undefined,
    });
    if (!policyRes.ok) {
      return { ok: false, reason: policyRes.reason, staleReason: 'invalid-threshold-policy' };
    }
    return {
      ok: true,
      task: Object.freeze({
        kind,
        sentence,
        capabilityId,
        name,
        outputKind,
        stage,
        regionBound,
        maskMustStayNearCover,
        negativesMustBeEmpty,
        boxTargetMode,
        useSetSummary,
        thresholdPolicy: policyRes.policy,
        limits,
      }),
    };
  }

  if (rawMaskThresholds !== undefined || rawThresholdPolicy !== undefined) {
    return { ok: false, reason: 'unexpected-mask-thresholds', staleReason: 'invalid-threshold-policy' };
  }
  if (
    (maskNearProp.present && maskNearProp.value !== undefined)
    || (negEmptyProp.present && negEmptyProp.value !== undefined)
    || (boxTargetProp.present && boxTargetProp.value !== undefined)
    || (maskKindProp.present && maskKindProp.value !== undefined)
    || (regionBoundProp.present && regionBoundProp.value !== undefined)
  ) {
    return { ok: false, reason: 'unexpected-mask-option', staleReason: 'invalid-task' };
  }

  if (kind === 'measure') {
    if (!measSpecProp.present || measSpecProp.value === undefined) {
      return { ok: false, reason: 'invalid-measurement-spec', staleReason: 'invalid-task' };
    }
    const measurementSpec = projectMeasurementSpec(measSpecProp.value);
    if (!measurementSpec) {
      return { ok: false, reason: 'invalid-measurement-spec', staleReason: 'invalid-task' };
    }
    return {
      ok: true,
      task: Object.freeze({
        kind,
        sentence,
        capabilityId,
        name,
        outputKind: 'measurement',
        stage: 'pre-check',
        maskMustStayNearCover: false,
        negativesMustBeEmpty: false,
        boxTargetMode: 'full-box',
        measurementSpec,
        useSetSummary,
        limits,
      }),
    };
  }

  if (measSpecProp.present && measSpecProp.value !== undefined) {
    return { ok: false, reason: 'unexpected-measurement-spec', staleReason: 'invalid-task' };
  }
  return {
    ok: true,
    task: Object.freeze({
      kind,
      sentence,
      capabilityId,
      name,
      outputKind: 'verdict',
      stage: 'pre-check',
      maskMustStayNearCover: false,
      negativesMustBeEmpty: false,
      boxTargetMode: 'full-box',
      useSetSummary,
      limits,
    }),
  };
}

/**
 * Deep-copies and freezes every sample and held-out photo raster (`copyByteInput`) and expected
 * answer (`copyByteInput` for masks, projected boxes/bounds), enforces content-digest distinctness
 * within and across splits, clusters held-out photos into similarity families so `distinctHeldOut`
 * counts families rather than rows, and computes `taskDigest` from those private frozen copies.
 */
export function freezeCapabilityPhotoSplit(
  rawSamples: unknown,
  rawHeldOut: unknown,
  frozenTask: FrozenCapabilityTask,
):
  | { readonly ok: true; readonly split: FrozenCapabilityPhotoSplit }
  | {
      readonly ok: false;
      readonly reason: string;
      readonly staleReason: CapabilityProofStaleReason;
      readonly statusForAuthoring: 'refused' | 'not-proven';
      readonly partial?: {
        readonly taskDigest?: string;
        readonly distinctHeldOut?: number;
        readonly samplePhotoDigests?: readonly string[];
        readonly heldOutPhotoDigests?: readonly string[];
      };
    } {
  if (!Array.isArray(rawSamples) || rawSamples.length === 0 || rawSamples.length > MAX_PROOF_PHOTOS_PER_SPLIT) {
    return { ok: false, reason: 'invalid-samples-list', staleReason: 'photo-set-mismatch', statusForAuthoring: 'refused' };
  }
  if (!Array.isArray(rawHeldOut) || rawHeldOut.length === 0 || rawHeldOut.length > MAX_PROOF_PHOTOS_PER_SPLIT) {
    return { ok: false, reason: 'invalid-held-out-list', staleReason: 'photo-set-mismatch', statusForAuthoring: 'refused' };
  }
  if (rawHeldOut.length < CAPABILITY_MIN_HELD_OUT_PHOTOS) {
    return { ok: false, reason: 'too-few-held-out-photos', staleReason: 'insufficient-held-out', statusForAuthoring: 'refused' };
  }

  const seenIds = new Set<string>();
  const freezeOne = (
    rawEntry: unknown,
    label: string,
  ):
    | { readonly ok: true; readonly entry: FrozenCapabilityPhotoEntry }
    | { readonly ok: false; readonly reason: string; readonly staleReason: CapabilityProofStaleReason } => {
    if (typeof rawEntry !== 'object' || rawEntry === null || Array.isArray(rawEntry)) {
      return { ok: false, reason: `${label}-malformed`, staleReason: 'photo-set-mismatch' };
    }
    const photoProp = readOwnProp(rawEntry, 'photo');
    const expectedProp = readOwnProp(rawEntry, 'expected');
    if (!photoProp.present || typeof photoProp.value !== 'object' || photoProp.value === null) {
      return { ok: false, reason: `${label}-malformed`, staleReason: 'photo-set-mismatch' };
    }
    if (!expectedProp.present || expectedProp.value === undefined) {
      return {
        ok: false,
        reason: `no expected answers: ${label} is missing its expected answer`,
        staleReason: 'no-expected-answers',
      };
    }
    const rawPhoto = photoProp.value;
    const idProp = readOwnProp(rawPhoto, 'id');
    const widthProp = readOwnProp(rawPhoto, 'width');
    const heightProp = readOwnProp(rawPhoto, 'height');
    const rgbaProp = readOwnProp(rawPhoto, 'rgba');

    if (
      !idProp.present
      || typeof idProp.value !== 'string'
      || idProp.value.trim().length === 0
      || idProp.value.length > 200
      || /[\u0000-\u001f\u007f]/.test(idProp.value)
      || containsCredentialShapedString(idProp.value)
    ) {
      return { ok: false, reason: `${label}-invalid-photo-id`, staleReason: 'photo-set-mismatch' };
    }
    const photoId = String(idProp.value);
    if (seenIds.has(photoId)) {
      return { ok: false, reason: `duplicate-photo-id:${photoId}`, staleReason: 'photo-set-mismatch' };
    }
    seenIds.add(photoId);

    if (
      !widthProp.present || !heightProp.present || !rgbaProp.present
      || typeof widthProp.value !== 'number' || typeof heightProp.value !== 'number'
      || !Number.isSafeInteger(widthProp.value) || !Number.isSafeInteger(heightProp.value)
      || widthProp.value < 1 || heightProp.value < 1
      || widthProp.value > CAPABILITY_HARD_CEILINGS.maxInputDimension
      || heightProp.value > CAPABILITY_HARD_CEILINGS.maxInputDimension
      || widthProp.value * heightProp.value > CAPABILITY_HARD_CEILINGS.maxInputPixels
    ) {
      return { ok: false, reason: `${label}-invalid-photo-raster`, staleReason: 'photo-set-mismatch' };
    }

    const width = widthProp.value;
    const height = heightProp.value;
    // Deep-copy photo pixels through the shared byte-copy helper so Buffer, subarray, and DataView
    // inputs can never alias caller memory after entry.
    const rgbaCopy = copyByteInput(rgbaProp.value);
    if (!rgbaCopy || rgbaCopy.byteLength !== width * height * 4) {
      return { ok: false, reason: `${label}-invalid-photo-raster`, staleReason: 'photo-set-mismatch' };
    }
    const frozenPhoto: CapabilityNamedPhoto = Object.freeze({
      id: photoId,
      width,
      height,
      rgba: rgbaCopy,
    });

    const clonedExpected = cloneExpectedAnswerFrozen(expectedProp.value, width, height);
    if (!clonedExpected.ok) {
      return { ok: false, reason: `${label}-${clonedExpected.reason}`, staleReason: 'invalid-task' };
    }
    if (clonedExpected.expected.kind !== frozenTask.kind) {
      return { ok: false, reason: `${label}-expected-kind-mismatch`, staleReason: 'invalid-task' };
    }
    if (
      clonedExpected.expected.kind === 'measure'
      && frozenTask.measurementSpec
      && clonedExpected.expected.min.length !== frozenTask.measurementSpec.count
    ) {
      return { ok: false, reason: `${label}-measurement-count-mismatch`, staleReason: 'invalid-task' };
    }

    const photoDigest = computeCapabilityPhotoDigest(frozenPhoto);
    return {
      ok: true,
      entry: Object.freeze({
        photo: frozenPhoto,
        photoDigest,
        expected: clonedExpected.expected,
      }),
    };
  };

  const samples: FrozenCapabilityPhotoEntry[] = [];
  const samplePhotoDigests: string[] = [];
  const sampleDigestSet = new Set<string>();
  for (let i = 0; i < rawSamples.length; i += 1) {
    const desc = Object.getOwnPropertyDescriptor(rawSamples, String(i));
    if (!desc || !OWN.call(desc, 'value')) {
      return { ok: false, reason: `sample[${i}]-malformed`, staleReason: 'photo-set-mismatch', statusForAuthoring: 'refused' };
    }
    const frozen = freezeOne(desc.value, `sample[${i}]`);
    if (!frozen.ok) {
      return { ok: false, reason: frozen.reason, staleReason: frozen.staleReason, statusForAuthoring: 'refused' };
    }
    if (sampleDigestSet.has(frozen.entry.photoDigest)) {
      return {
        ok: false,
        reason: 'duplicate-sample-photo-digest',
        staleReason: 'duplicate-photo-digest',
        statusForAuthoring: 'refused',
      };
    }
    sampleDigestSet.add(frozen.entry.photoDigest);
    samples.push(frozen.entry);
    samplePhotoDigests.push(frozen.entry.photoDigest);
  }

  const heldOut: FrozenCapabilityPhotoEntry[] = [];
  const heldOutPhotoDigests: string[] = [];
  const heldOutDigestSet = new Set<string>();
  for (let i = 0; i < rawHeldOut.length; i += 1) {
    const desc = Object.getOwnPropertyDescriptor(rawHeldOut, String(i));
    if (!desc || !OWN.call(desc, 'value')) {
      return { ok: false, reason: `heldOut[${i}]-malformed`, staleReason: 'photo-set-mismatch', statusForAuthoring: 'refused' };
    }
    const frozen = freezeOne(desc.value, `heldOut[${i}]`);
    if (!frozen.ok) {
      return { ok: false, reason: frozen.reason, staleReason: frozen.staleReason, statusForAuthoring: 'refused' };
    }
    if (sampleDigestSet.has(frozen.entry.photoDigest)) {
      return {
        ok: false,
        reason: 'sample-held-out-digest-overlap',
        staleReason: 'photo-split-overlap',
        statusForAuthoring: 'refused',
      };
    }
    if (heldOutDigestSet.has(frozen.entry.photoDigest)) {
      return {
        ok: false,
        reason: 'duplicate-held-out-photo-digest',
        staleReason: 'duplicate-photo-digest',
        statusForAuthoring: 'refused',
      };
    }
    heldOutDigestSet.add(frozen.entry.photoDigest);
    heldOut.push(frozen.entry);
    heldOutPhotoDigests.push(frozen.entry.photoDigest);
  }

  let heldOutPositives = 0;
  let heldOutNegatives = 0;
  for (let i = 0; i < heldOut.length; i += 1) {
    const polarity = classifyExpectedPolarity(heldOut[i]!.expected);
    if (polarity === 'positive') heldOutPositives += 1;
    else if (polarity === 'negative') heldOutNegatives += 1;
  }
  if (frozenTask.kind === 'mask' || frozenTask.kind === 'verdict') {
    if (heldOutPositives < 1) {
      return { ok: false, reason: 'held-out-missing-positive', staleReason: 'insufficient-held-out', statusForAuthoring: 'refused' };
    }
    if (heldOutNegatives < 1) {
      return { ok: false, reason: 'held-out-missing-negative', staleReason: 'insufficient-held-out', statusForAuthoring: 'refused' };
    }
  }

  // Ink-mode mask tasks require an independently supplied non-empty protectedMask or referenceMask
  // on every positive row across both samples and held-out so rough boxes cannot swallow product pixels.
  if (frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink') {
    const allRows = [...samples, ...heldOut];
    for (let i = 0; i < allRows.length; i += 1) {
      const exp = allRows[i]!.expected;
      if (exp.kind !== 'mask' || classifyExpectedPolarity(exp) !== 'positive') continue;
      const hasProtectedMask = exp.protectedMask !== undefined && exp.protectedMask.some((v) => v > 0);
      const hasReferenceMask = exp.referenceMask !== undefined && exp.referenceMask.some((v) => v > 0);
      if (!hasProtectedMask && !hasReferenceMask) {
        return {
          ok: false,
          reason: 'non-background-ink-requires-protected-or-reference-mask',
          staleReason: 'invalid-task',
          statusForAuthoring: 'refused',
        };
      }
    }
  }

  // Cluster held-out photos into similarity families (96 x 96 grayscale correlation >= 0.90)
  // and exclude any held-out family that overlaps a sample photo.
  const sampleThumbs96 = samples.map((s) => computePhotoGrayscaleThumbnail96(s.photo));
  const heldOutThumbs96 = heldOut.map((h) => computePhotoGrayscaleThumbnail96(h.photo));
  const m = heldOut.length;
  const parent = Array.from({ length: m }, (_, i) => i);
  const find = (x: number): number => {
    let cur = x;
    while (parent[cur] !== cur) {
      parent[cur] = parent[parent[cur]!]!;
      cur = parent[cur]!;
    }
    return cur;
  };
  const union = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      if (ra < rb) parent[rb] = ra;
      else parent[ra] = rb;
    }
  };
  for (let i = 0; i < m; i += 1) {
    for (let j = i + 1; j < m; j += 1) {
      if (isNearDuplicatePhoto96(heldOutThumbs96[i]!, heldOutThumbs96[j]!)) {
        union(i, j);
      }
    }
  }

  const directSampleLookAlike: boolean[] = new Array<boolean>(m).fill(false);
  for (let i = 0; i < m; i += 1) {
    const ht = heldOutThumbs96[i]!;
    for (let s = 0; s < sampleThumbs96.length; s += 1) {
      if (isNearDuplicatePhoto96(ht, sampleThumbs96[s]!)) {
        directSampleLookAlike[i] = true;
        break;
      }
    }
  }

  const familiesByRoot = new Map<number, number[]>();
  for (let i = 0; i < m; i += 1) {
    const root = find(i);
    let members = familiesByRoot.get(root);
    if (!members) {
      members = [];
      familiesByRoot.set(root, members);
    }
    members.push(i);
  }

  const heldOutLookAlike: boolean[] = new Array<boolean>(m).fill(false);
  let distinctHeldOut = 0;
  let distinctHeldOutPositives = 0;
  for (const members of familiesByRoot.values()) {
    const touchesSample = members.some((idx) => directSampleLookAlike[idx] === true);
    if (touchesSample) {
      for (const idx of members) {
        heldOutLookAlike[idx] = true;
      }
      continue;
    }
    distinctHeldOut += 1;
    if (members.some((idx) => classifyExpectedPolarity(heldOut[idx]!.expected) === 'positive')) {
      distinctHeldOutPositives += 1;
    }
  }

  const taskDigest = computeCapabilityTaskDigest({
    taskKind: frozenTask.kind,
    outputKind: frozenTask.outputKind,
    stage: frozenTask.stage,
    regionBound: frozenTask.regionBound,
    maskMustStayNearCover: frozenTask.kind === 'mask' ? frozenTask.maskMustStayNearCover : undefined,
    negativesMustBeEmpty: frozenTask.kind === 'mask' ? frozenTask.negativesMustBeEmpty : undefined,
    boxTargetMode: frozenTask.kind === 'mask' && frozenTask.boxTargetMode === 'non-background-ink'
      ? 'non-background-ink'
      : undefined,
    measurementSpec: frozenTask.measurementSpec,
    thresholdPolicyName: frozenTask.thresholdPolicy?.policyName ?? null,
    maskThresholds: frozenTask.thresholdPolicy?.thresholds,
    limits: frozenTask.limits,
    samples: samples.map((s) => ({
      photoDigest: s.photoDigest,
      width: s.photo.width,
      height: s.photo.height,
      expected: s.expected,
    })),
    heldOut: heldOut.map((h) => ({
      photoDigest: h.photoDigest,
      width: h.photo.width,
      height: h.photo.height,
      expected: h.expected,
    })),
  });

  if (distinctHeldOut < CAPABILITY_MIN_HELD_OUT_PHOTOS) {
    return {
      ok: false,
      reason: 'too-few-distinct-held-out-photos',
      staleReason: 'insufficient-held-out',
      statusForAuthoring: 'refused',
      partial: {
        taskDigest,
        distinctHeldOut,
        samplePhotoDigests: Object.freeze(samplePhotoDigests),
        heldOutPhotoDigests: Object.freeze(heldOutPhotoDigests),
      },
    };
  }

  if ((frozenTask.kind === 'mask' || frozenTask.kind === 'verdict') && distinctHeldOutPositives < 1) {
    return {
      ok: false,
      reason: 'too few distinct held-out positives',
      staleReason: 'insufficient-held-out',
      statusForAuthoring: 'not-proven',
      partial: {
        taskDigest,
        distinctHeldOut,
        samplePhotoDigests: Object.freeze(samplePhotoDigests),
        heldOutPhotoDigests: Object.freeze(heldOutPhotoDigests),
      },
    };
  }

  // When measure samples split into >= 2 disjoint expected [min, max] bands, require heldOut to
  // include >= 1 distinct (non-look-alike) photo whose expected range lies wholly inside one
  // unambiguous minority band (never spanning into another band or extending outside the band).
  if (frozenTask.kind === 'measure' && samples.length >= 2) {
    const rangesOverlap = (
      a: Extract<CapabilityExpectedAnswer, { kind: 'measure' }>,
      b: Extract<CapabilityExpectedAnswer, { kind: 'measure' }>,
    ): boolean => {
      if (a.min.length !== b.min.length) return false;
      for (let k = 0; k < a.min.length; k += 1) {
        if (Math.max(a.min[k]!, b.min[k]!) > Math.min(a.max[k]!, b.max[k]!)) {
          return false;
        }
      }
      return true;
    };

    const sCount = samples.length;
    const bandParent = Array.from({ length: sCount }, (_, idx) => idx);
    const findBand = (x: number): number => {
      let cur = x;
      while (bandParent[cur] !== cur) {
        bandParent[cur] = bandParent[bandParent[cur]!]!;
        cur = bandParent[cur]!;
      }
      return cur;
    };
    for (let i = 0; i < sCount; i += 1) {
      const expI = samples[i]!.expected;
      if (expI.kind !== 'measure') continue;
      for (let j = i + 1; j < sCount; j += 1) {
        const expJ = samples[j]!.expected;
        if (expJ.kind !== 'measure') continue;
        if (rangesOverlap(expI, expJ)) {
          const ri = findBand(i);
          const rj = findBand(j);
          if (ri !== rj) {
            if (ri < rj) bandParent[rj] = ri;
            else bandParent[ri] = rj;
          }
        }
      }
    }

    const bandsByRoot = new Map<number, number[]>();
    for (let i = 0; i < sCount; i += 1) {
      const r = findBand(i);
      let list = bandsByRoot.get(r);
      if (!list) {
        list = [];
        bandsByRoot.set(r, list);
      }
      list.push(i);
    }

    if (bandsByRoot.size >= 2) {
      const bands = Array.from(bandsByRoot.values());
      const bandEnvelopes = bands.map((band) => {
        const firstExp = samples[band[0]!]!.expected;
        const dims = firstExp.kind === 'measure' ? firstExp.min.length : 0;
        const min = new Array<number>(dims).fill(Number.POSITIVE_INFINITY);
        const max = new Array<number>(dims).fill(Number.NEGATIVE_INFINITY);
        for (const sIdx of band) {
          const sExp = samples[sIdx]!.expected;
          if (sExp.kind !== 'measure') continue;
          for (let k = 0; k < dims; k += 1) {
            if (sExp.min[k]! < min[k]!) min[k] = sExp.min[k]!;
            if (sExp.max[k]! > max[k]!) max[k] = sExp.max[k]!;
          }
        }
        return { min, max };
      });
      const minBandSize = Math.min(...bands.map((b) => b.length));
      for (let bIdx = 0; bIdx < bands.length; bIdx += 1) {
        const band = bands[bIdx]!;
        if (band.length !== minBandSize) continue;
        const env = bandEnvelopes[bIdx]!;
        let hasDistinctHeldOutInBand = false;
        for (let h = 0; h < heldOut.length; h += 1) {
          if (heldOutLookAlike[h] === true) continue;
          const hExp = heldOut[h]!.expected;
          if (hExp.kind !== 'measure' || hExp.min.length !== env.min.length) continue;
          let whollyInside = true;
          for (let k = 0; k < env.min.length; k += 1) {
            if (hExp.min[k]! < env.min[k]! || hExp.max[k]! > env.max[k]!) {
              whollyInside = false;
              break;
            }
          }
          if (!whollyInside) continue;
          const overlapsThisBand = band.some((sIdx) => {
            const sExp = samples[sIdx]!.expected;
            return sExp.kind === 'measure' && rangesOverlap(sExp, hExp);
          });
          if (!overlapsThisBand) continue;
          let overlapsOtherBand = false;
          for (let otherIdx = 0; otherIdx < bands.length; otherIdx += 1) {
            if (otherIdx === bIdx) continue;
            const otherBand = bands[otherIdx]!;
            if (otherBand.some((sIdx) => {
              const sExp = samples[sIdx]!.expected;
              return sExp.kind === 'measure' && rangesOverlap(sExp, hExp);
            })) {
              overlapsOtherBand = true;
              break;
            }
          }
          if (!overlapsOtherBand) {
            hasDistinctHeldOutInBand = true;
            break;
          }
        }
        if (!hasDistinctHeldOutInBand) {
          return {
            ok: false,
            reason: 'held-out-missing-minority-band',
            staleReason: 'insufficient-held-out',
            statusForAuthoring: 'refused',
            partial: {
              taskDigest,
              distinctHeldOut,
              samplePhotoDigests: Object.freeze(samplePhotoDigests),
              heldOutPhotoDigests: Object.freeze(heldOutPhotoDigests),
            },
          };
        }
      }
    }
  }

  let cachedSampleSetRasters: CapabilitySetRastersInput | null = null;
  const getSampleSetRasters = (): CapabilitySetRastersInput => {
    if (cachedSampleSetRasters) return cachedSampleSetRasters;
    const edge = CAPABILITY_SET_REDUCTION_EDGE;
    const stacked = new Uint8Array(samples.length * edge * edge * 4);
    for (let i = 0; i < samples.length; i += 1) {
      const p = samples[i]!.photo;
      const small = resampleRgba8Deterministic(p.rgba, p.width, p.height, edge, edge);
      stacked.set(small, i * edge * edge * 4);
    }
    cachedSampleSetRasters = Object.freeze({
      count: samples.length,
      width: edge,
      height: edge,
      rgba: stacked,
    });
    return cachedSampleSetRasters;
  };

  return {
    ok: true,
    split: Object.freeze({
      samples: Object.freeze(samples),
      heldOut: Object.freeze(heldOut),
      samplePhotoDigests: Object.freeze(samplePhotoDigests),
      heldOutPhotoDigests: Object.freeze(heldOutPhotoDigests),
      heldOutLookAlike: Object.freeze(heldOutLookAlike),
      distinctHeldOut,
      distinctHeldOutPositives,
      heldOutPositives,
      heldOutNegatives,
      taskDigest,
      getSampleSetRasters,
    }),
  };
}

/**
 * Single internal compilation, sandbox execution, and scoring path shared by both authoring and
 * proof verification. Receives only a frozen caller task, program source, and frozen photo split
 * — never a saved proof record — so authoring and replay cannot diverge in spec, sandbox config,
 * or scoring rules.
 */
export async function runAndScore(
  frozenTask: FrozenCapabilityTask,
  program: CapabilityProgramSource,
  photos: FrozenCapabilityPhotoSplit,
  options: RunAndScoreOptions,
): Promise<RunAndScoreOutcome> {
  const rawSource = typeof program.source === 'string' ? program.source.trim() : '';
  const rawReducer = typeof program.setReducerSource === 'string' && program.setReducerSource.trim().length > 0
    ? program.setReducerSource.trim()
    : undefined;
  const inputKind: CapabilityInputKind = rawReducer !== undefined ? 'photo-and-set-summary' : 'photo-rgba8';

  if (rawSource.length === 0) {
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: 'empty-source',
      compileError: Object.freeze({
        unit: 'run',
        line: 1,
        message: 'Candidate source must be a non-empty capability-js-v1 function.',
      }),
    });
  }
  if (containsCredentialShapedString(rawSource) || (rawReducer !== undefined && containsCredentialShapedString(rawReducer))) {
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: 'credential-in-source',
      compileError: Object.freeze({
        unit: 'run',
        line: 1,
        message: 'Capability source cannot contain credential-shaped strings.',
      }),
    });
  }
  if (frozenTask.useSetSummary === true && rawReducer === undefined) {
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: 'missing-set-reducer',
      compileError: Object.freeze({
        unit: 'reduceSet',
        line: 1,
        message: 'Task requires a reduceSet(rasters, std) function.',
      }),
    });
  }
  if (frozenTask.useSetSummary === false && rawReducer !== undefined) {
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: 'unexpected-set-reducer',
      compileError: Object.freeze({
        unit: 'reduceSet',
        line: 1,
        message: 'Task does not allow a set reducer.',
      }),
    });
  }

  const totalCodeBytes = utf8ByteLength(rawSource) + (rawReducer ? utf8ByteLength(rawReducer) : 0);
  if (totalCodeBytes > frozenTask.limits.maxCodeBytes) {
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: 'code-size-exceeded',
      compileError: Object.freeze({
        unit: 'run',
        line: 1,
        message: `Program byte length (${totalCodeBytes}) exceeds maxCodeBytes (${frozenTask.limits.maxCodeBytes}).`,
      }),
    });
  }

  try {
    const runUnit = compileCapabilityUnit(rawSource, 'run', 0);
    if (rawReducer !== undefined) {
      try {
        compileCapabilityUnit(rawReducer, 'reduceSet', runUnit.nextVarIndex);
      } catch (err) {
        const compileError = err instanceof CapabilityCompileError
          ? { unit: 'reduceSet' as const, line: err.line, message: err.message }
          : { unit: 'reduceSet' as const, line: 1, message: 'Set reducer failed to compile.' };
        return Object.freeze({
          outcome: 'compile-error',
          inputKind,
          reason: `compile-error:reduceSet:line-${compileError.line}`,
          compileError: Object.freeze(compileError),
        });
      }
    }
  } catch (err) {
    const compileError = err instanceof CapabilityCompileError
      ? { unit: 'run' as const, line: err.line, message: err.message }
      : { unit: 'run' as const, line: 1, message: 'Capability function failed to compile.' };
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: `compile-error:run:line-${compileError.line}`,
      compileError: Object.freeze(compileError),
    });
  }

  let def: CapabilityDefinition;
  try {
    def = buildSandboxCapabilityDefinition({
      capabilityId: frozenTask.capabilityId,
      name: frozenTask.name,
      description: frozenTask.sentence,
      stage: frozenTask.stage,
      inputKind,
      outputKind: frozenTask.outputKind,
      regionBound: frozenTask.regionBound,
      measurementSpec: frozenTask.measurementSpec,
      limits: frozenTask.limits,
      source: rawSource,
      setReducerSource: rawReducer,
    });
  } catch {
    return Object.freeze({
      outcome: 'compile-error',
      inputKind,
      reason: 'invalid-capability-definition',
      compileError: Object.freeze({
        unit: 'run',
        line: 1,
        message: 'Candidate capability failed definition validation.',
      }),
    });
  }

  let session: CapabilitySandboxSession;
  try {
    session = await options.openSandbox(def);
  } catch {
    return Object.freeze({
      outcome: 'sandbox-open-failed',
      inputKind,
      reason: 'sandbox-open-failed',
    });
  }

  try {
    let summaryBytes: Uint8Array | undefined;
    let setSummaryDigest: string | null = null;
    if (inputKind === 'photo-and-set-summary') {
      try {
        const reduced = await session.reduceSet(photos.getSampleSetRasters());
        const copiedSummary = copyByteInput(reduced.summary);
        if (!copiedSummary) {
          throw new CapabilitySandboxError('capability-invalid-output-shape', 'invalid-set-summary-bytes');
        }
        summaryBytes = copiedSummary;
        setSummaryDigest = computeCapabilitySetSummaryDigest(summaryBytes);
      } catch (err) {
        return Object.freeze({
          outcome: 'reduce-set-error',
          inputKind,
          runtimeError: toFixedModelRuntimeError(err),
        });
      }
    }

    const executeOne = async (
      entry: FrozenCapabilityPhotoEntry,
      lookAlike?: boolean,
    ): Promise<CapabilityProofPhotoRecord> => {
      const exec = await session.executePhoto(entry.photo, summaryBytes);
      const score = scoreValidatedResult(
        exec.result,
        entry.photo.width,
        entry.photo.height,
        entry.expected,
        frozenTask.thresholdPolicy,
        frozenTask.maskMustStayNearCover,
        frozenTask.negativesMustBeEmpty,
        frozenTask.boxTargetMode,
        entry.photo.rgba,
      );
      const fuelUsed = Math.max(0, frozenTask.limits.maxFuel - exec.fuelRemaining);
      const outputDigest = computeCapabilityOutputDigest(exec.result);
      return Object.freeze({
        photoId: entry.photo.id,
        photoDigest: entry.photoDigest,
        width: entry.photo.width,
        height: entry.photo.height,
        passed: score.passed,
        score,
        fuelUsed,
        usedBytes: exec.usedBytes,
        outputDigest,
        ...(lookAlike !== undefined ? { lookAlike } : {}),
        timeMs: roundMs(exec.elapsedMs),
      });
    };

    const sampleRecords: CapabilityProofPhotoRecord[] = [];
    for (let i = 0; i < photos.samples.length; i += 1) {
      const entry = photos.samples[i]!;
      try {
        sampleRecords.push(await executeOne(entry));
      } catch (err) {
        const modelErr = toFixedModelRuntimeError(err);
        return Object.freeze({
          outcome: 'sample-runtime-error',
          inputKind,
          setSummaryDigest,
          sampleRecords: Object.freeze(sampleRecords),
          runtimeError: Object.freeze({
            photoId: entry.photo.id,
            code: modelErr.code,
            message: modelErr.message,
          }),
        });
      }
    }

    const allSamplesPassed = sampleRecords.every((r) => r.passed);
    if (options.runHeldOut === 'after-samples-pass-stop-on-first-failure' && !allSamplesPassed) {
      return Object.freeze({
        outcome: 'completed',
        inputKind,
        setSummaryDigest,
        sampleRecords: Object.freeze(sampleRecords),
        heldOutRecords: Object.freeze([]),
        allSamplesPassed: false,
        allHeldOutPassed: false,
      });
    }

    const heldOutRecords: CapabilityProofPhotoRecord[] = [];
    for (let i = 0; i < photos.heldOut.length; i += 1) {
      const entry = photos.heldOut[i]!;
      const lookAlike = photos.heldOutLookAlike[i]!;
      try {
        const rec = await executeOne(entry, lookAlike);
        heldOutRecords.push(rec);
        if (options.runHeldOut === 'after-samples-pass-stop-on-first-failure' && !rec.passed) {
          break;
        }
      } catch (err) {
        const modelErr = toFixedModelRuntimeError(err);
        return Object.freeze({
          outcome: 'held-out-runtime-error',
          inputKind,
          setSummaryDigest,
          sampleRecords: Object.freeze(sampleRecords),
          heldOutRecords: Object.freeze(heldOutRecords),
          runtimeError: Object.freeze({
            photoId: entry.photo.id,
            code: modelErr.code,
            message: modelErr.message,
          }),
        });
      }
    }

    const allHeldOutPassed = heldOutRecords.length === photos.heldOut.length
      && heldOutRecords.every((r) => r.passed);

    return Object.freeze({
      outcome: 'completed',
      inputKind,
      setSummaryDigest,
      sampleRecords: Object.freeze(sampleRecords),
      heldOutRecords: Object.freeze(heldOutRecords),
      allSamplesPassed,
      allHeldOutPassed,
    });
  } finally {
    try {
      await session.close();
    } catch {
      // Never allow sandbox teardown errors to reject authoring or verification.
    }
  }
}

// ── 6. Proof verification ────────────────────────────────────────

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
  const samplesProp = readOwnProp(photos, 'samples');
  const heldOutProp = readOwnProp(photos, 'heldOut');
  const taskProp = readOwnProp(photos, 'task');
  if (!samplesProp.present || !Array.isArray(samplesProp.value) || !heldOutProp.present || !Array.isArray(heldOutProp.value)) {
    return null;
  }
  const mapEntry = (
    item: CapabilityNamedPhoto | CapabilityVerificationSampleEntry,
  ): CapabilityVerificationSampleEntry => {
    if (typeof item === 'object' && item !== null && OWN.call(item, 'photo')) {
      return item as CapabilityVerificationSampleEntry;
    }
    return { photo: item as CapabilityNamedPhoto };
  };

  return {
    samples: (samplesProp.value as readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[]).map(mapEntry),
    heldOut: (heldOutProp.value as readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[]).map(mapEntry),
    task: taskProp.present ? (taskProp.value as CapabilityVerificationTaskSpec | undefined) : undefined,
  };
}

function scoresEqual(a: CapabilityPhotoScore, b: CapabilityPhotoScore): boolean {
  return canonicalStableJson(toPlainScore(a), SAVED_CAPABILITY_JSON_BUDGET)
    === canonicalStableJson(toPlainScore(b), SAVED_CAPABILITY_JSON_BUDGET);
}

function maskThresholdsEqual(a: CapabilityMaskThresholds | undefined, b: CapabilityMaskThresholds | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return a.minCoverRequired === b.minCoverRequired
    && a.minClearRequired === b.minClearRequired
    && a.minIoU === b.minIoU
    && a.maxEmptyFalsePositiveFraction === b.maxEmptyFalsePositiveFraction
    && a.maxExtraOutsideCoverRatio === b.maxExtraOutsideCoverRatio;
}

function regionBoundsEqual(a: CapabilityRegionBound | undefined, b: CapabilityRegionBound | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return a.scope === b.scope && a.maxChangedFraction === b.maxChangedFraction;
}

function measurementSpecsEqual(a: CapabilityMeasurementSpec | undefined, b: CapabilityMeasurementSpec | undefined): boolean {
  if (a === undefined && b === undefined) return true;
  if (a === undefined || b === undefined) return false;
  return a.count === b.count && a.min === b.min && a.max === b.max;
}

function limitsEqual(a: CapabilityLimits, b: CapabilityLimits): boolean {
  return a.maxCodeBytes === b.maxCodeBytes
    && a.maxMemoryBytes === b.maxMemoryBytes
    && a.maxFuel === b.maxFuel
    && a.maxMilliseconds === b.maxMilliseconds;
}

function isDirectTaskArgument(value: unknown): value is CapabilityVerificationTaskSpec {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const kindProp = readOwnProp(value, 'kind');
  const taskProp = readOwnProp(value, 'task');
  return kindProp.present && !taskProp.present;
}

async function verifySnapshottedCapabilityProof(params: {
  readonly parsed: SavedCapability | null;
  readonly normalized: ReturnType<typeof normalizeVerificationPhotos>;
  readonly frozenTaskRes: ReturnType<typeof freezeCapabilityTask>;
  readonly frozenSplitRes: ReturnType<typeof freezeCapabilityPhotoSplit> | null;
  readonly expectedRuntimeDigest: string;
  readonly openSandbox: CapabilitySandboxFactory | null;
}): Promise<CapabilityProofVerificationResult> {
  const {
    parsed,
    normalized,
    frozenTaskRes,
    frozenSplitRes,
    expectedRuntimeDigest,
    openSandbox,
  } = params;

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

  const digestStdRevision: CapabilityStdRevision = isSupportedCapabilityStdRevision(proof.stdRevision)
    ? proof.stdRevision
    : CAPABILITY_STD_REVISION;
  const actualSourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: digestStdRevision,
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

  if (!normalized) {
    addReason(
      'no-expected-answers',
      'no expected answers: verification requires split samples and held-out entries with expected answers.',
    );
  } else {
    const missingExpected = normalized.samples.some((e) => e.expected === undefined)
      || normalized.heldOut.some((e) => e.expected === undefined);
    if (missingExpected) {
      addReason(
        'no-expected-answers',
        'no expected answers: every sample and held-out photo must supply its expected answer for verification.',
      );
    }
  }

  if (!frozenTaskRes.ok) {
    addReason(
      frozenTaskRes.staleReason,
      `Caller task specification missing or invalid: ${frozenTaskRes.reason}.`,
    );
  }

  if (frozenSplitRes && !frozenSplitRes.ok) {
    addReason(frozenSplitRes.staleReason, frozenSplitRes.reason);
  }

  if (
    proof.samples.length === 0
    || proof.heldOut.length < CAPABILITY_MIN_HELD_OUT_PHOTOS
    || proof.samples.length !== proof.samplePhotoDigests.length
    || proof.heldOut.length !== proof.heldOutPhotoDigests.length
  ) {
    addReason('photo-set-mismatch', 'Proof sample or held-out photo records are incomplete.');
  }

  if (frozenTaskRes.ok) {
    const frozenTask = frozenTaskRes.task;
    // Compare every saved field that duplicates task content for exact equality against the caller's frozen task.
    if (
      proof.taskKind !== frozenTask.kind
      || proof.outputKind !== frozenTask.outputKind
      || proof.stage !== frozenTask.stage
    ) {
      addReason('task-digest-mismatch', 'Saved proof task kind, outputKind, or stage differs from caller task.');
    }

    const expectedPolicyName = frozenTask.thresholdPolicy?.policyName ?? null;
    if (proof.thresholdPolicyName !== expectedPolicyName) {
      addReason(
        'invalid-threshold-policy',
        `Saved proof names threshold policy '${proof.thresholdPolicyName ?? 'default'}' which the caller did not supply.`,
      );
    }

    if (frozenTask.kind === 'mask') {
      if (!regionBoundsEqual(proof.regionBound, frozenTask.regionBound)) {
        addReason('task-digest-mismatch', 'Saved proof regionBound differs from caller task.');
      }
      if (proof.maskMustStayNearCover !== frozenTask.maskMustStayNearCover) {
        addReason('task-digest-mismatch', 'Saved proof maskMustStayNearCover differs from caller task.');
      }
      if (proof.negativesMustBeEmpty !== frozenTask.negativesMustBeEmpty) {
        addReason('task-digest-mismatch', 'Saved proof negativesMustBeEmpty differs from caller task.');
      }
      if ((proof.boxTargetMode ?? 'full-box') !== frozenTask.boxTargetMode) {
        addReason('task-digest-mismatch', 'Saved proof boxTargetMode differs from caller task.');
      }
      if (!maskThresholdsEqual(proof.maskThresholds, frozenTask.thresholdPolicy?.thresholds)) {
        addReason('invalid-threshold-policy', 'Saved proof maskThresholds differ from caller threshold policy.');
      }
    } else if (frozenTask.kind === 'measure') {
      if (!measurementSpecsEqual(proof.measurementSpec, frozenTask.measurementSpec)) {
        addReason('task-digest-mismatch', 'Saved proof measurementSpec differs from caller task.');
      }
    }

    if (!limitsEqual(proof.limits, frozenTask.limits)) {
      addReason('task-digest-mismatch', 'Saved proof limits differ from caller task limits.');
    }
  }

  if (frozenTaskRes.ok && frozenSplitRes && frozenSplitRes.ok) {
    const frozenPhotos = frozenSplitRes.split;
    if (
      frozenPhotos.samples.length !== proof.samples.length
      || frozenPhotos.heldOut.length !== proof.heldOut.length
    ) {
      addReason('photo-set-mismatch', 'Provided sample or held-out count does not match the proof.');
    } else {
      for (let i = 0; i < frozenPhotos.samples.length; i += 1) {
        const entry = frozenPhotos.samples[i]!;
        const rec = proof.samples[i]!;
        if (
          entry.photoDigest !== rec.photoDigest
          || entry.photoDigest !== proof.samplePhotoDigests[i]
          || entry.photo.width !== rec.width
          || entry.photo.height !== rec.height
        ) {
          addReason('photo-set-mismatch', `sample[${i}] ('${entry.photo.id}') digest or dimensions differ from proof.`);
        }
      }
      for (let i = 0; i < frozenPhotos.heldOut.length; i += 1) {
        const entry = frozenPhotos.heldOut[i]!;
        const rec = proof.heldOut[i]!;
        const lookAlike = frozenPhotos.heldOutLookAlike[i]!;
        if (
          entry.photoDigest !== rec.photoDigest
          || entry.photoDigest !== proof.heldOutPhotoDigests[i]
          || entry.photo.width !== rec.width
          || entry.photo.height !== rec.height
        ) {
          addReason('photo-set-mismatch', `heldOut[${i}] ('${entry.photo.id}') digest or dimensions differ from proof.`);
        }
        if (rec.lookAlike !== lookAlike) {
          addReason('photo-set-mismatch', `heldOut[${i}] lookAlike=${lookAlike} differs from proof (${rec.lookAlike}).`);
        }
      }
    }

    if (frozenPhotos.distinctHeldOut !== proof.distinctHeldOut) {
      addReason(
        'insufficient-held-out',
        `distinctHeldOut=${frozenPhotos.distinctHeldOut} differs from proof (${proof.distinctHeldOut}).`,
      );
    }

    if (frozenPhotos.taskDigest !== proof.taskDigest) {
      addReason('task-digest-mismatch', 'Task definition, threshold policy, or expected answers do not match proof.taskDigest.');
    }
  }

  // Never execute tampered source or mismatched runtime/task/photo inputs.
  if (reasons.length > 0 || !frozenTaskRes.ok || !frozenSplitRes || !frozenSplitRes.ok) {
    return Object.freeze({
      status: 'stale',
      valid: false,
      reasons: Object.freeze(reasons),
      details: Object.freeze(details),
      runtimeDigest: expectedRuntimeDigest,
    });
  }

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

  // Execute and score through the single shared path configured exclusively by the caller's frozen task.
  const runOutcome = await runAndScore(
    frozenTaskRes.task,
    {
      source: parsed.source,
      ...(parsed.setReducerSource !== undefined ? { setReducerSource: parsed.setReducerSource } : {}),
    },
    frozenSplitRes.split,
    { openSandbox, runHeldOut: 'always-all' },
  );

  if (runOutcome.outcome === 'compile-error') {
    addReason('compile-failed', `Saved capability source failed compilation: ${runOutcome.reason}.`);
  } else if (runOutcome.outcome === 'sandbox-open-failed') {
    addReason('sandbox-unavailable', 'Capability sandbox failed to open during proof verification.');
  } else if (
    runOutcome.outcome === 'reduce-set-error'
    || runOutcome.outcome === 'sample-runtime-error'
    || runOutcome.outcome === 'held-out-runtime-error'
  ) {
    addReason('execution-failed', `Sandbox execution failed during proof verification: ${runOutcome.runtimeError.code}.`);
  } else {
    if (runOutcome.inputKind !== proof.inputKind) {
      addReason('invalid-saved-capability', 'Program inputKind differs from proof.inputKind.');
    }
    if (runOutcome.setSummaryDigest !== proof.setSummaryDigest) {
      addReason('set-summary-digest-mismatch', 'Re-executed set summary digest differs from proof.');
    }
    const compareSplit = (
      actualRecords: readonly CapabilityProofPhotoRecord[],
      recorded: readonly CapabilityProofPhotoRecord[],
      label: string,
    ): void => {
      for (let i = 0; i < recorded.length; i += 1) {
        const actual = actualRecords[i]!;
        const rec = recorded[i]!;
        if (actual.outputDigest !== rec.outputDigest) {
          addReason('output-digest-mismatch', `${label}[${i}] output digest differs from proof.`);
        }
        if (actual.fuelUsed !== rec.fuelUsed) {
          addReason('fuel-mismatch', `${label}[${i}] fuelUsed=${actual.fuelUsed} differs from proof (${rec.fuelUsed}).`);
        }
        if (!actual.passed || !scoresEqual(actual.score, rec.score)) {
          addReason('score-mismatch', `${label}[${i}] re-evaluated score failed or differs from proof.`);
        }
      }
    };
    compareSplit(runOutcome.sampleRecords, proof.samples, 'sample');
    compareSplit(runOutcome.heldOutRecords, proof.heldOut, 'heldOut');
  }

  return Object.freeze({
    status: reasons.length === 0 ? 'valid' : 'stale',
    valid: reasons.length === 0,
    reasons: Object.freeze(reasons),
    details: Object.freeze(details),
    runtimeDigest: expectedRuntimeDigest,
  });
}

/**
 * Re-verifies a saved capability strictly against the caller's task, expected answers, and photo
 * split. Deep-copies and freezes the caller's task, photo rasters, and reference masks at entry
 * before hashing, opening the sandbox, or scoring. Nothing from the saved record is ever used to
 * configure the sandbox, specification, thresholds, or scoring; saved fields that duplicate task
 * content are checked for exact equality and otherwise ignored. Executes through the single
 * internal `runAndScore` path shared with `authorCapability`.
 */
export async function verifyCapabilityProof(
  saved: unknown,
  photos: CapabilityVerificationPhotoInput,
  task: CapabilityVerificationTaskSpec,
  options?: CapabilityProofVerificationRuntimeOptions,
): Promise<CapabilityProofVerificationResult>;
export async function verifyCapabilityProof(
  saved: unknown,
  photos: CapabilityVerificationPhotoInput,
  options?: CapabilityProofVerificationOptions,
): Promise<CapabilityProofVerificationResult>;
export async function verifyCapabilityProof(
  saved: unknown,
  photos: CapabilityVerificationPhotoInput,
  taskOrOptions?: CapabilityVerificationTaskSpec | CapabilityProofVerificationOptions,
  maybeRuntimeOptions?: CapabilityProofVerificationRuntimeOptions,
): Promise<CapabilityProofVerificationResult> {
  // Synchronously resolve arguments and snapshot all caller inputs BEFORE any await.
  const directTask = isDirectTaskArgument(taskOrOptions);
  const runtimeOptions: CapabilityProofVerificationOptions | undefined = directTask
    ? maybeRuntimeOptions
    : (taskOrOptions as CapabilityProofVerificationOptions | undefined);
  const expectedRuntimeDigest = runtimeOptions?.expectedRuntimeDigest ?? CAPABILITY_RUNTIME_DIGEST;
  const openSandbox: CapabilitySandboxFactory | null = runtimeOptions?.openSandbox
    ?? (typeof document !== 'undefined' ? (def) => openBrowserCapabilitySandbox(def) : null);

  const normalized = normalizeVerificationPhotos(photos);
  const rawCallerTask: unknown = directTask
    ? taskOrOptions
    : (runtimeOptions?.task ?? normalized?.task);

  const frozenTaskRes = freezeCapabilityTask(rawCallerTask, {
    requireSentence: false,
    runtimeLimits: runtimeOptions?.limits,
    maskThresholdsFallback: directTask ? undefined : runtimeOptions?.maskThresholds,
    thresholdPolicyFallback: directTask ? undefined : runtimeOptions?.thresholdPolicy,
  });

  const frozenSplitRes = normalized && frozenTaskRes.ok
    ? freezeCapabilityPhotoSplit(normalized.samples, normalized.heldOut, frozenTaskRes.task)
    : null;

  const parsed = parseExecutableSavedCapability(saved);

  return verifySnapshottedCapabilityProof({
    parsed,
    normalized,
    frozenTaskRes,
    frozenSplitRes,
    expectedRuntimeDigest,
    openSandbox,
  });
}

export type VerifiedSavedCapabilityOpenResult<TSession extends CapabilitySandboxSession> =
  | {
      readonly status: 'valid';
      readonly valid: true;
      readonly verification: CapabilityProofVerificationResult;
      readonly definition: CapabilityDefinition;
      readonly session: TSession;
    }
  | {
      readonly status: 'stale';
      readonly valid: false;
      readonly verification: CapabilityProofVerificationResult;
      readonly definition: null;
      readonly session: null;
    };

/**
 * Verifies a saved capability proof against the caller's photos and task, and ONLY when
 * verification passes in this same call path, constructs a verified `CapabilityDefinition` with
 * empty `selfTests: []` (no dummy placeholder) from the exact pre-await snapshots and opens the
 * sandbox session.
 *
 * Display-only fields (`saved.capabilityId`, `saved.name`, `saved.sentence`) are never consulted
 * during verification or execution configuration; the caller's frozen task remains authoritative.
 */
export async function verifyAndOpenSavedCapabilitySandbox<
  TSession extends CapabilitySandboxSession = CapabilitySandboxSession,
>(
  saved: unknown,
  photos: CapabilityVerificationPhotoInput,
  task: CapabilityVerificationTaskSpec,
  options: Omit<CapabilityProofVerificationRuntimeOptions, 'openSandbox'> & {
    readonly openSandbox: (definition: CapabilityDefinition) => TSession | Promise<TSession>;
  },
): Promise<VerifiedSavedCapabilityOpenResult<TSession>> {
  // Synchronously snapshot saved record, task, photos, and runtime options BEFORE any await so
  // mutating caller objects during verification can never redirect the final opened definition.
  const optionsObj = typeof options === 'object' && options !== null ? options : null;
  const openSandboxProp = optionsObj ? readOwnProp(optionsObj, 'openSandbox') : { present: false as const };
  const expectedDigestProp = optionsObj ? readOwnProp(optionsObj, 'expectedRuntimeDigest') : { present: false as const };
  const limitsProp = optionsObj ? readOwnProp(optionsObj, 'limits') : { present: false as const };

  const openSandboxSnapshot: ((definition: CapabilityDefinition) => TSession | Promise<TSession>) | null =
    openSandboxProp.present && typeof openSandboxProp.value === 'function'
      ? (openSandboxProp.value as (definition: CapabilityDefinition) => TSession | Promise<TSession>)
      : null;
  const expectedRuntimeDigestSnapshot =
    expectedDigestProp.present && typeof expectedDigestProp.value === 'string'
      ? expectedDigestProp.value
      : CAPABILITY_RUNTIME_DIGEST;
  const runtimeLimitsSnapshot = limitsProp.present
    ? (limitsProp.value as Partial<CapabilityLimits> | undefined)
    : undefined;

  const parsedSnapshot = parseExecutableSavedCapability(saved);
  const normalizedSnapshot = normalizeVerificationPhotos(photos);
  const frozenTaskRes = freezeCapabilityTask(task, {
    requireSentence: false,
    runtimeLimits: runtimeLimitsSnapshot,
  });
  const frozenSplitRes = normalizedSnapshot && frozenTaskRes.ok
    ? freezeCapabilityPhotoSplit(normalizedSnapshot.samples, normalizedSnapshot.heldOut, frozenTaskRes.task)
    : null;

  const verification = await verifySnapshottedCapabilityProof({
    parsed: parsedSnapshot,
    normalized: normalizedSnapshot,
    frozenTaskRes,
    frozenSplitRes,
    expectedRuntimeDigest: expectedRuntimeDigestSnapshot,
    openSandbox: openSandboxSnapshot,
  });
  if (!verification.valid || !parsedSnapshot || !frozenTaskRes.ok || !openSandboxSnapshot) {
    return Object.freeze({
      status: 'stale',
      valid: false,
      verification,
      definition: null,
      session: null,
    });
  }

  const frozenTask = frozenTaskRes.task;
  const inputKind: CapabilityInputKind = parsedSnapshot.setReducerSource !== undefined
    ? 'photo-and-set-summary'
    : 'photo-rgba8';

  const sourceDigest = computeCapabilitySourceDigest({
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: parsedSnapshot.proof.stdRevision,
    source: parsedSnapshot.source,
    ...(parsedSnapshot.setReducerSource !== undefined
      ? { setReducerSource: parsedSnapshot.setReducerSource }
      : {}),
  });
  const withoutContentDigest: Omit<CapabilityDefinition, 'contentDigest'> = {
    schema: PROJECT_CAPABILITY_SCHEMA,
    capabilityId: frozenTask.capabilityId,
    version: 1,
    name: frozenTask.name,
    description: frozenTask.sentence.slice(0, 160),
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: parsedSnapshot.proof.stdRevision,
    stage: frozenTask.stage,
    inputKind,
    outputKind: frozenTask.outputKind,
    ...(frozenTask.regionBound !== undefined
      ? { regionBound: Object.freeze({ ...frozenTask.regionBound }) }
      : {}),
    ...(frozenTask.measurementSpec !== undefined
      ? { measurementSpec: Object.freeze({ ...frozenTask.measurementSpec }) }
      : {}),
    limits: Object.freeze({ ...frozenTask.limits }),
    source: parsedSnapshot.source,
    sourceDigest,
    ...(parsedSnapshot.setReducerSource !== undefined
      ? { setReducerSource: parsedSnapshot.setReducerSource }
      : {}),
    selfTests: Object.freeze([]),
  };
  const contentDigest = computeCapabilityDigest(withoutContentDigest);
  const definition: CapabilityDefinition = Object.freeze({
    ...withoutContentDigest,
    contentDigest,
  });

  // Mint empty-selfTest authority privately in this helper only after verification succeeded, and
  // confirm full structural + digest validation before handing it to the snapshotted sandbox opener.
  verifiedSavedEmptySelfTestDefs.add(definition);
  const validated = parseCapabilityDefinition(definition);
  if (validated !== definition) {
    verifiedSavedEmptySelfTestDefs.delete(definition);
    throw new Error(`Invalid verified capability definition '${frozenTask.capabilityId}'.`);
  }

  const session = await openSandboxSnapshot(definition);
  return Object.freeze({
    status: 'valid',
    valid: true,
    verification,
    definition,
    session,
  });
}
