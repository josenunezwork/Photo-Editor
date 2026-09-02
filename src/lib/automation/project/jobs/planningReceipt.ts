import { GEMINI_PLANNING_PROFILE_ROUTES } from '@/lib/automation/provider/providerDefaults';

/** The intentionally generic name keeps exported receipts free of job identities. */
export const AUTOMATION_PLANNING_RECEIPT_FILENAME = 'gimpshop-planning-receipt.json';
export const AUTOMATION_PLANNING_RECEIPT_MAX_BYTES = 8 * 1024;

type PlannerRole = 'fast' | 'reasoning';
type IntentMode = 'teach-by-example' | 'describe-goal' | 'unknown';
type ThinkingLevel = 'minimal' | 'medium';
type DataRecord = Record<string, unknown>;

export interface AutomationPlanningReceiptV1 {
  schemaVersion: 1;
  kind: 'gimpshop-planning-receipt';
  verification: 'unverified-reported-planner';
  source: 'local-companion';
  planner: { providerLabel: string; modelLabel: string; plannerRole: PlannerRole; intentMode: IntentMode };
  activity: { thinkingLevel: ThinkingLevel; maxRounds: number; observedRound: number; maxOutputTokens: number; finalStage: 'plan-validated' };
  semantics: {
    actualUsage: 'unavailable';
    notRecordedOrRetained: readonly ['raw-provider-output', 'hidden-reasoning', 'provider-response-ids', 'image-data', 'goal', 'tool-arguments', 'credentials'];
  };
}

interface ValidatedPlanningMetadata {
  receipt: AutomationPlanningReceiptV1;
  fingerprint: string;
  plannedAt: string;
}

/** Never invoke getters, inherited properties, or custom JSON serialization on durable data. */
function dataRecord(value: unknown, requireOrdinaryProperties = false): DataRecord | null {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return null;
    const prototype = Object.getPrototypeOf(value);
    if (prototype !== Object.prototype && prototype !== null) return null;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const ownKeys = Reflect.ownKeys(value);
    if (Object.prototype.hasOwnProperty.call(descriptors, 'toJSON') || Object.getOwnPropertySymbols(value).length !== 0 || ownKeys.length !== Object.keys(descriptors).length) return null;
    const values = Object.entries(descriptors);
    if (!values.every(([, descriptor]) => Object.prototype.hasOwnProperty.call(descriptor, 'value')
      && (!requireOrdinaryProperties || (descriptor.enumerable && descriptor.configurable && descriptor.writable)))) return null;
    const snapshot = Object.create(null) as DataRecord;
    for (const [key, descriptor] of values) Object.defineProperty(snapshot, key, { configurable: true, enumerable: true, value: descriptor.value, writable: true });
    return snapshot;
  } catch {
    return null;
  }
}

function exactDataRecord(value: unknown, keys: readonly string[], requireOrdinaryProperties = false): DataRecord | null {
  const record = dataRecord(value, requireOrdinaryProperties);
  if (!record) return null;
  try {
    const ownKeys = Reflect.ownKeys(record);
    return ownKeys.length === keys.length && keys.every((key) => ownKeys.includes(key)) ? record : null;
  } catch {
    return null;
  }
}

function ownValue(record: DataRecord, key: string): unknown {
  try { return Object.getOwnPropertyDescriptor(record, key)?.value; } catch { return undefined; }
}

function safeText(value: unknown, maxLength: number): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= maxLength && value.trim() === value
    && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
}

function nullRecord<T extends object>(entries: readonly (readonly [string, unknown])[]): T {
  const record = Object.create(null) as Record<string, unknown>;
  for (const [key, value] of entries) Object.defineProperty(record, key, { configurable: false, enumerable: true, value, writable: false });
  return record as T;
}

/** Encode primitives and null-prototype projections without consulting inherited toJSON. */
function encodeJsonString(value: string): string { return JSON.stringify(value); }

function encodeReceipt(receipt: AutomationPlanningReceiptV1): string {
  const planner = `{"providerLabel":${encodeJsonString(receipt.planner.providerLabel)},"modelLabel":${encodeJsonString(receipt.planner.modelLabel)},"plannerRole":${encodeJsonString(receipt.planner.plannerRole)},"intentMode":${encodeJsonString(receipt.planner.intentMode)}}`;
  const activity = `{"thinkingLevel":${encodeJsonString(receipt.activity.thinkingLevel)},"maxRounds":${receipt.activity.maxRounds},"observedRound":${receipt.activity.observedRound},"maxOutputTokens":${receipt.activity.maxOutputTokens},"finalStage":"plan-validated"}`;
  const omissions = '["raw-provider-output","hidden-reasoning","provider-response-ids","image-data","goal","tool-arguments","credentials"]';
  return `{"schemaVersion":1,"kind":"gimpshop-planning-receipt","verification":"unverified-reported-planner","source":"local-companion","planner":${planner},"activity":${activity},"semantics":{"actualUsage":"unavailable","notRecordedOrRetained":${omissions}}}`;
}

function canonicalTimestamp(value: unknown): value is string {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)
    && !Number.isNaN(Date.parse(value)) && new Date(value).toISOString() === value;
}

function exactStringArray(value: unknown, expected: readonly string[]): boolean {
  try {
    if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length !== expected.length) return false;
    const descriptors = Object.getOwnPropertyDescriptors(value);
    if (Object.getOwnPropertySymbols(value).length > 0 || !Object.entries(descriptors).every(([key, descriptor]) => Object.prototype.hasOwnProperty.call(descriptor, 'value')
      && (key === 'length'
        ? !descriptor.enumerable && !descriptor.configurable && descriptor.writable
        : descriptor.enumerable && descriptor.configurable && descriptor.writable))) return false;
    const ownKeys = Reflect.ownKeys(value);
    if (ownKeys.length !== expected.length + 1 || !ownKeys.includes('length')) return false;
    return expected.every((entry, index) => Object.getOwnPropertyDescriptor(value, String(index))?.value === entry);
  } catch {
    return false;
  }
}

function validatedMetadataFromProvenance(value: unknown): ValidatedPlanningMetadata | null {
  const provenance = exactDataRecord(value, ['kind', 'providerLabel', 'modelLabel', 'planFingerprint', 'plannedAt', 'planSource', 'intentMode', 'plannerRole', 'planningActivity'], true);
  const activity = provenance ? exactDataRecord(ownValue(provenance, 'planningActivity'), ['kind', 'maxRounds', 'maxOutputTokens', 'observedRound', 'finalStage', 'thinkingLevel'], true) : null;
  if (!provenance || !activity || ownValue(provenance, 'kind') !== 'ai-treatment-plan-v1' || ownValue(provenance, 'planSource') !== 'local-companion' || ownValue(activity, 'kind') !== 'planning-activity-v1') return null;

  const providerLabel = ownValue(provenance, 'providerLabel');
  const modelLabel = ownValue(provenance, 'modelLabel');
  const fingerprint = ownValue(provenance, 'planFingerprint');
  const plannedAt = ownValue(provenance, 'plannedAt');
  const plannerRole = ownValue(provenance, 'plannerRole');
  const intentMode = ownValue(provenance, 'intentMode');
  const thinkingLevel = ownValue(activity, 'thinkingLevel');
  const maxRounds = ownValue(activity, 'maxRounds');
  const observedRound = ownValue(activity, 'observedRound');
  const maxOutputTokens = ownValue(activity, 'maxOutputTokens');
  if (providerLabel !== 'Gemini' || !safeText(providerLabel, 256) || !safeText(modelLabel, 256) || typeof fingerprint !== 'string' || !/^fnv1a64:[0-9a-f]{16}$/.test(fingerprint)
    || !canonicalTimestamp(plannedAt) || (plannerRole !== 'fast' && plannerRole !== 'reasoning')
    || (intentMode !== 'teach-by-example' && intentMode !== 'describe-goal')
    || (thinkingLevel !== 'minimal' && thinkingLevel !== 'medium') || typeof maxRounds !== 'number' || !Number.isSafeInteger(maxRounds)
    || typeof observedRound !== 'number' || !Number.isSafeInteger(observedRound) || typeof maxOutputTokens !== 'number' || !Number.isSafeInteger(maxOutputTokens) || ownValue(activity, 'finalStage') !== 'plan-validated') return null;
  const route = GEMINI_PLANNING_PROFILE_ROUTES[plannerRole];
  if (modelLabel !== route.model || thinkingLevel !== route.thinkingLevel || maxRounds !== route.maxRounds
    || maxOutputTokens !== route.maxOutputTokens || observedRound < 1 || observedRound > route.maxRounds) return null;
  return {
    fingerprint, plannedAt,
    receipt: nullRecord<AutomationPlanningReceiptV1>([
      ['schemaVersion', 1], ['kind', 'gimpshop-planning-receipt'], ['verification', 'unverified-reported-planner'], ['source', 'local-companion'],
      ['planner', nullRecord<AutomationPlanningReceiptV1['planner']>([['providerLabel', 'Gemini'], ['modelLabel', modelLabel], ['plannerRole', plannerRole], ['intentMode', intentMode]])],
      ['activity', nullRecord<AutomationPlanningReceiptV1['activity']>([['thinkingLevel', thinkingLevel], ['maxRounds', maxRounds], ['observedRound', observedRound], ['maxOutputTokens', maxOutputTokens], ['finalStage', 'plan-validated']])],
      ['semantics', nullRecord<AutomationPlanningReceiptV1['semantics']>([['actualUsage', 'unavailable'], ['notRecordedOrRetained', ['raw-provider-output', 'hidden-reasoning', 'provider-response-ids', 'image-data', 'goal', 'tool-arguments', 'credentials']]])],
    ]),
  };
}

function validatedMetadata(job: unknown): ValidatedPlanningMetadata | null {
  const root = dataRecord(job);
  const plan = root ? dataRecord(ownValue(root, 'plan')) : null;
  return plan ? validatedMetadataFromProvenance(ownValue(plan, 'plannerProvenance')) : null;
}

/**
 * Builds the same receipt for a local, validated plan before it is wrapped in a Job.
 * The input may be the exact planner provenance or the exact `{ plannerProvenance }` projection.
 */
export function buildAutomationPlanningReceiptFromLocalPlan(input: unknown): AutomationPlanningReceiptV1 | null {
  const directProvenance = exactDataRecord(input, ['kind', 'providerLabel', 'modelLabel', 'planFingerprint', 'plannedAt', 'planSource', 'intentMode', 'plannerRole', 'planningActivity'], true);
  const directWrapper = directProvenance ? null : exactDataRecord(input, ['plannerProvenance'], true);
  const provenance = directProvenance ?? (directWrapper ? ownValue(directWrapper, 'plannerProvenance') : undefined);
  return validatedMetadataFromProvenance(provenance)?.receipt ?? null;
}

function canonicalReceipt(value: unknown): AutomationPlanningReceiptV1 | null {
  const receipt = exactDataRecord(value, ['schemaVersion', 'kind', 'verification', 'source', 'planner', 'activity', 'semantics']);
  if (!receipt || ownValue(receipt, 'schemaVersion') !== 1 || ownValue(receipt, 'kind') !== 'gimpshop-planning-receipt' || ownValue(receipt, 'verification') !== 'unverified-reported-planner' || ownValue(receipt, 'source') !== 'local-companion') return null;
  const planner = exactDataRecord(ownValue(receipt, 'planner'), ['providerLabel', 'modelLabel', 'plannerRole', 'intentMode']);
  const activity = exactDataRecord(ownValue(receipt, 'activity'), ['thinkingLevel', 'maxRounds', 'observedRound', 'maxOutputTokens', 'finalStage']);
  const semantics = exactDataRecord(ownValue(receipt, 'semantics'), ['actualUsage', 'notRecordedOrRetained']);
  if (!planner || !activity || !semantics) return null;
  const providerLabel = ownValue(planner, 'providerLabel'); const modelLabel = ownValue(planner, 'modelLabel'); const plannerRole = ownValue(planner, 'plannerRole'); const intentMode = ownValue(planner, 'intentMode');
  const thinkingLevel = ownValue(activity, 'thinkingLevel'); const maxRounds = ownValue(activity, 'maxRounds'); const observedRound = ownValue(activity, 'observedRound'); const maxOutputTokens = ownValue(activity, 'maxOutputTokens');
  if (providerLabel !== 'Gemini' || !safeText(providerLabel, 256) || !safeText(modelLabel, 256) || (plannerRole !== 'fast' && plannerRole !== 'reasoning') || (intentMode !== 'teach-by-example' && intentMode !== 'describe-goal')
    || (thinkingLevel !== 'minimal' && thinkingLevel !== 'medium') || typeof maxRounds !== 'number' || !Number.isSafeInteger(maxRounds) || typeof observedRound !== 'number' || !Number.isSafeInteger(observedRound) || typeof maxOutputTokens !== 'number' || !Number.isSafeInteger(maxOutputTokens)
    || ownValue(activity, 'finalStage') !== 'plan-validated' || ownValue(semantics, 'actualUsage') !== 'unavailable'
    || !exactStringArray(ownValue(semantics, 'notRecordedOrRetained'), ['raw-provider-output', 'hidden-reasoning', 'provider-response-ids', 'image-data', 'goal', 'tool-arguments', 'credentials'])) return null;
  const route = GEMINI_PLANNING_PROFILE_ROUTES[plannerRole];
  if (modelLabel !== route.model || thinkingLevel !== route.thinkingLevel || maxRounds !== route.maxRounds || maxOutputTokens !== route.maxOutputTokens || observedRound < 1 || observedRound > route.maxRounds) return null;
  return nullRecord<AutomationPlanningReceiptV1>([
    ['schemaVersion', 1], ['kind', 'gimpshop-planning-receipt'], ['verification', 'unverified-reported-planner'], ['source', 'local-companion'],
    ['planner', nullRecord<AutomationPlanningReceiptV1['planner']>([['providerLabel', 'Gemini'], ['modelLabel', modelLabel], ['plannerRole', plannerRole], ['intentMode', intentMode]])],
    ['activity', nullRecord<AutomationPlanningReceiptV1['activity']>([['thinkingLevel', thinkingLevel], ['maxRounds', maxRounds], ['observedRound', observedRound], ['maxOutputTokens', maxOutputTokens], ['finalStage', 'plan-validated']])],
    ['semantics', nullRecord<AutomationPlanningReceiptV1['semantics']>([['actualUsage', 'unavailable'], ['notRecordedOrRetained', ['raw-provider-output', 'hidden-reasoning', 'provider-response-ids', 'image-data', 'goal', 'tool-arguments', 'credentials']]])],
  ]);
}

/** Builds a source-route-verified, allowlisted receipt without local correlators. */
export function buildAutomationPlanningReceipt(job: unknown): AutomationPlanningReceiptV1 | null { return validatedMetadata(job)?.receipt ?? null; }

/** Exact internal aggregate tuple; never serialize or render this correlation key. */
export function automationPlanningReceiptIdentity(job: unknown): string | null {
  const metadata = validatedMetadata(job);
  return metadata ? `[${encodeJsonString(metadata.fingerprint)},${encodeJsonString(metadata.plannedAt)},"Gemini",${encodeJsonString(metadata.receipt.planner.modelLabel)},${encodeJsonString(metadata.receipt.planner.plannerRole)},${encodeJsonString(metadata.receipt.planner.intentMode)},${metadata.receipt.activity.maxRounds},${metadata.receipt.activity.maxOutputTokens},${metadata.receipt.activity.observedRound},"plan-validated",${encodeJsonString(metadata.receipt.activity.thinkingLevel)}]` : null;
}

/** Canonical insertion order plus a strict UTF-8 ceiling make exports stable and bounded. */
export function serializeAutomationPlanningReceipt(receipt: AutomationPlanningReceiptV1): string | null {
  const canonical = canonicalReceipt(receipt);
  if (!canonical) return null;
  const serialized = encodeReceipt(canonical);
  return new TextEncoder().encode(serialized).byteLength <= AUTOMATION_PLANNING_RECEIPT_MAX_BYTES ? serialized : null;
}

export function automationPlanningReceiptFilename(): string { return AUTOMATION_PLANNING_RECEIPT_FILENAME; }
