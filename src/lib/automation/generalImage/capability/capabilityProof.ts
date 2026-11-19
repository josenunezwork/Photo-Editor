/**
 * Saved capability artifacts, deterministic proof serialization, strict untrusted parsing, and
 * re-execution proof verification for `project-capability-v1`.
 *
 * A saved capability pairs source code (`source` and optional `setReducerSource`) with its
 * deterministic `CapabilityProof` (language version, runtime digest, sample and held-out photo
 * digests, per-photo scores, attempts used, fuel, and optional wall-clock time). `parseSavedCapability`
 * rejects unknown keys, oversized payloads, malformed bounds, digest mismatches, and credential-shaped
 * strings fail-closed. `verifyCapabilityProof` re-checks all digests, re-compiles, and re-runs the
 * capability inside the sandbox to confirm outputs and scores, reporting `stale` with explicit reasons
 * on any source edit, runtime change, or photo-set drift.
 *
 * Fail direction: any structural error, credential string, digest mismatch, compile failure, sandbox
 * failure, or score mismatch returns `null` from parsers and `{ status: 'stale', valid: false }` from
 * verification.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityAuthoring.ts` produces saved proofs;
 * `src/lib/automation/core/planningGoalSafety.ts` supplies `hasPortableCredentialOrToken`.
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
import {
  ALLOWED_DOT_PROPERTIES,
  ALLOWED_KEYWORDS,
  compileCapabilityUnit,
  MAX_CAPABILITY_AST_DEPTH,
  MAX_CAPABILITY_ELSE_IF_CHAIN,
} from './capabilityCompiler';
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
  resampleRgba8Deterministic,
  scoreValidatedResult,
  type CapabilityExpectedAnswer,
  type CapabilityMaskScore,
  type CapabilityMaskThresholds,
  type CapabilityMeasureScore,
  type CapabilityPhotoScore,
  type CapabilityVerdictScore,
} from './capabilityScoring';
import { CAPABILITY_STD_FACTORY_SOURCE } from './capabilityStd';
import { buildCapabilityWorkerSource } from './capabilityWorkerSource';

export const SAVED_CAPABILITY_SCHEMA = 'saved-capability-proof-v1' as const;
export const CAPABILITY_PROOF_SCHEMA = 'capability-proof-v1' as const;
export const CAPABILITY_PROOF_DIGEST_DOMAIN = 'capability-proof-v1' as const;
export const CAPABILITY_RUNTIME_DIGEST_DOMAIN = 'capability-runtime-v1' as const;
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
  /** Observed wall-clock latency in ms (informational; excluded from deterministic `proofDigest`). */
  readonly timeMs?: number;
}

export interface CapabilityProof {
  readonly schema: typeof CAPABILITY_PROOF_SCHEMA;
  readonly languageVersion: typeof CAPABILITY_RUNTIME_ID;
  readonly stdRevision: typeof CAPABILITY_STD_REVISION;
  readonly runtimeDigest: string;
  readonly taskKind: CapabilityTaskKind;
  readonly taskSentence: string;
  readonly outputKind: CapabilityOutputKind;
  readonly inputKind: CapabilityInputKind;
  readonly stage: CapabilityStage;
  readonly regionBound?: CapabilityRegionBound;
  readonly measurementSpec?: CapabilityMeasurementSpec;
  readonly limits: CapabilityLimits;
  readonly sourceDigest: string;
  readonly setSummaryDigest: string | null;
  readonly status: CapabilityAuthoringStatus;
  readonly attemptsUsed: number;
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

export type CapabilityVerificationPhotoInput =
  | readonly CapabilityNamedPhoto[]
  | {
      readonly samples: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
      readonly heldOut: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
    };

export interface CapabilityProofVerificationOptions {
  readonly openSandbox?: CapabilitySandboxFactory;
  /** Override for tests checking stale-on-runtime-change; defaults to `CAPABILITY_RUNTIME_DIGEST`. */
  readonly expectedRuntimeDigest?: string;
  readonly maskThresholds?: Partial<CapabilityMaskThresholds>;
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

let cachedRuntimeDigest: string | null = null;

/**
 * Computes a deterministic digest over the active capability compiler allowlists, `capability-std-v1`
 * source, hard ceilings, verdict table, and both browser/Node sandbox bootstrap emissions.
 */
export function computeCapabilityRuntimeDigest(): string {
  if (cachedRuntimeDigest !== null) return cachedRuntimeDigest;

  const probeDef = buildCapabilityDefinition({
    schema: PROJECT_CAPABILITY_SCHEMA,
    capabilityId: 'cap-runtime-digest-probe',
    version: 1,
    name: 'Runtime Digest Probe',
    description: 'Internal probe used to fingerprint compiler and sandbox runtime code.',
    runtime: CAPABILITY_RUNTIME_ID,
    stdRevision: CAPABILITY_STD_REVISION,
    stage: 'pre-subject',
    inputKind: 'photo-rgba8',
    outputKind: 'exclusion-mask',
    regionBound: { scope: 'full-frame', maxChangedFraction: 0.25 },
    limits: {
      maxCodeBytes: 1_024,
      maxMemoryBytes: 4 * 1024 * 1024,
      maxFuel: 100_000,
      maxMilliseconds: 250,
    },
    source: 'function run(photo, std, summary) { return std.u8(photo.width * photo.height); }',
    selfTests: [
      {
        name: 'probe',
        width: 1,
        height: 1,
        rgba: [255, 255, 255, 255],
        expectNonZeroMin: 0,
        expectNonZeroMax: 0,
      },
    ],
  });

  const payload = canonicalStableJson(
    {
      schema: 'capability-runtime-digest-v1',
      runtime: CAPABILITY_RUNTIME_ID,
      stdRevision: CAPABILITY_STD_REVISION,
      hardCeilings: CAPABILITY_HARD_CEILINGS,
      verdictReasons: CAPABILITY_VERDICT_REASONS,
      astDepth: MAX_CAPABILITY_AST_DEPTH,
      elseIfChain: MAX_CAPABILITY_ELSE_IF_CHAIN,
      allowedKeywords: [...ALLOWED_KEYWORDS].sort(),
      allowedDotProperties: [...ALLOWED_DOT_PROPERTIES].sort(),
      stdSourceDigest: sha256Utf8Sync(CAPABILITY_STD_FACTORY_SOURCE, 'capability-std-source-v1'),
      browserWorkerDigest: sha256Utf8Sync(
        buildCapabilityWorkerSource(probeDef, 'browser'),
        'capability-browser-worker-v1',
      ),
      nodeVmDigest: sha256Utf8Sync(
        buildCapabilityWorkerSource(probeDef, 'node'),
        'capability-node-vm-v1',
      ),
    },
    CAPABILITY_JSON_BUDGET,
  );
  cachedRuntimeDigest = sha256Utf8Sync(payload, CAPABILITY_RUNTIME_DIGEST_DOMAIN);
  return cachedRuntimeDigest;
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
    taskKind: proof.taskKind,
    taskSentence: proof.taskSentence,
    outputKind: proof.outputKind,
    inputKind: proof.inputKind,
    stage: proof.stage,
    ...(proof.regionBound !== undefined ? { regionBound: { ...proof.regionBound } } : {}),
    ...(proof.measurementSpec !== undefined ? { measurementSpec: { ...proof.measurementSpec } } : {}),
    limits: { ...proof.limits },
    sourceDigest: proof.sourceDigest,
    setSummaryDigest: proof.setSummaryDigest,
    status: proof.status,
    attemptsUsed: proof.attemptsUsed,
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
    ...input,
    limits: Object.freeze({ ...input.limits }),
    ...(input.regionBound !== undefined ? { regionBound: Object.freeze({ ...input.regionBound }) } : {}),
    ...(input.measurementSpec !== undefined ? { measurementSpec: Object.freeze({ ...input.measurementSpec }) } : {}),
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
): CapabilityProofPhotoRecord | null {
  const rec = readExactDataRecord(value, {
    required: ['photoId', 'photoDigest', 'width', 'height', 'passed', 'score', 'fuelUsed', 'usedBytes', 'outputDigest'],
    optional: ['timeMs'],
  });
  if (!rec) return null;
  if (!isPlainSingleLine(rec.photoId, 200)) return null;
  if (!isSha256Hex(rec.photoDigest) || !isSha256Hex(rec.outputDigest)) return null;
  if (!isSafeIntInRange(rec.width, 1, CAPABILITY_HARD_CEILINGS.maxInputDimension)) return null;
  if (!isSafeIntInRange(rec.height, 1, CAPABILITY_HARD_CEILINGS.maxInputDimension)) return null;
  if (rec.width * rec.height > CAPABILITY_HARD_CEILINGS.maxInputPixels) return null;
  if (typeof rec.passed !== 'boolean') return null;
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
      'schema', 'languageVersion', 'stdRevision', 'runtimeDigest',
      'taskKind', 'taskSentence', 'outputKind', 'inputKind', 'stage',
      'limits', 'sourceDigest', 'setSummaryDigest', 'status', 'attemptsUsed',
      'samplePhotoDigests', 'heldOutPhotoDigests', 'samples', 'heldOut', 'proofDigest',
    ],
    optional: ['regionBound', 'measurementSpec'],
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
  if (!isSha256Hex(proofRec.runtimeDigest)) return null;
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
  if (proofRec.taskKind === 'mask') {
    const rb = readExactDataRecord(proofRec.regionBound, { required: ['scope', 'maxChangedFraction'] });
    if (!rb) return null;
    if (
      rb.scope !== 'corners'
      && rb.scope !== 'border-band'
      && rb.scope !== 'exterior-only'
      && rb.scope !== 'full-frame'
    ) {
      return null;
    }
    if (
      !isFiniteInRange(
        rb.maxChangedFraction,
        CAPABILITY_HARD_CEILINGS.minChangedFraction,
        CAPABILITY_HARD_CEILINGS.maxChangedFraction,
      )
    ) {
      return null;
    }
    regionBound = Object.freeze({ scope: rb.scope, maxChangedFraction: rb.maxChangedFraction });
  } else if (proofRec.regionBound !== undefined) {
    return null;
  }

  let measurementSpec: CapabilityMeasurementSpec | undefined;
  if (proofRec.taskKind === 'measure') {
    const ms = readExactDataRecord(proofRec.measurementSpec, { required: ['count', 'min', 'max'] });
    if (!ms) return null;
    if (!isSafeIntInRange(ms.count, 1, CAPABILITY_HARD_CEILINGS.maxMeasurementCount)) return null;
    if (!isFiniteInRange(ms.min, -CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude, CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude)) {
      return null;
    }
    if (!isFiniteInRange(ms.max, ms.min, CAPABILITY_HARD_CEILINGS.maxMeasurementMagnitude)) return null;
    measurementSpec = Object.freeze({ count: ms.count, min: ms.min, max: ms.max });
  } else if (proofRec.measurementSpec !== undefined) {
    return null;
  }

  if (!isSha256Hex(proofRec.sourceDigest)) return null;
  if (proofRec.setSummaryDigest !== null && !isSha256Hex(proofRec.setSummaryDigest)) return null;
  if (proofRec.status !== 'proven' && proofRec.status !== 'not-proven' && proofRec.status !== 'refused') return null;
  if (!isSafeIntInRange(proofRec.attemptsUsed, 0, MAX_PROOF_ATTEMPTS)) return null;
  if (!isSha256Hex(proofRec.proofDigest)) return null;

  const rawSampleDigests = readDenseDataArray(proofRec.samplePhotoDigests, MAX_PROOF_PHOTOS_PER_SPLIT);
  const rawHeldOutDigests = readDenseDataArray(proofRec.heldOutPhotoDigests, MAX_PROOF_PHOTOS_PER_SPLIT);
  const rawSamples = readDenseDataArray(proofRec.samples, MAX_PROOF_PHOTOS_PER_SPLIT);
  const rawHeldOut = readDenseDataArray(proofRec.heldOut, MAX_PROOF_PHOTOS_PER_SPLIT);
  if (!rawSampleDigests || !rawHeldOutDigests || !rawSamples || !rawHeldOut) return null;

  const samplePhotoDigests: string[] = [];
  for (let i = 0; i < rawSampleDigests.length; i += 1) {
    const d = rawSampleDigests[i];
    if (!isSha256Hex(d)) return null;
    samplePhotoDigests.push(d);
  }
  const heldOutPhotoDigests: string[] = [];
  for (let i = 0; i < rawHeldOutDigests.length; i += 1) {
    const d = rawHeldOutDigests[i];
    if (!isSha256Hex(d)) return null;
    heldOutPhotoDigests.push(d);
  }

  const samples: CapabilityProofPhotoRecord[] = [];
  for (let i = 0; i < rawSamples.length; i += 1) {
    const parsedRow = parsePhotoRecord(rawSamples[i], proofRec.taskKind, limits);
    if (!parsedRow) return null;
    samples.push(parsedRow);
  }
  const heldOut: CapabilityProofPhotoRecord[] = [];
  for (let i = 0; i < rawHeldOut.length; i += 1) {
    const parsedRow = parsePhotoRecord(rawHeldOut[i], proofRec.taskKind, limits);
    if (!parsedRow) return null;
    heldOut.push(parsedRow);
  }

  const proof: CapabilityProof = Object.freeze({
    schema: proofRec.schema,
    languageVersion: proofRec.languageVersion as typeof CAPABILITY_RUNTIME_ID,
    stdRevision: proofRec.stdRevision as typeof CAPABILITY_STD_REVISION,
    runtimeDigest: proofRec.runtimeDigest,
    taskKind: proofRec.taskKind,
    taskSentence: proofRec.taskSentence,
    outputKind: proofRec.outputKind,
    inputKind: proofRec.inputKind,
    stage: proofRec.stage,
    ...(regionBound !== undefined ? { regionBound } : {}),
    ...(measurementSpec !== undefined ? { measurementSpec } : {}),
    limits,
    sourceDigest: proofRec.sourceDigest,
    setSummaryDigest: proofRec.setSummaryDigest,
    status: proofRec.status,
    attemptsUsed: proofRec.attemptsUsed,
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
 * oversized payloads, credential-shaped strings, invalid bounds, and digest mismatches.
 */
export function parseSavedCapability(value: unknown): SavedCapability | null {
  return parseSavedCapabilityStructure(value, true);
}

/** Bounds raw JSON UTF-8 size before calling `JSON.parse`, then runs `parseSavedCapability`. */
export function parseSavedCapabilityJson(jsonText: string): SavedCapability | null {
  if (typeof jsonText !== 'string' || jsonText.length === 0) return null;
  if (utf8ByteLength(jsonText) > MAX_SAVED_CAPABILITY_JSON_BYTES) return null;
  if (containsCredentialShapedString(jsonText)) return null;
  try {
    return parseSavedCapability(JSON.parse(jsonText));
  } catch {
    return null;
  }
}

function normalizeVerificationPhotos(
  photos: CapabilityVerificationPhotoInput,
  sampleCount: number,
  heldOutCount: number,
): {
  readonly samples: readonly CapabilityVerificationSampleEntry[];
  readonly heldOut: readonly CapabilityVerificationSampleEntry[];
} | null {
  if (Array.isArray(photos)) {
    if (photos.length !== sampleCount + heldOutCount) return null;
    return {
      samples: photos.slice(0, sampleCount).map((photo) => ({ photo })),
      heldOut: photos.slice(sampleCount).map((photo) => ({ photo })),
    };
  }
  const split = photos as {
    readonly samples: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
    readonly heldOut: readonly (CapabilityNamedPhoto | CapabilityVerificationSampleEntry)[];
  };
  const mapEntry = (
    item: CapabilityNamedPhoto | CapabilityVerificationSampleEntry,
  ): CapabilityVerificationSampleEntry => ('photo' in item ? item : { photo: item });

  return {
    samples: split.samples.map(mapEntry),
    heldOut: split.heldOut.map(mapEntry),
  };
}

function scoresEqual(a: CapabilityPhotoScore, b: CapabilityPhotoScore): boolean {
  return canonicalStableJson(toPlainScore(a), SAVED_CAPABILITY_JSON_BUDGET)
    === canonicalStableJson(toPlainScore(b), SAVED_CAPABILITY_JSON_BUDGET);
}

/**
 * Re-verifies a saved capability against its proof and photo set.
 * Confirms structural validity, source digest, proof digest, runtime digest, photo digests,
 * compilation, and sandbox re-execution outputs/fuel/scores. Any mismatch returns `status: 'stale'`
 * with machine-readable reasons.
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
      details: Object.freeze(['Saved capability failed strict structural, size, or credential validation.']),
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

  if (
    proof.samples.length === 0
    || proof.heldOut.length === 0
    || proof.samples.length !== proof.samplePhotoDigests.length
    || proof.heldOut.length !== proof.heldOutPhotoDigests.length
  ) {
    addReason('photo-set-mismatch', 'Proof sample or held-out photo records are incomplete.');
  }

  const normalized = normalizeVerificationPhotos(photos, proof.samples.length, proof.heldOut.length);
  if (!normalized) {
    addReason('photo-set-mismatch', 'Provided photo count does not match the proof.');
  } else {
    if (
      normalized.samples.length !== proof.samples.length
      || normalized.heldOut.length !== proof.heldOut.length
    ) {
      addReason('photo-set-mismatch', 'Provided sample or held-out count does not match the proof.');
    } else {
      const checkSplit = (
        entries: readonly CapabilityVerificationSampleEntry[],
        recorded: readonly CapabilityProofPhotoRecord[],
        digests: readonly string[],
        label: string,
      ): void => {
        for (let i = 0; i < recorded.length; i += 1) {
          const entry = entries[i]!;
          const rec = recorded[i]!;
          const expectedDigest = digests[i]!;
          if (
            !(entry.photo.rgba instanceof Uint8Array)
            || entry.photo.rgba.byteLength !== entry.photo.width * entry.photo.height * 4
          ) {
            addReason('photo-set-mismatch', `${label}[${i}] has invalid RGBA8 raster bytes.`);
            continue;
          }
          const actualPhotoDigest = computeCapabilityPhotoDigest(entry.photo);
          if (
            actualPhotoDigest !== rec.photoDigest
            || actualPhotoDigest !== expectedDigest
            || entry.photo.width !== rec.width
            || entry.photo.height !== rec.height
          ) {
            addReason('photo-set-mismatch', `${label}[${i}] ('${entry.photo.id}') digest or dimensions differ from proof.`);
          }
        }
      };
      checkSplit(normalized.samples, proof.samples, proof.samplePhotoDigests, 'sample');
      checkSplit(normalized.heldOut, proof.heldOut, proof.heldOutPhotoDigests, 'heldOut');
    }
  }

  // Never execute tampered source or mismatched runtime/photo inputs.
  if (reasons.length > 0 || !normalized) {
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

  const session = await openSandbox(def);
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
        if (entry.expected !== undefined) {
          const actualScore = scoreValidatedResult(
            exec.result,
            entry.photo.width,
            entry.photo.height,
            entry.expected,
            options?.maskThresholds,
          );
          if (!actualScore.passed || !scoresEqual(actualScore, rec.score)) {
            addReason('score-mismatch', `${label}[${i}] re-evaluated score differs from proof.`);
          }
        }
      }
    };

    await verifySplit(normalized.samples, proof.samples, 'sample');
    await verifySplit(normalized.heldOut, proof.heldOut, 'heldOut');
  } catch {
    addReason('execution-failed', 'Sandbox execution failed during proof verification.');
  } finally {
    await session.close();
  }

  return Object.freeze({
    status: reasons.length === 0 ? 'valid' : 'stale',
    valid: reasons.length === 0,
    reasons: Object.freeze(reasons),
    details: Object.freeze(details),
    runtimeDigest: expectedRuntimeDigest,
  });
}
