import {
  parseProjectIntentPlanV1,
  projectIntentToolClassification,
  type ProjectIntentPlanV1,
} from './projectIntentPlan';
import { validateAiTreatmentV3DetachedRecipe } from './aiTreatmentPlan';
import { assertAutomationMetadataSafe } from './jobs/types';
import { inspectPortableStringSafety } from '@/lib/automation/core/planningGoalSafety';

export const PROJECT_INTENT_TREATMENT_HANDOFF_V1_KIND = 'gimpshop-project-intent-treatment-handoff' as const;
export const PROJECT_INTENT_TREATMENT_HANDOFF_V1_VERSION = 1 as const;
export const PROJECT_INTENT_TREATMENT_HANDOFF_V1_POLICY = 'ai-treatment-v3-intersection' as const;
export const PROJECT_INTENT_TREATMENT_HANDOFF_V1_MAX_BYTES = 320 * 1024;

export type ProjectIntentTreatmentHandoffSourceOrigin = 'local-companion-unverified' | 'imported-unverified';

export interface ProjectIntentTreatmentHandoffV1 {
  createdAt: string;
  handoffFingerprint: string;
  kind: typeof PROJECT_INTENT_TREATMENT_HANDOFF_V1_KIND;
  policy: typeof PROJECT_INTENT_TREATMENT_HANDOFF_V1_POLICY;
  sourceOrigin: ProjectIntentTreatmentHandoffSourceOrigin;
  sourcePlan: ProjectIntentPlanV1;
  version: typeof PROJECT_INTENT_TREATMENT_HANDOFF_V1_VERSION;
}

export interface ProjectIntentTreatmentHandoffV1Input {
  createdAt?: string;
  sourceOrigin: ProjectIntentTreatmentHandoffSourceOrigin;
  sourcePlan: unknown;
}

export interface ProjectIntentTreatmentHandoffV1ParseResult {
  errors: string[];
  handoff: ProjectIntentTreatmentHandoffV1 | null;
}

export interface ProjectIntentTreatmentHandoffLaneCounts {
  canaryRequired: boolean;
  capabilityGaps: number;
  /** Non-executing reads/analysis retained in Project Intent review. */
  planningOnlyReads: number;
  /** One-time side-effect proposals retained in Project Intent review. */
  oneOffActions: number;
  replayableBatches: number;
}

const ROOT_KEYS = ['kind', 'version', 'createdAt', 'sourceOrigin', 'policy', 'sourcePlan', 'handoffFingerprint'] as const;
const UNSAFE_BIDI_OR_CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028\u2029\u202a-\u202e\u2066-\u2069]/;
const FORBIDDEN_KEY = /(?:api[-_]?key|authorization|credential|password|secret|token|provider(?:[-_]?(?:output|response))?|raw[-_]?response|pixel|image[-_]?data|data[-_]?(?:url|uri|base64)|base64|blob|bytes|thumbnail)/i;
const MAX_DEPTH = 48;

function canonicalJson(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return '{' + Object.keys(record).sort().map((key) => JSON.stringify(key) + ':' + canonicalJson(record[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

function fnv1a64(value: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= BigInt(value.charCodeAt(index));
    hash = BigInt.asUintN(64, hash * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

function isCanonicalUtcIso(value: unknown): value is string {
  return typeof value === 'string'
    && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && !Number.isNaN(Date.parse(value))
    && new Date(value).toISOString() === value;
}

/** Uses the shared bounded credential/opaque grammar over a graph already detached by the structural gate. */
function assertDetachedStringSafety(value: unknown): void {
  if (typeof value === 'string') {
    if (!inspectPortableStringSafety(value).safe) throw new Error('Unsafe detached metadata string.');
    return;
  }
  if (Array.isArray(value)) { value.forEach(assertDetachedStringSafety); return; }
  if (value !== null && typeof value === 'object') Object.values(value).forEach(assertDetachedStringSafety);
}

/** Rejects exotic objects before any parser can invoke getters, proxies, or toJSON. */
function strictJsonValue(value: unknown, path: string, errors: string[], depth = 0): boolean {
  if (depth > MAX_DEPTH) { errors.push(path + ' exceeds the maximum nesting depth.'); return false; }
  if (value === null || typeof value === 'boolean') return true;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errors.push(path + ' must contain finite JSON numbers.');
    return Number.isFinite(value);
  }
  if (typeof value === 'string') {
    if (UNSAFE_BIDI_OR_CONTROL.test(value)) errors.push(path + ' contains unsafe control or bidi text.');
    return !UNSAFE_BIDI_OR_CONTROL.test(value);
  }
  if (typeof value !== 'object') { errors.push(path + ' must be JSON data.'); return false; }
  try {
    if (Object.getOwnPropertySymbols(value).length > 0) { errors.push(path + ' must not contain symbol properties.'); return false; }
    if (Array.isArray(value)) {
      if (Object.getPrototypeOf(value) !== Array.prototype) { errors.push(path + ' must be a plain array.'); return false; }
      const keys = Object.keys(value);
      if (keys.length !== value.length || !keys.every((key, index) => key === index.toString())) { errors.push(path + ' must be a dense array.'); return false; }
      const descriptors: Record<string, PropertyDescriptor> = Object.getOwnPropertyDescriptors(value);
      const lengthDescriptor = descriptors['length'];
      if (!lengthDescriptor || !('value' in lengthDescriptor) || lengthDescriptor.value !== value.length || lengthDescriptor.enumerable || lengthDescriptor.configurable || !lengthDescriptor.writable
        || !keys.every((key) => {
          const descriptor = descriptors[key];
          return descriptor && 'value' in descriptor && descriptor.enumerable && descriptor.configurable && descriptor.writable;
        })) { errors.push(path + ' must use ordinary array data properties.'); return false; }
      return value.every((entry, index) => strictJsonValue(entry, path + '[' + index.toString() + ']', errors, depth + 1));
    }
    if (Object.getPrototypeOf(value) !== Object.prototype) { errors.push(path + ' must be a plain object.'); return false; }
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (!Object.values(descriptors).every((descriptor) => 'value' in descriptor && descriptor.enumerable && descriptor.configurable && descriptor.writable)) { errors.push(path + ' must use ordinary enumerable data properties.'); return false; }
    let valid = true;
    Object.keys(value).forEach((key) => {
      if (key === 'toJSON' || key === '__proto__' || key === 'prototype' || key === 'constructor' || FORBIDDEN_KEY.test(key)) {
        errors.push(path + '.' + key + ' is not permitted.'); valid = false;
      }
      if (UNSAFE_BIDI_OR_CONTROL.test(key)) { errors.push(path + ' has an unsafe key.'); valid = false; }
      if (!strictJsonValue((value as Record<string, unknown>)[key], path + '.' + key, errors, depth + 1)) valid = false;
    });
    return valid;
  } catch {
    errors.push(path + ' could not be safely inspected.');
    return false;
  }
}

function exactRoute(plan: ProjectIntentPlanV1): string | null {
  const batch = plan.replayableBatch;
  if (!batch) return 'sourcePlan must contain a replayableBatch.';
  const expected = projectIntentToolClassification('gimpshop.run_project_batch');
  const received = batch.classification;
  if (received.toolName !== expected.toolName || received.scope !== expected.scope || received.replay !== 'batch-safe'
    || received.consent !== 'confirm-side-effect' || received.canary !== 'required' || received.retry !== expected.retry) {
    return 'sourcePlan replayableBatch must use the current batch-safe, side-effect, canary-required project route.';
  }
  return null;
}

function detachedSourcePlan(value: unknown, errors: string[]): ProjectIntentPlanV1 | null {
  if (!strictJsonValue(value, 'sourcePlan', errors)) return null;
  let detached: unknown;
  try {
    // The structural gate has already rejected accessors/toJSON/prototypes.
    // Scan the freshly detached graph, never the caller-owned object.
    detached = JSON.parse(canonicalJson(value));
    assertAutomationMetadataSafe(detached, 'Project intent treatment handoff');
    assertDetachedStringSafety(detached);
  } catch {
    errors.push('sourcePlan contains forbidden opaque, image, or credential content.');
    return null;
  }
  const parsed = parseProjectIntentPlanV1(detached);
  if (!parsed.plan) { errors.push(...parsed.errors.map((error) => 'sourcePlan ' + error)); return null; }
  const routeError = exactRoute(parsed.plan);
  if (routeError) { errors.push(routeError); return null; }
  const compatible = validateAiTreatmentV3DetachedRecipe(parsed.plan.replayableBatch!.recipe, parsed.plan.replayableBatch!.lookPresetSnapshots);
  if (!compatible.result) { errors.push(...compatible.errors.map((error) => 'sourcePlan replayableBatch ' + error)); return null; }
  // The compatibility validator is deliberately detached only for validation.
  // Preserve the exact source Plan recipe and snapshots in the handoff.
  return parsed.plan;
}

function unsignedPayload(handoff: Omit<ProjectIntentTreatmentHandoffV1, 'handoffFingerprint'>): Omit<ProjectIntentTreatmentHandoffV1, 'handoffFingerprint'> { return handoff; }

/** Correlation/integrity only; it is never an approval, authorization, or expiry token. */
export function buildProjectIntentTreatmentHandoffV1Fingerprint(handoff: Omit<ProjectIntentTreatmentHandoffV1, 'handoffFingerprint'>): string {
  return 'project-intent-treatment-handoff-v1:' + fnv1a64(canonicalJson(unsignedPayload(handoff)));
}

function parseHandoff(value: unknown, requireFingerprint: boolean): ProjectIntentTreatmentHandoffV1ParseResult {
  const errors: string[] = [];
  if (!strictJsonValue(value, 'handoff', errors)) return { handoff: null, errors };
  const record = value as Record<string, unknown>;
  const required = requireFingerprint ? ROOT_KEYS : ROOT_KEYS.filter((key) => key !== 'kind' && key !== 'version' && key !== 'policy' && key !== 'handoffFingerprint');
  const keys = Object.keys(record);
  const extras = keys.filter((key) => !ROOT_KEYS.includes(key as typeof ROOT_KEYS[number]));
  const missing = required.filter((key) => !Object.prototype.hasOwnProperty.call(record, key));
  if (extras.length > 0) errors.push('Handoff contains unsupported fields: ' + extras.join(', ') + '.');
  if (missing.length > 0) errors.push('Handoff is missing fields: ' + missing.join(', ') + '.');
  if (errors.length > 0) return { handoff: null, errors };
  if (requireFingerprint && (record.kind !== PROJECT_INTENT_TREATMENT_HANDOFF_V1_KIND || record.version !== PROJECT_INTENT_TREATMENT_HANDOFF_V1_VERSION || record.policy !== PROJECT_INTENT_TREATMENT_HANDOFF_V1_POLICY)) errors.push('Handoff kind, version, or policy is unsupported.');
  if (!isCanonicalUtcIso(record.createdAt)) errors.push('createdAt must be a canonical UTC ISO timestamp.');
  if (record.sourceOrigin !== 'local-companion-unverified' && record.sourceOrigin !== 'imported-unverified') errors.push('sourceOrigin is unsupported.');
  const sourcePlan = detachedSourcePlan(record.sourcePlan, errors);
  if (errors.length > 0 || !sourcePlan) return { handoff: null, errors };
  const base = {
    kind: PROJECT_INTENT_TREATMENT_HANDOFF_V1_KIND,
    version: PROJECT_INTENT_TREATMENT_HANDOFF_V1_VERSION,
    createdAt: record.createdAt as string,
    sourceOrigin: record.sourceOrigin as ProjectIntentTreatmentHandoffSourceOrigin,
    policy: PROJECT_INTENT_TREATMENT_HANDOFF_V1_POLICY,
    sourcePlan,
  };
  const handoffFingerprint = buildProjectIntentTreatmentHandoffV1Fingerprint(base);
  if (requireFingerprint && record.handoffFingerprint !== handoffFingerprint) return { handoff: null, errors: ['handoffFingerprint does not match the handoff contents.'] };
  const handoff = { ...base, handoffFingerprint };
  if (new TextEncoder().encode(canonicalJson(handoff)).byteLength > PROJECT_INTENT_TREATMENT_HANDOFF_V1_MAX_BYTES) return { handoff: null, errors: ['Project intent treatment handoff exceeds the encoded byte limit.'] };
  return { handoff, errors: [] };
}

export function createProjectIntentTreatmentHandoffV1(input: ProjectIntentTreatmentHandoffV1Input): ProjectIntentTreatmentHandoffV1 {
  const allowedInput = new Set(['createdAt', 'sourceOrigin', 'sourcePlan']);
  let fields: Record<string, unknown>;
  try {
    if (input === null || typeof input !== 'object' || Array.isArray(input)) throw new Error('Creation input must be a plain object.');
    const prototype = Object.getPrototypeOf(input);
    if (prototype !== Object.prototype && prototype !== null) throw new Error('Creation input must not inherit fields.');
    if (Object.getOwnPropertySymbols(input).length > 0) throw new Error('Creation input must not contain symbols.');
    const descriptors = Object.getOwnPropertyDescriptors(input) as Record<string, PropertyDescriptor>;
    const ownNames = Object.getOwnPropertyNames(input);
    const outputFields = ownNames.filter((key) => !allowedInput.has(key));
    if (outputFields.length > 0) throw new Error('Creation input must not include output-only fields: ' + outputFields.join(', ') + '.');
    if (!Object.prototype.hasOwnProperty.call(descriptors, 'sourceOrigin') || !Object.prototype.hasOwnProperty.call(descriptors, 'sourcePlan')) throw new Error('Creation input must include sourceOrigin and sourcePlan.');
    if (!ownNames.every((key) => {
      const descriptor = descriptors[key];
      return descriptor && 'value' in descriptor && descriptor.enumerable && descriptor.configurable && descriptor.writable;
    })) throw new Error('Creation input must use ordinary enumerable data properties.');
    fields = Object.fromEntries(ownNames.map((key) => [key, descriptors[key]!.value]));
  } catch (error) {
    if (error instanceof Error) throw error;
    throw new Error('Creation input could not be safely inspected.');
  }
  const parsed = parseHandoff({ createdAt: fields.createdAt ?? new Date().toISOString(), sourceOrigin: fields.sourceOrigin, sourcePlan: fields.sourcePlan }, false);
  if (!parsed.handoff) throw new Error(parsed.errors.join(' '));
  return parsed.handoff;
}

export function parseProjectIntentTreatmentHandoffV1(value: unknown): ProjectIntentTreatmentHandoffV1ParseResult {
  try { return parseHandoff(value, true); } catch { return { handoff: null, errors: ['Project intent treatment handoff could not be safely parsed.'] }; }
}

export function serializeProjectIntentTreatmentHandoffV1(handoff: ProjectIntentTreatmentHandoffV1): string {
  const parsed = parseProjectIntentTreatmentHandoffV1(handoff);
  if (!parsed.handoff) throw new Error(parsed.errors.join(' '));
  return canonicalJson(parsed.handoff);
}

/** JSON import is canonical-byte-only, which also rejects duplicate-key ambiguity. */
export function parseProjectIntentTreatmentHandoffV1Json(text: string): ProjectIntentTreatmentHandoffV1ParseResult {
  if (typeof text !== 'string' || new TextEncoder().encode(text).byteLength > PROJECT_INTENT_TREATMENT_HANDOFF_V1_MAX_BYTES) return { handoff: null, errors: ['Project intent treatment handoff exceeds the encoded byte limit.'] };
  try {
    const parsed = parseProjectIntentTreatmentHandoffV1(JSON.parse(text));
    if (!parsed.handoff) return parsed;
    return serializeProjectIntentTreatmentHandoffV1(parsed.handoff) === text
      ? parsed
      : { handoff: null, errors: ['Project intent treatment handoff JSON must use canonical bytes.'] };
  } catch { return { handoff: null, errors: ['Project intent treatment handoff JSON could not be parsed.'] }; }
}

export function projectIntentTreatmentHandoffLaneCounts(plan: ProjectIntentPlanV1): ProjectIntentTreatmentHandoffLaneCounts {
  return {
    replayableBatches: plan.replayableBatch ? 1 : 0,
    oneOffActions: plan.oneOffActions.filter((action) => action.classification.replay !== 'never').length,
    planningOnlyReads: plan.oneOffActions.filter((action) => action.classification.replay === 'never').length,
    capabilityGaps: plan.capabilityGaps.length,
    canaryRequired: plan.replayableBatch?.classification.canary === 'required',
  };
}
