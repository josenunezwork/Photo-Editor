import type { BrandMarkBox } from '@/lib/marketplace/brandMarks';

/**
 * Photos a local method run could not finish become an exceptions list, and an escalation plan names what sending them
 * to the engine would cost. Nothing here sends, reserves or spends: planning is arithmetic over the person's own
 * per-photo cap, and only the person's explicit action elsewhere turns a plan into engine requests.
 */

/** One photo the method could not finish: the first required check that failed, and what was measured. */
export interface MethodException {
  readonly photo: string;
  /** A check metric such as `background-residual`, or the run's refusal reason when no check produced a value. */
  readonly check: string;
  readonly value: number | null;
}

interface ReceiptLike {
  readonly failures?: readonly unknown[];
  readonly checks?: readonly unknown[];
}

const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** Reads a local method receipt (or a fragment of one) defensively: rows come from journals and stored job items. */
export function methodExceptionFromReceipt(photo: string, receipt: unknown, failures: readonly string[] = []): MethodException {
  const r: ReceiptLike = record(receipt) ? receipt : {};
  const checks = Array.isArray(r.checks) ? r.checks.filter(record) : [];
  const failed = checks.find(check => check.required === true && check.status !== 'pass' && typeof check.metric === 'string');
  if (failed) return { photo, check: failed.metric as string, value: typeof failed.value === 'number' && Number.isFinite(failed.value) ? failed.value : null };
  const reasons = [...(Array.isArray(r.failures) ? r.failures.filter((f): f is string => typeof f === 'string') : []), ...failures];
  return { photo, check: reasons[0]?.split(':')[0] || 'unknown', value: null };
}

export interface MethodEscalationRequest {
  readonly photo: string;
  readonly check: string;
  readonly value: number | null;
  /** The most this one engine request may spend: the person's per-photo cap, in micro-dollars. */
  readonly capMicros: number;
}

export interface MethodEngineQueueRequest extends MethodEscalationRequest {
  readonly image: string;
  readonly goal: string;
  readonly method: string;
  readonly methodDigest: string;
  readonly failureBoxes?: readonly BrandMarkBox[];
  readonly then: { readonly command: 'method run'; readonly sources: readonly [string] };
}
export interface MethodEscalationPlan {
  readonly recipient: 'engine';
  readonly perPhotoCapMicros: number;
  readonly requests: readonly MethodEscalationRequest[];
  /** The ceiling for the whole plan: one per-photo cap for each photo, never more. */
  readonly totalCapMicros: number;
}

/**
 * One ordinary engine request per photo under the same per-photo cap. A missing or invalid cap plans nothing, so a
 * caller can never present an unbounded send. Photos repeated in the list are planned once.
 */
export function planMethodEscalation(exceptions: readonly MethodException[], perPhotoCapMicros: number | null | undefined): MethodEscalationPlan | null {
  if (typeof perPhotoCapMicros !== 'number' || !Number.isSafeInteger(perPhotoCapMicros) || perPhotoCapMicros <= 0) return null;
  const seen = new Set<string>();
  const requests = exceptions.filter(e => !seen.has(e.photo) && !!seen.add(e.photo))
    .map(e => ({ photo: e.photo, check: e.check, value: e.value, capMicros: perPhotoCapMicros }));
  if (!requests.length) return null;
  const totalCapMicros = requests.length * perPhotoCapMicros;
  if (!Number.isSafeInteger(totalCapMicros)) return null;
  return { recipient: 'engine', perPhotoCapMicros, requests, totalCapMicros };
}

/** Review data has no dispatch fields. A legacy queue can be opened without carrying its file paths or allowance. */
export interface MethodReviewQueue {
  readonly schema: 'method-engine-queue-v1';
  readonly methodDigest: string;
  readonly sent: 0;
  readonly requests: readonly { readonly photo: string; readonly reasons: readonly string[] }[];
}

export function readMethodReviewQueue(value: unknown): MethodReviewQueue | null {
  if (!record(value) || value.schema !== 'method-engine-queue-v1' || value.sent !== 0
    || typeof value.methodDigest !== 'string' || !/^[a-f0-9]{64}$/.test(value.methodDigest)
    || !Array.isArray(value.requests) || value.requests.length < 1 || value.requests.length > 300) return null;
  const requests: MethodReviewQueue['requests'][number][] = [];
  for (const request of value.requests) {
    if (!record(request) || typeof request.photo !== 'string' || !request.photo || request.photo.length > 512) return null;
    const reasons: unknown[] = Array.isArray(request.reasons) ? request.reasons : [request.check];
    if (!reasons.length || reasons.length > 32 || reasons.some(reason => typeof reason !== 'string' || !reason || reason.length > 160)) return null;
    requests.push({ photo: request.photo, reasons: reasons as string[] });
  }
  if (new Set(requests.map(request => request.photo)).size !== requests.length) return null;
  return { schema: value.schema, methodDigest: value.methodDigest, sent: 0, requests };
}

export function projectRoleReviewQueue(methodDigest: string,
  held: readonly { readonly photoId: string; readonly confidence: { readonly reasons: readonly string[] } }[]): MethodReviewQueue | null {
  return readMethodReviewQueue({ schema: 'method-engine-queue-v1', methodDigest, sent: 0,
    requests: held.map(row => ({ photo: row.photoId, reasons: row.confidence.reasons })) });
}
