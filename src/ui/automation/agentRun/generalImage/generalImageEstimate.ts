import type { GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY } from './generalImageCanvasResultCopy';

export interface EngineEstimate { readonly minutes: number | null; readonly costMicros: number | null }
export const ENGINE_ESTIMATE_STORAGE_KEY = 'gimpshop.engine.estimates.v1';
const MAX_SAMPLES = 20;
const MAX_EXPECTED_DURATION_WINDOW = 6;
const MIN_EXPECTED_DURATION_MS = 1_000;
const MAX_EXPECTED_DURATION_MS = 1_200_000;
type EstimateWorker = Pick<GeneralImageWorkerStatus, 'provider' | 'model' | 'imageService'>;
type EstimateTask = Pick<GeneralImageTaskView, 'taskId' | 'startedAt' | 'phase' | 'imageCostMicros' | 'modelReceipts'>;
interface Sample { readonly identity: string; readonly elapsed: number; readonly cost: number | null }

function validSample(value: unknown): value is Sample {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.identity === 'string'
    && typeof candidate.elapsed === 'number'
    && Number.isFinite(candidate.elapsed)
    && candidate.elapsed > 0
    && candidate.elapsed <= MAX_EXPECTED_DURATION_MS
    && (candidate.cost === null || (typeof candidate.cost === 'number' && Number.isSafeInteger(candidate.cost) && candidate.cost >= 0));
}

function validExpectedDurationMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_EXPECTED_DURATION_MS && value <= MAX_EXPECTED_DURATION_MS;
}

let samples: Sample[] = [];
if (__AGENTIC_PROVIDERS__) {
  try {
    const stored: unknown = JSON.parse(sessionStorage.getItem(ENGINE_ESTIMATE_STORAGE_KEY) ?? '[]');
    if (Array.isArray(stored)) samples = stored.filter(validSample).slice(-MAX_SAMPLES);
  } catch { /* An unavailable store leaves estimates in memory. */ }
}
const recorded = new Set<string>();
const identity = (worker: EstimateWorker) => `${worker.provider}/${worker.model}/${worker.imageService?.model ?? ''}`;

export function recordEngineEstimate(worker: EstimateWorker | null, view: EstimateTask | null, now = Date.now()): void {
  if (!worker || !view?.taskId || !view.startedAt || !['ready', 'partial', 'published'].includes(view.phase) || recorded.has(view.taskId)) return;
  const elapsed = now - view.startedAt;
  if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed > MAX_EXPECTED_DURATION_MS) return;
  recorded.add(view.taskId);
  const cost = view.modelReceipts.length > 0 && view.imageCostMicros === 0 && view.modelReceipts.every(receipt => receipt.usage !== null)
    ? view.modelReceipts.reduce((total, receipt) => total + receipt.usage!.estimatedCostMicros, 0) : null;
  samples = [...samples, { identity: identity(worker), elapsed, cost }].slice(-MAX_SAMPLES);
  try { sessionStorage.setItem(ENGINE_ESTIMATE_STORAGE_KEY, JSON.stringify(samples)); } catch { /* Estimates remain available in memory. */ }
}

export function engineEstimate(worker: EstimateWorker | null): EngineEstimate {
  const past = worker ? samples.filter(sample => sample.identity === identity(worker)) : [];
  const costs = past.flatMap(sample => sample.cost === null ? [] : [sample.cost]);
  return { minutes: past.length ? Math.max(1, Math.round(past.reduce((sum, sample) => sum + sample.elapsed, 0) / past.length / 60_000)) : null,
    costMicros: costs.length ? Math.round(costs.reduce((sum, cost) => sum + cost, 0) / costs.length) : null };
}

/** Formats prior run durations into honest plain words without percentages. */
export function formatExpectedEngineDuration(durationsMs: readonly number[]): string {
  const valid = durationsMs.filter(validExpectedDurationMs);
  if (valid.length === 0) return COPY.expectedFirstRun;
  const sorted = [...valid].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 1
    ? sorted[middle]!
    : (sorted[middle - 1]! + sorted[middle]!) / 2;
  const seconds = Math.round(medianMs / 1_000);
  if (seconds >= 50 && seconds <= 70) return COPY.expectedFirstRun;
  if (seconds < 50) {
    const rounded = Math.max(5, Math.round(seconds / 5) * 5);
    return COPY.expectedSeconds(rounded);
  }
  const rounded = Math.round(seconds / 10) * 10;
  const wholeMinutes = Math.floor(rounded / 60);
  const remainderSeconds = rounded % 60;
  if (remainderSeconds === 0) return COPY.expectedMinutes(wholeMinutes);
  return COPY.expectedMinutesSeconds(wholeMinutes, remainderSeconds);
}

/** Reads the expected-time phrase for the on-photo progress pill from the shared session estimate record. */
export function expectedEngineDurationLabel(worker: EstimateWorker | null): string {
  const matching = worker ? samples.filter(sample => sample.identity === identity(worker)) : samples;
  return formatExpectedEngineDuration(matching.map(sample => sample.elapsed).filter(validExpectedDurationMs).slice(-MAX_EXPECTED_DURATION_WINDOW));
}
