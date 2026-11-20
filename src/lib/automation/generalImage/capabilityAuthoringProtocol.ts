/**
 * Strict wire protocol for turn-by-turn capability authoring (`POST /v1/capability/author`).
 *
 * Enforces exact keys at every depth, explicit per-run confirmation (`confirmed: true`), opt-in
 * sample thumbnails (`shareThumbnails === false` forbids `sampleThumbnails` on the wire), bounded
 * turn counts (`<= 4`) and spend caps (`<= $1.40`), and absolute exclusion of held-out photo data
 * or credential-shaped strings from outbound payloads.
 *
 * Fail direction: any unknown key, held-out field, oversized thumbnail, unconfirmed request, or
 * malformed receipt returns `null` so nothing is dispatched or trusted.
 */
import { readExactDataRecord } from '@/lib/automation/core/exactData';
import { hasPortableCredentialOrToken } from '@/lib/automation/core/planningGoalSafety';
import type {
  CapabilityAttemptFeedback,
  CapabilitySampleFeedbackRow,
  CapabilitySampleSummary,
} from './capability/capabilityAuthoring';
import type {
  CAPABILITY_RUNTIME_ID,
  CAPABILITY_STD_REVISION,
  CapabilityMeasurementSpec,
  CapabilityOutputKind,
  CapabilityRegionBound,
  CapabilitySandboxErrorCode,
} from './capability/capabilityProtocol';
import type { CapabilityTaskKind } from './capability/capabilityProof';
import type {
  CapabilityExpectedSummary,
  CapabilityMaskBox,
  CapabilityMaskBoxTargetMode,
  CapabilityPhotoScore,
} from './capability/capabilityScoring';
import {
  isProjectCapabilityAuthoringRecipient,
  PROJECT_CAPABILITY_AUTHORING,
  type ProjectCapabilityAuthoringRecipient,
} from './capabilityAuthoringLimits';

export {
  capabilityAuthoringRecipientDisplayName,
  isProjectCapabilityAuthoringRecipient,
  PROJECT_CAPABILITY_AUTHORING,
  PROJECT_CAPABILITY_AUTHORING_RECIPIENT_NAMES,
  PROJECT_CAPABILITY_AUTHORING_RECIPIENTS,
  type ProjectCapabilityAuthoringRecipient,
} from './capabilityAuthoringLimits';

export interface ProjectCapabilityAuthoringSamplePreview {
  readonly photoId: string;
  readonly width: number;
  readonly height: number;
  readonly dataUrl: string;
}

export interface ProjectCapabilityAuthoringTaskWire {
  readonly kind: CapabilityTaskKind;
  readonly sentence: string;
  readonly outputKind: CapabilityOutputKind;
  readonly useSetSummary: boolean;
  readonly regionBound?: CapabilityRegionBound;
  readonly boxTargetMode?: CapabilityMaskBoxTargetMode;
  readonly measurementSpec?: CapabilityMeasurementSpec;
}

export interface ProjectCapabilityAuthoringTurnRequest {
  readonly version: typeof PROJECT_CAPABILITY_AUTHORING.version;
  readonly runId: string;
  readonly taskDigest: string;
  readonly attempt: number;
  readonly maxAttempts: number;
  readonly recipient: ProjectCapabilityAuthoringRecipient;
  readonly capMicros: number;
  readonly confirmed: true;
  readonly shareThumbnails: boolean;
  readonly languageVersion: typeof CAPABILITY_RUNTIME_ID;
  readonly stdRevision: typeof CAPABILITY_STD_REVISION;
  readonly languageReference: string;
  readonly task: ProjectCapabilityAuthoringTaskWire;
  readonly samples: readonly CapabilitySampleSummary[];
  /** Present ONLY when `shareThumbnails === true`; sample thumbnails only (`<= 256 px`), never held-out. */
  readonly sampleThumbnails?: readonly ProjectCapabilityAuthoringSamplePreview[];
  /** Feedback from the immediately preceding sample attempt (never held-out). */
  readonly previousAttempt: CapabilityAttemptFeedback | null;
}

export type ProjectCapabilityAuthoringRefusal =
  | 'unavailable'
  | 'invalid'
  | 'already-started'
  | 'task-mismatch'
  | 'cap-exceeded'
  | 'turn-limit-reached'
  | 'proposal-rejected'
  | 'provider-failed';

const REFUSALS: readonly ProjectCapabilityAuthoringRefusal[] = [
  'unavailable',
  'invalid',
  'already-started',
  'task-mismatch',
  'cap-exceeded',
  'turn-limit-reached',
  'proposal-rejected',
  'provider-failed',
];

export interface ProjectCapabilityAuthoringSpend {
  readonly calls: number;
  readonly actualMicros: number;
  readonly unsettledMicros: number;
}

export interface ProjectCapabilityAuthoringReceipt {
  readonly active: boolean;
  readonly spend: ProjectCapabilityAuthoringSpend;
}

export interface ProjectCapabilityAuthoringStatus {
  readonly version: typeof PROJECT_CAPABILITY_AUTHORING.version;
  readonly ready: boolean;
  readonly recipient?: ProjectCapabilityAuthoringRecipient;
  readonly model?: string;
}

export type ProjectCapabilityAuthoringTurnResult =
  | {
      readonly status: 'proposed';
      readonly source: string;
      readonly setReducerSource?: string;
      readonly model: string;
      readonly spend: ProjectCapabilityAuthoringSpend;
    }
  | {
      readonly status: ProjectCapabilityAuthoringRefusal;
      readonly spend: ProjectCapabilityAuthoringSpend;
    };

const RUNTIME_ID: typeof CAPABILITY_RUNTIME_ID = 'capability-js-v1';
const STD_REVISION: typeof CAPABILITY_STD_REVISION = 'capability-std-v2';

const TASK_KINDS: readonly CapabilityTaskKind[] = ['mask', 'measure', 'verdict'];
const OUTPUT_KINDS: readonly CapabilityOutputKind[] = ['exclusion-mask', 'subject-mask', 'measurement', 'verdict'];
const REGION_SCOPES: readonly CapabilityRegionBound['scope'][] = ['corners', 'border-band', 'exterior-only', 'full-frame'];
const BOX_TARGET_MODES: readonly CapabilityMaskBoxTargetMode[] = ['full-box', 'non-background-ink'];
const SANDBOX_ERROR_CODES: readonly CapabilitySandboxErrorCode[] = [
  'capability-fuel-exhausted',
  'capability-memory-limit',
  'capability-deadline-exceeded',
  'capability-sandbox-blocked',
  'capability-stack-overflow',
  'capability-out-of-memory',
  'capability-vm-compile-failed',
  'capability-invalid-input-buffer',
  'capability-invalid-output-type',
  'capability-invalid-output-shape',
  'capability-invalid-output-value',
  'capability-outside-declared-region',
  'capability-exceeded-changed-fraction',
  'capability-invalid-set-summary',
  'capability-missing-entry',
  'capability-no-set-reducer',
  'capability-async-not-allowed',
  'capability-invalid-worker-message',
  'capability-reply-too-large',
  'capability-stray-output',
  'capability-worker-crashed',
  'capability-frame-unavailable',
  'capability-session-closed',
  'capability-invalid-definition',
  'capability-execution-error',
];

function boundedInteger(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

function finiteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function safeString(value: unknown, min: number, max: number): value is string {
  return typeof value === 'string' && value.length >= min && value.length <= max;
}

export function isProjectCapabilityAuthoringRunId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
}

function isSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
}

function isModelId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9._-]{1,100}$/.test(value);
}

/** Recursive guard rejecting held-out keys or credential-shaped strings at any depth. */
function containsForbiddenKeyOrCredential(root: unknown): boolean {
  const stack: unknown[] = [root];
  let visited = 0;
  while (stack.length > 0) {
    visited += 1;
    if (visited > 10_000) return true;
    const current = stack.pop();
    if (typeof current === 'string') {
      if (hasPortableCredentialOrToken(current)) return true;
      continue;
    }
    if (Array.isArray(current)) {
      for (let i = 0; i < current.length; i += 1) stack.push(current[i]);
      continue;
    }
    if (typeof current === 'object' && current !== null) {
      for (const [key, value] of Object.entries(current)) {
        if (/held.?out/i.test(key) || hasPortableCredentialOrToken(key)) return true;
        stack.push(value);
      }
    }
  }
  return false;
}

function parseMaskBox(raw: unknown): CapabilityMaskBox | null {
  const rec = readExactDataRecord(raw, { required: ['x', 'y', 'width', 'height'] });
  if (!rec
    || !boundedInteger(rec.x, 0, 100_000)
    || !boundedInteger(rec.y, 0, 100_000)
    || !boundedInteger(rec.width, 1, 100_000)
    || !boundedInteger(rec.height, 1, 100_000)) {
    return null;
  }
  return { x: rec.x, y: rec.y, width: rec.width, height: rec.height };
}

function parseMaskBoxArray(raw: unknown, maxItems = 32): readonly CapabilityMaskBox[] | null {
  if (!Array.isArray(raw) || raw.length > maxItems) return null;
  const boxes: CapabilityMaskBox[] = [];
  for (const item of raw) {
    const parsed = parseMaskBox(item);
    if (!parsed) return null;
    boxes.push(parsed);
  }
  return boxes;
}

function parseNumberArray(raw: unknown, maxItems = 16): readonly number[] | null {
  if (!Array.isArray(raw) || raw.length > maxItems) return null;
  const values: number[] = [];
  for (const item of raw) {
    if (!finiteNumber(item)) return null;
    values.push(item);
  }
  return values;
}

function parseExpectedSummary(raw: unknown): CapabilityExpectedSummary | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const kind = (raw as { kind?: unknown }).kind;
  if (kind === 'mask') {
    const rec = readExactDataRecord(raw, {
      required: ['kind', 'mode', 'referencePositivePixels', 'mustCoverBoxes', 'mustStayClearBoxes', 'expectEmpty'],
      optional: ['protectedPixels', 'protectedBoxes'],
    });
    if (!rec) return null;
    if (rec.mode !== 'reference-mask' && rec.mode !== 'boxes' && rec.mode !== 'empty') return null;
    if (!boundedInteger(rec.referencePositivePixels, 0, 100_000_000) || typeof rec.expectEmpty !== 'boolean') return null;
    const mustCoverBoxes = parseMaskBoxArray(rec.mustCoverBoxes);
    const mustStayClearBoxes = parseMaskBoxArray(rec.mustStayClearBoxes);
    if (!mustCoverBoxes || !mustStayClearBoxes) return null;
    const protectedPixels = rec.protectedPixels === undefined
      ? undefined
      : boundedInteger(rec.protectedPixels, 0, 100_000_000) ? rec.protectedPixels : null;
    if (protectedPixels === null) return null;
    const protectedBoxes = rec.protectedBoxes === undefined
      ? undefined
      : parseMaskBoxArray(rec.protectedBoxes);
    if (protectedBoxes === null) return null;
    return {
      kind: 'mask',
      mode: rec.mode,
      referencePositivePixels: rec.referencePositivePixels,
      mustCoverBoxes,
      mustStayClearBoxes,
      expectEmpty: rec.expectEmpty,
      ...(protectedPixels !== undefined ? { protectedPixels } : {}),
      ...(protectedBoxes !== undefined ? { protectedBoxes } : {}),
    };
  }
  if (kind === 'measure') {
    const rec = readExactDataRecord(raw, { required: ['kind', 'count', 'min', 'max'] });
    if (!rec || !boundedInteger(rec.count, 1, 16)) return null;
    const min = parseNumberArray(rec.min, 16);
    const max = parseNumberArray(rec.max, 16);
    if (!min || !max || min.length !== rec.count || max.length !== rec.count) return null;
    return { kind: 'measure', count: rec.count, min, max };
  }
  if (kind === 'verdict') {
    const rec = readExactDataRecord(raw, { required: ['kind', 'pass', 'allowedReasonCodes'] });
    if (!rec || typeof rec.pass !== 'boolean' || !Array.isArray(rec.allowedReasonCodes) || rec.allowedReasonCodes.length > 16) return null;
    const codes: number[] = [];
    for (const item of rec.allowedReasonCodes) {
      if (!boundedInteger(item, 0, 15)) return null;
      codes.push(item);
    }
    return { kind: 'verdict', pass: rec.pass, allowedReasonCodes: codes };
  }
  return null;
}

function parseSampleSummary(raw: unknown): CapabilitySampleSummary | null {
  const rec = readExactDataRecord(raw, { required: ['photoId', 'width', 'height', 'expected'] });
  if (!rec
    || !safeString(rec.photoId, 1, 200)
    || !boundedInteger(rec.width, 1, 100_000)
    || !boundedInteger(rec.height, 1, 100_000)) {
    return null;
  }
  const expected = parseExpectedSummary(rec.expected);
  if (!expected) return null;
  return { photoId: rec.photoId, width: rec.width, height: rec.height, expected };
}

function parsePhotoScore(raw: unknown): CapabilityPhotoScore | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const kind = (raw as { kind?: unknown }).kind;
  if (kind === 'mask') {
    const rec = readExactDataRecord(raw, {
      required: ['kind', 'passed', 'coverRequired', 'clearRequired', 'iou', 'maskedPixels', 'totalPixels', 'failureReason'],
    });
    if (!rec
      || typeof rec.passed !== 'boolean'
      || !finiteNumber(rec.coverRequired)
      || !finiteNumber(rec.clearRequired)
      || (rec.iou !== null && !finiteNumber(rec.iou))
      || !boundedInteger(rec.maskedPixels, 0, 100_000_000)
      || !boundedInteger(rec.totalPixels, 1, 100_000_000)
      || (rec.failureReason !== null && !safeString(rec.failureReason, 1, 240))) {
      return null;
    }
    return {
      kind: 'mask',
      passed: rec.passed,
      coverRequired: rec.coverRequired,
      clearRequired: rec.clearRequired,
      iou: rec.iou,
      maskedPixels: rec.maskedPixels,
      totalPixels: rec.totalPixels,
      failureReason: rec.failureReason,
    };
  }
  if (kind === 'measure') {
    const rec = readExactDataRecord(raw, {
      required: ['kind', 'passed', 'values', 'maxError', 'outOfRangeCount', 'failureReason'],
    });
    if (!rec || typeof rec.passed !== 'boolean' || !finiteNumber(rec.maxError)
      || !boundedInteger(rec.outOfRangeCount, 0, 16)
      || (rec.failureReason !== null && !safeString(rec.failureReason, 1, 240))) {
      return null;
    }
    const values = parseNumberArray(rec.values, 16);
    if (!values) return null;
    return {
      kind: 'measure',
      passed: rec.passed,
      values,
      maxError: rec.maxError,
      outOfRangeCount: rec.outOfRangeCount,
      failureReason: rec.failureReason,
    };
  }
  if (kind === 'verdict') {
    const rec = readExactDataRecord(raw, {
      required: ['kind', 'passed', 'actualPass', 'expectedPass', 'reasonCode', 'failureReason'],
    });
    if (!rec
      || typeof rec.passed !== 'boolean'
      || typeof rec.actualPass !== 'boolean'
      || typeof rec.expectedPass !== 'boolean'
      || !boundedInteger(rec.reasonCode, 0, 15)
      || (rec.failureReason !== null && !safeString(rec.failureReason, 1, 240))) {
      return null;
    }
    return {
      kind: 'verdict',
      passed: rec.passed,
      actualPass: rec.actualPass,
      expectedPass: rec.expectedPass,
      reasonCode: rec.reasonCode,
      failureReason: rec.failureReason,
    };
  }
  return null;
}

function parseAttemptFeedback(raw: unknown, currentAttempt: number): CapabilityAttemptFeedback | null {
  const rec = readExactDataRecord(raw, {
    required: ['attempt', 'outcome'],
    optional: ['compileError', 'runtimeError', 'sampleScores'],
  });
  if (!rec || !boundedInteger(rec.attempt, 1, currentAttempt - 1)) return null;
  if (rec.outcome === 'compile-error') {
    const err = readExactDataRecord(rec.compileError, { required: ['unit', 'line', 'message'] });
    if (!err
      || (err.unit !== 'run' && err.unit !== 'reduceSet')
      || !boundedInteger(err.line, 0, 100_000)
      || !safeString(err.message, 1, 500)
      || Object.hasOwn(rec, 'runtimeError')
      || Object.hasOwn(rec, 'sampleScores')) {
      return null;
    }
    return { attempt: rec.attempt, outcome: 'compile-error', compileError: { unit: err.unit, line: err.line, message: err.message } };
  }
  if (rec.outcome === 'runtime-error') {
    const err = readExactDataRecord(rec.runtimeError, { required: ['code', 'message'], optional: ['photoId'] });
    if (!err
      || !(SANDBOX_ERROR_CODES as readonly unknown[]).includes(err.code)
      || !safeString(err.message, 1, 500)
      || (err.photoId !== undefined && !safeString(err.photoId, 1, 200))
      || Object.hasOwn(rec, 'compileError')
      || Object.hasOwn(rec, 'sampleScores')) {
      return null;
    }
    return {
      attempt: rec.attempt,
      outcome: 'runtime-error',
      runtimeError: {
        ...(err.photoId !== undefined ? { photoId: err.photoId } : {}),
        code: err.code as CapabilitySandboxErrorCode,
        message: err.message,
      },
    };
  }
  if (rec.outcome === 'score-failed') {
    if (Object.hasOwn(rec, 'compileError') || Object.hasOwn(rec, 'runtimeError')) return null;
    let sampleScores: CapabilitySampleFeedbackRow[] | undefined;
    if (rec.sampleScores !== undefined) {
      if (!Array.isArray(rec.sampleScores) || rec.sampleScores.length > PROJECT_CAPABILITY_AUTHORING.maxSamples) return null;
      sampleScores = [];
      for (const item of rec.sampleScores) {
        const row = readExactDataRecord(item, { required: ['photoId', 'passed', 'score', 'fuelUsed', 'usedBytes'] });
        const score = parsePhotoScore(row?.score);
        if (!row
          || !safeString(row.photoId, 1, 200)
          || typeof row.passed !== 'boolean'
          || !score
          || !boundedInteger(row.fuelUsed, 0, Number.MAX_SAFE_INTEGER)
          || !boundedInteger(row.usedBytes, 0, Number.MAX_SAFE_INTEGER)) {
          return null;
        }
        sampleScores.push({
          photoId: row.photoId,
          passed: row.passed,
          score,
          fuelUsed: row.fuelUsed,
          usedBytes: row.usedBytes,
        });
      }
    }
    return {
      attempt: rec.attempt,
      outcome: 'score-failed',
      ...(sampleScores !== undefined ? { sampleScores } : {}),
    };
  }
  return null;
}

function parseTaskWire(raw: unknown): ProjectCapabilityAuthoringTaskWire | null {
  const rec = readExactDataRecord(raw, {
    required: ['kind', 'sentence', 'outputKind', 'useSetSummary'],
    optional: ['regionBound', 'boxTargetMode', 'measurementSpec'],
  });
  if (!rec
    || !(TASK_KINDS as readonly unknown[]).includes(rec.kind)
    || !safeString(rec.sentence, 1, PROJECT_CAPABILITY_AUTHORING.maxSentenceChars)
    || !rec.sentence.trim()
    || !(OUTPUT_KINDS as readonly unknown[]).includes(rec.outputKind)
    || typeof rec.useSetSummary !== 'boolean') {
    return null;
  }
  let regionBound: CapabilityRegionBound | undefined;
  if (rec.regionBound !== undefined) {
    const rb = readExactDataRecord(rec.regionBound, { required: ['scope', 'maxChangedFraction'] });
    if (!rb
      || !(REGION_SCOPES as readonly unknown[]).includes(rb.scope)
      || !finiteNumber(rb.maxChangedFraction)
      || rb.maxChangedFraction <= 0
      || rb.maxChangedFraction > 1) {
      return null;
    }
    regionBound = { scope: rb.scope as CapabilityRegionBound['scope'], maxChangedFraction: rb.maxChangedFraction };
  }
  let boxTargetMode: CapabilityMaskBoxTargetMode | undefined;
  if (rec.boxTargetMode !== undefined) {
    if (!(BOX_TARGET_MODES as readonly unknown[]).includes(rec.boxTargetMode)) return null;
    boxTargetMode = rec.boxTargetMode as CapabilityMaskBoxTargetMode;
  }
  let measurementSpec: CapabilityMeasurementSpec | undefined;
  if (rec.measurementSpec !== undefined) {
    const ms = readExactDataRecord(rec.measurementSpec, { required: ['count', 'min', 'max'] });
    if (!ms
      || !boundedInteger(ms.count, 1, 16)
      || !finiteNumber(ms.min)
      || !finiteNumber(ms.max)
      || ms.min > ms.max) {
      return null;
    }
    measurementSpec = { count: ms.count, min: ms.min, max: ms.max };
  }
  return {
    kind: rec.kind as CapabilityTaskKind,
    sentence: rec.sentence,
    outputKind: rec.outputKind as CapabilityOutputKind,
    useSetSummary: rec.useSetSummary,
    ...(regionBound !== undefined ? { regionBound } : {}),
    ...(boxTargetMode !== undefined ? { boxTargetMode } : {}),
    ...(measurementSpec !== undefined ? { measurementSpec } : {}),
  };
}

export function parseProjectCapabilityAuthoringTurnRequest(raw: unknown): ProjectCapabilityAuthoringTurnRequest | null {
  if (containsForbiddenKeyOrCredential(raw)) return null;
  const record = readExactDataRecord(raw, {
    required: [
      'version',
      'runId',
      'taskDigest',
      'attempt',
      'maxAttempts',
      'recipient',
      'capMicros',
      'confirmed',
      'shareThumbnails',
      'languageVersion',
      'stdRevision',
      'languageReference',
      'task',
      'samples',
      'previousAttempt',
    ],
    optional: ['sampleThumbnails'],
  });
  if (!record
    || record.version !== PROJECT_CAPABILITY_AUTHORING.version
    || record.confirmed !== true
    || !isProjectCapabilityAuthoringRunId(record.runId)
    || !isSha256Hex(record.taskDigest)
    || !boundedInteger(record.maxAttempts, 1, PROJECT_CAPABILITY_AUTHORING.calls)
    || !boundedInteger(record.attempt, 1, record.maxAttempts)
    || !isProjectCapabilityAuthoringRecipient(record.recipient)
    || !boundedInteger(record.capMicros, 1, PROJECT_CAPABILITY_AUTHORING.capMicros)
    || typeof record.shareThumbnails !== 'boolean'
    || record.languageVersion !== RUNTIME_ID
    || record.stdRevision !== STD_REVISION
    || !safeString(record.languageReference, 1, PROJECT_CAPABILITY_AUTHORING.maxLanguageReferenceChars)
    || !Array.isArray(record.samples)
    || record.samples.length < 1
    || record.samples.length > PROJECT_CAPABILITY_AUTHORING.maxSamples) {
    return null;
  }

  const task = parseTaskWire(record.task);
  if (!task) return null;

  const samples: CapabilitySampleSummary[] = [];
  const sampleIds = new Set<string>();
  for (const rawSample of record.samples) {
    const sample = parseSampleSummary(rawSample);
    if (!sample || sampleIds.has(sample.photoId)) return null;
    sampleIds.add(sample.photoId);
    samples.push(sample);
  }

  // Opt-in thumbnails guard: when shareThumbnails is false, sampleThumbnails MUST NOT appear on the wire.
  let sampleThumbnails: ProjectCapabilityAuthoringSamplePreview[] | undefined;
  if (!record.shareThumbnails) {
    if (Object.hasOwn(record, 'sampleThumbnails')) return null;
  } else {
    if (!Array.isArray(record.sampleThumbnails) || record.sampleThumbnails.length !== samples.length) return null;
    sampleThumbnails = [];
    for (let i = 0; i < record.sampleThumbnails.length; i += 1) {
      const thumb = readExactDataRecord(record.sampleThumbnails[i], { required: ['photoId', 'width', 'height', 'dataUrl'] });
      if (!thumb
        || thumb.photoId !== samples[i]!.photoId
        || !boundedInteger(thumb.width, 1, PROJECT_CAPABILITY_AUTHORING.previewEdge)
        || !boundedInteger(thumb.height, 1, PROJECT_CAPABILITY_AUTHORING.previewEdge)
        || typeof thumb.dataUrl !== 'string'
        || thumb.dataUrl.length > PROJECT_CAPABILITY_AUTHORING.previewBytes
        || !/^data:image\/(?:png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/.test(thumb.dataUrl)) {
        return null;
      }
      sampleThumbnails.push({ photoId: thumb.photoId, width: thumb.width, height: thumb.height, dataUrl: thumb.dataUrl });
    }
  }

  let previousAttempt: CapabilityAttemptFeedback | null;
  if (record.attempt === 1) {
    if (record.previousAttempt !== null) return null;
    previousAttempt = null;
  } else if (record.previousAttempt === null) {
    previousAttempt = null;
  } else {
    const parsedFeedback = parseAttemptFeedback(record.previousAttempt, record.attempt);
    if (!parsedFeedback) return null;
    previousAttempt = parsedFeedback;
  }

  return {
    version: record.version,
    runId: record.runId,
    taskDigest: record.taskDigest,
    attempt: record.attempt,
    maxAttempts: record.maxAttempts,
    recipient: record.recipient,
    capMicros: record.capMicros,
    confirmed: true,
    shareThumbnails: record.shareThumbnails,
    languageVersion: record.languageVersion,
    stdRevision: record.stdRevision,
    languageReference: record.languageReference,
    task,
    samples,
    ...(sampleThumbnails !== undefined ? { sampleThumbnails } : {}),
    previousAttempt,
  };
}

export function parseProjectCapabilityAuthoringStatus(raw: unknown): ProjectCapabilityAuthoringStatus | null {
  const record = readExactDataRecord(raw, { required: ['version', 'ready'], optional: ['recipient', 'model'] });
  if (!record || record.version !== PROJECT_CAPABILITY_AUTHORING.version || typeof record.ready !== 'boolean') return null;
  if (!record.ready) {
    const recipient = Object.hasOwn(record, 'recipient')
      ? (isProjectCapabilityAuthoringRecipient(record.recipient) ? record.recipient : null)
      : undefined;
    const model = Object.hasOwn(record, 'model')
      ? (isModelId(record.model) ? record.model : null)
      : undefined;
    if (recipient === null || model === null) return null;
    return {
      version: record.version,
      ready: false,
      ...(recipient !== undefined ? { recipient } : {}),
      ...(model !== undefined ? { model } : {}),
    };
  }
  if (!isProjectCapabilityAuthoringRecipient(record.recipient)) return null;
  if (record.model !== undefined && !isModelId(record.model)) return null;
  return {
    version: record.version,
    ready: true,
    recipient: record.recipient,
    ...(record.model !== undefined ? { model: record.model } : {}),
  };
}

export function parseProjectCapabilityAuthoringSpend(raw: unknown): ProjectCapabilityAuthoringSpend | null {
  const accounting = readExactDataRecord(raw, { required: ['calls', 'actualMicros', 'unsettledMicros'] });
  if (!accounting
    || !boundedInteger(accounting.calls, 0, PROJECT_CAPABILITY_AUTHORING.calls)
    || !boundedInteger(accounting.actualMicros, 0, Number.MAX_SAFE_INTEGER)
    || !boundedInteger(accounting.unsettledMicros, 0, PROJECT_CAPABILITY_AUTHORING.capMicros)) {
    return null;
  }
  return {
    calls: accounting.calls,
    actualMicros: accounting.actualMicros,
    unsettledMicros: accounting.unsettledMicros,
  };
}

export function parseProjectCapabilityAuthoringReceipt(raw: unknown): ProjectCapabilityAuthoringReceipt | null {
  const record = readExactDataRecord(raw, { required: ['active', 'spend'] });
  const spend = parseProjectCapabilityAuthoringSpend(record?.spend);
  return typeof record?.active === 'boolean' && spend ? { active: record.active, spend } : null;
}

export function parseProjectCapabilityAuthoringTurnResult(raw: unknown): ProjectCapabilityAuthoringTurnResult | null {
  const record = readExactDataRecord(raw, {
    required: ['status', 'spend'],
    optional: ['source', 'setReducerSource', 'model'],
  });
  const spend = parseProjectCapabilityAuthoringSpend(record?.spend);
  if (!record || !spend) return null;
  if (record.status === 'proposed') {
    if (!safeString(record.source, 1, PROJECT_CAPABILITY_AUTHORING.maxSourceBytes)
      || !record.source.trim()
      || (record.setReducerSource !== undefined
        && (!safeString(record.setReducerSource, 1, PROJECT_CAPABILITY_AUTHORING.maxSourceBytes) || !record.setReducerSource.trim()))
      || !isModelId(record.model)
      || spend.calls < 1
      || spend.unsettledMicros !== 0) {
      return null;
    }
    return {
      status: 'proposed',
      source: record.source,
      ...(record.setReducerSource !== undefined ? { setReducerSource: record.setReducerSource } : {}),
      model: record.model,
      spend,
    };
  }
  const status = REFUSALS.find(value => value === record.status);
  if (!status || Object.hasOwn(record, 'source') || Object.hasOwn(record, 'setReducerSource') || Object.hasOwn(record, 'model')) {
    return null;
  }
  return { status, spend };
}
