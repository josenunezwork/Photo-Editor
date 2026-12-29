import { storedRows } from '@/lib/platform/storedList';
import type { GeneralImageImageReceipt, GeneralImageTaskView, GeneralImageWorkerStatus } from '@/lib/automation/generalImage/types';
import { GENERAL_IMAGE_CANVAS_RESULT_COPY as COPY, type GeneralImagePhotoWorkStep } from './generalImageCanvasResultCopy';
import { GENERAL_IMAGE_ESTIMATE_COPY as ESTIMATE_COPY } from './generalImageSetupCopy';

export interface EngineEstimate { readonly minutes: number | null; readonly costMicros: number | null }
export const ENGINE_ESTIMATE_STORAGE_KEY = 'gimpshop.engine.estimates.v1';
export const ENGINE_IMAGE_RECEIPT_STORAGE_KEY = 'gimpshop.engine.imageReceipts.v1';
const MAX_SAMPLES = 20;
const MAX_EXPECTED_DURATION_WINDOW = 6;
const MIN_EXPECTED_DURATION_MS = 1_000;
const MAX_EXPECTED_DURATION_MS = 1_200_000;
/** One direct picture, press to picture. */
const ONE_PICTURE_USUAL_MS = 15_000;
/** How many times its usual time one picture may take before a line calls it late. */
export const ONE_PICTURE_GRACE = 2;
type EstimateWorker = Pick<GeneralImageWorkerStatus, 'provider' | 'model' | 'imageService'>;
type EstimateTask = Pick<GeneralImageTaskView, 'taskId' | 'startedAt' | 'phase' | 'imageCostMicros' | 'modelReceipts' | 'directPicture'> & { readonly goal?: string };
/** A removal times differently from any other edit, and one direct picture from both, so each timing records which it was (older timings did not). */
type SampleKind = 'removal' | 'edit' | 'picture';
interface Sample { readonly identity: string; readonly elapsed: number; readonly cost: number | null; readonly kind?: SampleKind }

function validSample(value: unknown): value is Sample {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.identity === 'string'
    && typeof candidate.elapsed === 'number'
    && Number.isFinite(candidate.elapsed)
    && candidate.elapsed > 0
    && candidate.elapsed <= MAX_EXPECTED_DURATION_MS
    && (candidate.cost === null || (typeof candidate.cost === 'number' && Number.isSafeInteger(candidate.cost) && candidate.cost >= 0))
    && (candidate.kind === undefined || candidate.kind === 'removal' || candidate.kind === 'edit' || candidate.kind === 'picture');
}

function validExpectedDurationMs(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= MIN_EXPECTED_DURATION_MS && value <= MAX_EXPECTED_DURATION_MS;
}

const newest = <T>(rows: readonly T[]) => rows.slice(-MAX_SAMPLES);
/** Timings persist on this device so the second visit already knows how long a request usually takes. */
const timings = storedRows<Sample>({ key: ENGINE_ESTIMATE_STORAGE_KEY, row: value => validSample(value) ? value : null, tidy: newest });
/** Earlier builds kept timings for the tab only; those are carried over once. */
let tabTimings: readonly Sample[] = [];
try {
  const kept: unknown = __AGENTIC_PROVIDERS__ ? JSON.parse(sessionStorage.getItem(ENGINE_ESTIMATE_STORAGE_KEY) ?? '[]') : [];
  if (Array.isArray(kept)) tabTimings = kept.filter(validSample);
} catch { /* None to carry over. */ }
const orCarried = (stored: readonly Sample[]) => stored.length ? stored : tabTimings;
const samplesNow = () => orCarried(timings.read());
const recorded = new Set<string>();
const identity = (worker: EstimateWorker) => `${worker.provider}/${worker.model}/${worker.imageService?.model ?? ''}`;

/** Which kind of request is running: one direct picture, a removal, an edit sent to the paid image service, or anything else. */
export type EngineEstimateRoute = 'one-picture' | 'removal' | 'paid-edit' | 'other';

/** Reads the route from the request's words and whether the image service may be used for it. */
const REMOVAL = /\b(?:remove|erase|delete|clean up|get rid of|take out)\b/iu;

export function engineEstimateRoute(goal: string, imageServiceAllowed: boolean): EngineEstimateRoute {
  if (REMOVAL.test(goal)) return 'removal';
  return imageServiceAllowed ? 'paid-edit' : 'other';
}

/** The route of a task that exists: one direct picture is its own, whatever its words. */
export function engineTaskRoute(view: Pick<GeneralImageTaskView, 'goal' | 'directPicture'>, imageServiceAllowed: boolean): EngineEstimateRoute {
  return view.directPicture ? 'one-picture' : engineEstimateRoute(view.goal, imageServiceAllowed);
}

const sampleKind = (route: EngineEstimateRoute): SampleKind => route === 'one-picture' ? 'picture' : route === 'removal' ? 'removal' : 'edit';
/** Planned requests only: one direct picture takes seconds and would make every planned one look quick. */
const planned = (sample: Sample) => sample.kind !== 'picture';

export function recordEngineEstimate(worker: EstimateWorker | null, view: EstimateTask | null, now = Date.now()): void {
  if (!worker || !view?.taskId || !view.startedAt || !['ready', 'partial', 'published'].includes(view.phase) || recorded.has(view.taskId)) return;
  const elapsed = now - view.startedAt;
  if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed > MAX_EXPECTED_DURATION_MS) return;
  recorded.add(view.taskId);
  const cost = view.modelReceipts.length > 0 && view.imageCostMicros === 0 && view.modelReceipts.every(receipt => receipt.usage !== null)
    ? view.modelReceipts.reduce((total, receipt) => total + receipt.usage!.estimatedCostMicros, 0) : null;
  const kind: SampleKind | undefined = view.directPicture ? 'picture' : view.goal === undefined ? undefined : REMOVAL.test(view.goal) ? 'removal' : 'edit';
  timings.change(stored => [...orCarried(stored), { identity: identity(worker), elapsed, cost, ...(kind ? { kind } : {}) }]);
}

export function engineEstimate(worker: EstimateWorker | null): EngineEstimate {
  return estimateFrom(worker ? samplesNow().filter(sample => planned(sample) && sample.identity === identity(worker)) : []);
}

function estimateFrom(past: readonly Sample[]): EngineEstimate {
  const costs = past.flatMap(sample => sample.cost === null ? [] : [sample.cost]);
  return { minutes: past.length ? Math.max(1, Math.round(past.reduce((sum, sample) => sum + sample.elapsed, 0) / past.length / 60_000)) : null,
    costMicros: costs.length ? Math.round(costs.reduce((sum, cost) => sum + cost, 0) / costs.length) : null };
}

/**
 * The estimate for the worker that ran the newest timing, for the moment before a status reply names the worker.
 * It is the same number `engineEstimate` gives once that worker answers; a different worker's reply replaces it.
 */
export function lastWorkerEngineEstimate(): EngineEstimate {
  const samples = samplesNow();
  const last = samples.at(-1)?.identity;
  const past = last === undefined ? [] : samples.filter(sample => planned(sample) && sample.identity === last);
  return estimateFrom(past);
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
  if (seconds >= 50 && seconds <= 70) return COPY.expectedMinutes(1);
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

// Unmeasured priors, worded loosely ("a few minutes") and with a wide overdue point, so a first run is not called slow
// on a guess; this device's own timings replace them after one finished request of the same kind. One picture is measured.
const ROUTE_PRIOR_MS: Readonly<Record<EngineEstimateRoute, number | null>> = Object.freeze({ 'one-picture': ONE_PICTURE_USUAL_MS, removal: 300_000, 'paid-edit': 150_000, other: null });
const ROUTE_PRIOR_LABEL: Readonly<Record<EngineEstimateRoute, string | null>> = Object.freeze({
  'one-picture': COPY.expectedSeconds(ONE_PICTURE_USUAL_MS / 1000), removal: ESTIMATE_COPY.removalPrior, 'paid-edit': ESTIMATE_COPY.paidEditPrior, other: null,
});

function median(values: readonly number[]): number {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle]! : (sorted[middle - 1]! + sorted[middle]!) / 2;
}

/** This device's recent timings for the same model and the same kind of request, newest last. */
function matchingDurations(worker: EstimateWorker | null, route: EngineEstimateRoute): number[] {
  const kind = sampleKind(route);
  return (worker ? samplesNow().filter(sample => sample.identity === identity(worker) && (sample.kind === kind || sample.kind === undefined && kind !== 'picture')) : [])
    .map(sample => sample.elapsed).filter(validExpectedDurationMs).slice(-MAX_EXPECTED_DURATION_WINDOW);
}

/**
 * How long this kind of request usually takes, in milliseconds: the median of this device's own timings, else the
 * route's prior, else null (nothing is known, so a clock shows elapsed time alone). No grace is added here; the
 * pill's phrase below adds its own before it calls a request overdue.
 */
export function generalImageUsualMs(worker: EstimateWorker | null, route: EngineEstimateRoute): number | null {
  const matching = matchingDurations(worker, route);
  return matching.length ? median(matching) : ROUTE_PRIOR_MS[route];
}

/**
 * The expected-time phrase for the on-photo pill. This device's own timings for the same model and the same kind of
 * request (removal or other edit) win; before there are any, the route's usual time is named as usual. Once the
 * request runs past the expected time (with a quarter's grace, or the route's upper bound) the phrase says so instead
 * of promising a time already gone, and says it is still improving only once a draft is being made or checked.
 */
export function generalImageEstimate(worker: EstimateWorker | null, route: EngineEstimateRoute, elapsedMs: number, step: GeneralImagePhotoWorkStep | null = null): string {
  const matching = matchingDurations(worker, route);
  // A few seconds more are no news on so short a wait: past its usual time the clock stands alone until twice that.
  if (route === 'one-picture') {
    const usual = generalImageUsualMs(worker, route)!;
    return elapsedMs > usual * ONE_PICTURE_GRACE ? ESTIMATE_COPY.overdue : elapsedMs > usual ? '' : formatExpectedEngineDuration([usual]);
  }
  const expectedMs = matching.length ? median(matching) * 1.25 : ROUTE_PRIOR_MS[route];
  if (expectedMs !== null && Number.isFinite(elapsedMs) && elapsedMs > expectedMs) {
    return step === 'painting' || step === 'checking' ? ESTIMATE_COPY.overdueImproving : ESTIMATE_COPY.overdue;
  }
  if (matching.length) return formatExpectedEngineDuration(matching);
  return ROUTE_PRIOR_LABEL[route] ?? COPY.expectedFirstRun;
}

type ImageServiceIdentity = Pick<NonNullable<GeneralImageWorkerStatus['imageService']>, 'provider' | 'model'>;
interface SettledImageReceiptSample { readonly service: string; readonly key: string; readonly chargedMicros: number }

const imageServiceKey = (service: ImageServiceIdentity) => `${service.provider}/${service.model}`;

function validImageReceiptSample(value: unknown): value is SettledImageReceiptSample {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.service === 'string'
    && typeof candidate.key === 'string'
    && typeof candidate.chargedMicros === 'number'
    && Number.isSafeInteger(candidate.chargedMicros)
    && candidate.chargedMicros > 0;
}

const imageReceipts = storedRows<SettledImageReceiptSample>({ key: ENGINE_IMAGE_RECEIPT_STORAGE_KEY, row: value => validImageReceiptSample(value) ? value : null, tidy: newest });

/**
 * Records provider-reported settled image receipts on this device only, deduplicated per task and receipt index.
 * Upper-bound holds without reported usage are excluded so the typical figure reflects real settled charges.
 */
export function recordImageServiceReceipts(
  service: ImageServiceIdentity | null | undefined,
  taskId: string | null | undefined,
  receipts: readonly GeneralImageImageReceipt[] | undefined,
): void {
  if (!service || !taskId || !receipts || receipts.length === 0) return;
  const id = imageServiceKey(service);
  const settled = receipts.flatMap((receipt, index) => (receipt.costStatus === 'actual' || receipt.costStatus === 'reported')
    && Number.isSafeInteger(receipt.chargedMicros) && receipt.chargedMicros > 0
    ? [{ service: id, key: `${id}:${taskId}:${String(index)}:${String(receipt.chargedMicros)}`, chargedMicros: receipt.chargedMicros }] : []);
  const unseen = (stored: readonly SettledImageReceiptSample[]) => settled.filter(({ key }) => !stored.some(entry => entry.key === key));
  if (unseen(imageReceipts.read()).length) imageReceipts.change(stored => [...stored, ...unseen(stored)]);
}

/** Median settled cost in microdollars from this device's own receipts for `service`, or null when none exist yet. */
export function typicalImageCostMicros(service: ImageServiceIdentity | null | undefined): number | null {
  if (!service) return null;
  const id = imageServiceKey(service);
  const matching = imageReceipts.read()
    .filter(entry => entry.service === id)
    .map(entry => entry.chargedMicros)
    .sort((left, right) => left - right);
  if (matching.length === 0) return null;
  const middle = Math.floor(matching.length / 2);
  return matching.length % 2 === 1
    ? matching[middle]!
    : Math.round((matching[middle - 1]! + matching[middle]!) / 2);
}
