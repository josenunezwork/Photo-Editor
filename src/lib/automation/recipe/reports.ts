import { errorMessage } from '@/lib/platform/errors';
import { isRecord } from '@/lib/guards';
import { type AutomationBatchRunResult, type AutomationRunResult, type AutomationVariantRunResult } from './runtime';
import { automationReportEventDetailFromUnknown } from '@/lib/automation/recipe/automationPanelReports';

export type AutomationReportKind = 'batch' | 'run' | 'variants';
export type AutomationReportSource = 'browser-api' | 'dom-event' | 'panel';
export type OpenAiAutomationReportSource = '' | 'live' | 'live-smoke' | 'mock';
export type OpenAiAutomationVerificationState = 'failed' | 'key-needed' | 'ready' | 'running' | 'unverified' | 'verified';

export type AutomationReportResult = AutomationBatchRunResult | AutomationRunResult | AutomationVariantRunResult;

export interface OpenAiAutomationPanelReportMetadata {
  commandCount: number;
  imageContextSource: string;
  responseIds: readonly string[];
  rounds: number;
  toolCallCount: number;
  toolNames: readonly string[];
}

export interface AiTreatmentPlanReplayProvenance {
  kind: 'ai-treatment-plan-replay';
  planFingerprint: string;
}

export type AutomationReportEventDetail =
  | { kind: 'batch'; result: AutomationBatchRunResult; source: AutomationReportSource }
  | { kind: 'run'; provenance?: AiTreatmentPlanReplayProvenance; result: AutomationRunResult; source: AutomationReportSource }
  | { kind: 'variants'; result: AutomationVariantRunResult; source: AutomationReportSource };

const AI_TREATMENT_PLAN_FINGERPRINT_PATTERN = /^fnv1a64:[0-9a-f]{16}$/;
const INVALID_DATA_PROPERTY = Symbol('invalid-data-property');

export function strictOwnDataRecord(
  value: unknown,
  expectedKeys: readonly string[],
): Record<string, PropertyDescriptor> | null {
  if (!isRecord(value)) {
    return null;
  }

  try {
    const prototype = Object.getPrototypeOf(value);

    if ((prototype !== Object.prototype && prototype !== null) || Object.getOwnPropertySymbols(value).length !== 0) {
      return null;
    }

    const descriptors = Object.getOwnPropertyDescriptors(value);
    const keys = Object.keys(descriptors);

    if (keys.length !== expectedKeys.length || !expectedKeys.every((key) => Object.prototype.hasOwnProperty.call(descriptors, key))) {
      return null;
    }

    for (const key of expectedKeys) {
      const descriptor = descriptors[key];

      if (!descriptor?.enumerable || !Object.prototype.hasOwnProperty.call(descriptor, 'value')) {
        return null;
      }
    }

    return descriptors;
  } catch {
    return null;
  }
}

export function ownDataValue(
  descriptors: Record<string, PropertyDescriptor>,
  key: string,
): unknown | typeof INVALID_DATA_PROPERTY {
  const descriptor = descriptors[key];

  return descriptor?.enumerable && Object.prototype.hasOwnProperty.call(descriptor, 'value')
    ? descriptor.value
    : INVALID_DATA_PROPERTY;
}

function hasStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

export function isAutomationRunResult(value: unknown): value is AutomationRunResult {
  return isRecord(value)
    && typeof value.recipeId === 'string'
    && typeof value.recipeName === 'string'
    && Array.isArray(value.steps)
    && hasStringArray(value.exportFiles)
    && hasStringArray(value.notes)
    && isRecord(value.parameters);
}

export function isAutomationBatchRunResult(value: unknown): value is AutomationBatchRunResult {
  return isRecord(value)
    && typeof value.recipeId === 'string'
    && typeof value.recipeName === 'string'
    && typeof value.processedFileCount === 'number'
    && Array.isArray(value.files)
    && hasStringArray(value.exportFiles)
    && hasStringArray(value.notes);
}

export function isAutomationVariantRunResult(value: unknown): value is AutomationVariantRunResult {
  return isRecord(value)
    && typeof value.recipeId === 'string'
    && typeof value.recipeName === 'string'
    && typeof value.processedVariantCount === 'number'
    && Array.isArray(value.variants)
    && hasStringArray(value.exportFiles)
    && hasStringArray(value.notes);
}

export function aiTreatmentPlanReplayProvenanceFromUnknown(value: unknown): AiTreatmentPlanReplayProvenance | null {
  const descriptors = strictOwnDataRecord(value, ['kind', 'planFingerprint']);

  if (!descriptors) {
    return null;
  }

  const kind = ownDataValue(descriptors, 'kind');
  const planFingerprint = ownDataValue(descriptors, 'planFingerprint');

  if (
    kind !== 'ai-treatment-plan-replay'
    || typeof planFingerprint !== 'string'
    || !AI_TREATMENT_PLAN_FINGERPRINT_PATTERN.test(planFingerprint)
  ) {
    return null;
  }

  return Object.freeze({ kind, planFingerprint });
}

export function isAiTreatmentPlanReplayProvenance(value: unknown): value is AiTreatmentPlanReplayProvenance {
  return aiTreatmentPlanReplayProvenanceFromUnknown(value) !== null;
}

export function automationReportDetail(kind: 'run', result: AutomationRunResult, source: AutomationReportSource, provenance?: AiTreatmentPlanReplayProvenance): AutomationReportEventDetail;
export function automationReportDetail(kind: 'batch', result: AutomationBatchRunResult, source: AutomationReportSource): AutomationReportEventDetail;
export function automationReportDetail(kind: 'variants', result: AutomationVariantRunResult, source: AutomationReportSource): AutomationReportEventDetail;
export function automationReportDetail(
  kind: AutomationReportKind,
  result: AutomationReportResult,
  source: AutomationReportSource,
  provenance?: AiTreatmentPlanReplayProvenance,
): AutomationReportEventDetail {
  if (provenance !== undefined && kind !== 'run') {
    throw new Error('AI Treatment plan replay provenance is only valid for run reports.');
  }

  if (kind === 'run' && isAutomationRunResult(result)) {
    if (provenance !== undefined && !isAiTreatmentPlanReplayProvenance(provenance)) {
      throw new Error('AI Treatment plan replay provenance is invalid.');
    }

    return provenance !== undefined ? { kind, provenance, result, source } : { kind, result, source };
  }

  if (kind === 'batch' && isAutomationBatchRunResult(result)) {
    return { kind, result, source };
  }

  if (kind === 'variants' && isAutomationVariantRunResult(result)) {
    return { kind, result, source };
  }

  throw new Error('Automation report kind does not match the result payload.');
}

export function isAutomationReportEventDetail(value: unknown): value is AutomationReportEventDetail {
  return automationReportEventDetailFromUnknown(value) !== null;
}

export function redactOpenAiAutomationSecrets(value: string): string {
  return value
    .replace(/sk-[A-Za-z0-9_-]{8,}/g, 'sk-...redacted')
    .replace(/AIza[A-Za-z0-9_-]{8,}/g, 'AIza...redacted')
    .replace(/AQ\.[A-Za-z0-9_-]{8,}/g, 'AQ....redacted')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, 'Bearer ...redacted')
    // The two header forms the live transports send: Anthropic's `x-api-key`
    // and Gemini's `x-goog-api-key`; neither carries a Bearer prefix.
    .replace(/(x-api-key\s*[:=]\s*)[^\s,;"']+/gi, '$1...redacted')
    .replace(/(x-goog-api-key\s*[:=]\s*)[^\s,;"']+/gi, '$1...redacted');
}

export function openAiAutomationErrorLines(error: unknown, fallback: string): string[] {
  const message = redactOpenAiAutomationSecrets(errorMessage(error, fallback));
  const lines = message.split('\n').map((line) => line.trim()).filter((line) => line.length > 0);

  return lines.length > 0 ? lines : [fallback];
}

