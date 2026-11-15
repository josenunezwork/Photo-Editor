import type { GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';

export interface EngineEstimate { readonly minutes: number | null; readonly costMicros: number | null }
const KEY = 'gimpshop.engine.estimates.v1';
type EstimateWorker = Pick<GeneralImageWorkerStatus, 'provider' | 'model' | 'imageService'>;
type EstimateTask = Pick<GeneralImageTaskView, 'taskId' | 'startedAt' | 'phase' | 'imageCostMicros' | 'modelReceipts'>;
interface Sample { readonly identity: string; readonly elapsed: number; readonly cost: number | null }
let samples: Sample[] = [];
try { const stored: unknown = JSON.parse(sessionStorage.getItem(KEY) ?? '[]'); if (Array.isArray(stored)) samples = stored.filter((s): s is Sample => typeof s?.identity === 'string' && Number.isFinite(s.elapsed) && s.elapsed > 0 && (s.cost === null || Number.isSafeInteger(s.cost) && s.cost >= 0)).slice(-20); } catch { /* An unavailable store leaves estimates in memory. */ }
const recorded = new Set<string>();
const identity = (worker: EstimateWorker) => `${worker.provider}/${worker.model}/${worker.imageService?.model ?? ''}`;
export function recordEngineEstimate(worker: EstimateWorker | null, view: EstimateTask | null, now = Date.now()): void {
  if (!worker || !view?.taskId || !view.startedAt || !['ready', 'partial', 'published'].includes(view.phase) || recorded.has(view.taskId)) return;
  recorded.add(view.taskId);
  const cost = view.modelReceipts.length > 0 && view.imageCostMicros === 0 && view.modelReceipts.every(receipt => receipt.usage !== null)
    ? view.modelReceipts.reduce((total, receipt) => total + receipt.usage!.estimatedCostMicros, 0) : null;
  samples = [...samples, { identity: identity(worker), elapsed: now - view.startedAt, cost }].slice(-20);
  try { sessionStorage.setItem(KEY, JSON.stringify(samples)); } catch { /* Estimates remain available in memory. */ }
}
export function engineEstimate(worker: EstimateWorker | null): EngineEstimate {
  const past = worker ? samples.filter(sample => sample.identity === identity(worker)) : [];
  const costs = past.flatMap(sample => sample.cost === null ? [] : [sample.cost]);
  return { minutes: past.length ? Math.max(1, Math.round(past.reduce((sum, sample) => sum + sample.elapsed, 0) / past.length / 60_000)) : null,
    costMicros: costs.length ? Math.round(costs.reduce((sum, cost) => sum + cost, 0) / costs.length) : null };
}
