import { isRecord } from '@/lib/guards';

export const AI_TREATMENT_PROGRESS_EVENT = 'gimpshop:ai-treatment-progress';

export const AI_TREATMENT_STAGES = [
  'preparing',
  'planning',
  'applying',
  'canary-ready',
  'rolling-out',
  'completed',
  'failed',
] as const;

export type AiTreatmentStage = typeof AI_TREATMENT_STAGES[number];

/** A transient, browser-only status update for an AI treatment run. */
export interface AiTreatmentProgressEventDetail {
  version: 1;
  runId: string;
  stage: AiTreatmentStage;
  goal: string;
  targetIndex: number;
  targetCount: number;
  targetName: string;
  message: string;
  beforeDataUrl?: string;
  afterDataUrl?: string;
}

function isSafeImageDataUrl(value: unknown): value is string {
  return typeof value === 'string' && /^data:image\/(?:png|jpe?g|webp);base64,[a-z0-9+/=\s]+$/i.test(value);
}

function isNonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/**
 * Validates an event boundary without retaining its image values.  The exact
 * field whitelist also prevents accidental transport of non-JSON browser data.
 */
export function isAiTreatmentProgressEventDetail(value: unknown): value is AiTreatmentProgressEventDetail {
  if (!isRecord(value)) return false;

  const allowedKeys = new Set([
    'version', 'runId', 'stage', 'goal', 'targetIndex', 'targetCount', 'targetName', 'message', 'beforeDataUrl', 'afterDataUrl',
  ]);
  if (Object.keys(value).some((key) => !allowedKeys.has(key))) return false;

  return value.version === 1
    && typeof value.runId === 'string' && value.runId.length > 0
    && AI_TREATMENT_STAGES.includes(value.stage as AiTreatmentStage)
    && typeof value.goal === 'string'
    && isNonNegativeInteger(value.targetIndex)
    && isNonNegativeInteger(value.targetCount) && value.targetCount > 0
    && value.targetIndex <= value.targetCount
    && typeof value.targetName === 'string'
    && typeof value.message === 'string'
    && (value.beforeDataUrl === undefined || isSafeImageDataUrl(value.beforeDataUrl))
    && (value.afterDataUrl === undefined || isSafeImageDataUrl(value.afterDataUrl));
}

export function dispatchAiTreatmentProgress(
  detail: AiTreatmentProgressEventDetail,
  windowRef: Pick<Window, 'dispatchEvent'> = window,
): void {
  if (!isAiTreatmentProgressEventDetail(detail)) {
    throw new Error('AI treatment progress must use the version 1 JSON-safe event shape.');
  }
  windowRef.dispatchEvent(new CustomEvent(AI_TREATMENT_PROGRESS_EVENT, { detail }));
}
