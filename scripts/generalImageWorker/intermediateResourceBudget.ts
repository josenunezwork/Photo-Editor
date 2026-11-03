/** Logical owned-buffer admission, not a process RSS bound; stage scratch never borrows retained capacity. */
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/types';

export const INTERMEDIATE_RESOURCE_LIMITS = Object.freeze({
  registryBytesPerLifecycle: 64 * 1024 * 1024,
  registryBytesService: 256 * 1024 * 1024,
  stageBytesService: 256 * 1024 * 1024,
  retainedFinalBytesService: 64 * 1024 * 1024,
  maxQueuedStages: 8,
});
/** Only trusted service configuration may raise scratch capacity; this does not change source or request limits. */
export const INTERMEDIATE_STAGE_BYTES_SERVICE_MAX = 1024 * 1024 * 1024;
export interface IntermediateResourceBudgetLimits {
  readonly registryBytesPerLifecycle: number;
  readonly registryBytesService: number;
  readonly stageBytesService: number;
  readonly retainedFinalBytesService: number;
  readonly maxQueuedStages: number;
}
declare const reservationBrand: unique symbol;
export interface IntermediateResourceReservation { readonly [reservationBrand]: true }
export interface IntermediateStageBytes { readonly rasterBytes: number; readonly encodedBytes: number }
/** The owner clears mutable buffers and drops encoded references before releasing stage scratch. */
export interface IntermediateStageReservation { readonly releaseAfterClear: () => void }
export interface IntermediateRetainedFinalReservation { readonly releaseAfterClear: () => void }
interface RecordState {
  readonly owner: IntermediateResourceBudget;
  readonly taskId: string;
  readonly width: number;
  readonly height: number;
  readonly bytes: number;
  attached: boolean;
  cleared: boolean;
  retiring: boolean;
  released: boolean;
  quarantined: boolean;
  stageBytes: number;
  queued: Waiter | null;
  retirement: Promise<void> | null;
}
interface Waiter {
  readonly record: RecordState;
  readonly bytes: number;
  readonly signal: AbortSignal;
  readonly resolve: (value: IntermediateStageReservation) => void;
  readonly reject: (reason: Error) => void;
  readonly abort: () => void;
}
const records = new WeakMap<IntermediateResourceReservation, RecordState>();
const unavailable = () => new Error('Intermediate resource capacity is unavailable.');
const cancelled = () => new DOMException('Intermediate resource wait cancelled.', 'AbortError');
const count = (value: number) => Number.isSafeInteger(value) && value >= 0;

/** Nine raw rasters cover registry/admission ownership only; transports and stage codecs reserve separately. */
export function intermediateRegistryReservationBytes(width: number, height: number): number | null {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1
    || width * height > GENERAL_IMAGE_LIMITS.maxPixels) return null;
  return width * height * 4 * 9;
}

export class IntermediateResourceBudget {
  readonly #limits: IntermediateResourceBudgetLimits;
  readonly #live = new Map<string, RecordState>();
  readonly #waiters: Waiter[] = [];
  readonly #finals = new Map<string, number>();
  #retainedFinalBytes = 0;
  #retainedFinalHighWaterBytes = 0;
  #registryBytes = 0;
  #stageBytes = 0;
  #registryHighWaterBytes = 0;
  #stageHighWaterBytes = 0;

  constructor(limits: IntermediateResourceBudgetLimits = INTERMEDIATE_RESOURCE_LIMITS) {
    if (!count(limits.registryBytesPerLifecycle) || limits.registryBytesPerLifecycle < 1
      || limits.registryBytesPerLifecycle > INTERMEDIATE_RESOURCE_LIMITS.registryBytesPerLifecycle
      || !count(limits.registryBytesService) || limits.registryBytesService < limits.registryBytesPerLifecycle
      || limits.registryBytesService > INTERMEDIATE_RESOURCE_LIMITS.registryBytesService
      || !count(limits.stageBytesService) || limits.stageBytesService < 1 || limits.stageBytesService > INTERMEDIATE_STAGE_BYTES_SERVICE_MAX
      || !count(limits.retainedFinalBytesService) || limits.retainedFinalBytesService < 1 || limits.retainedFinalBytesService > INTERMEDIATE_RESOURCE_LIMITS.retainedFinalBytesService
      || !count(limits.maxQueuedStages) || limits.maxQueuedStages > INTERMEDIATE_RESOURCE_LIMITS.maxQueuedStages) throw unavailable();
    this.#limits = Object.freeze({ ...limits });
  }

  /** Call before decoding host pixels; full retained capacity refuses synchronously without a source-bearing queue. */
  tryReserveLifecycle(taskId: string, width: number, height: number): IntermediateResourceReservation | null {
    const bytes = intermediateRegistryReservationBytes(width, height);
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId) || bytes === null || bytes > this.#limits.registryBytesPerLifecycle
      || this.#live.has(taskId) || bytes > this.#limits.registryBytesService - this.#registryBytes) return null;
    const token = Object.freeze({}) as IntermediateResourceReservation;
    const record: RecordState = { owner: this, taskId, width, height, bytes, attached: false, cleared: false,
      retiring: false, released: false, quarantined: false, stageBytes: 0, queued: null, retirement: null };
    records.set(token, record); this.#live.set(taskId, record);
    this.#registryBytes += bytes;
    this.#registryHighWaterBytes = Math.max(this.#registryHighWaterBytes, this.#registryBytes);
    return token;
  }

  /** Charge encoded string storage conservatively (two bytes per code unit) before final adoption. */
  tryReserveRetainedFinal(taskId: string, encodedBytes: number): IntermediateRetainedFinalReservation | null {
    if (!/^[A-Za-z0-9_-]{1,80}$/.test(taskId) || !count(encodedBytes) || encodedBytes < 1 || this.#finals.has(taskId)
      || encodedBytes > this.#limits.retainedFinalBytesService - this.#retainedFinalBytes) return null;
    this.#finals.set(taskId, encodedBytes); this.#retainedFinalBytes += encodedBytes;
    this.#retainedFinalHighWaterBytes = Math.max(this.#retainedFinalHighWaterBytes, this.#retainedFinalBytes);
    let released = false;
    return Object.freeze({ releaseAfterClear: () => {
      if (released) return;
      released = true; this.#finals.delete(taskId); this.#retainedFinalBytes -= encodedBytes;
    } });
  }

  /** Acquire before scratch allocation; one stage per lifecycle prevents nested acquisition deadlock. */
  acquireStage(token: IntermediateResourceReservation, charge: IntermediateStageBytes, signal: AbortSignal): Promise<IntermediateStageReservation> {
    const record = records.get(token), bytes = charge.rasterBytes + charge.encodedBytes;
    if (!record || record.owner !== this || record.released || record.retiring || record.cleared || record.quarantined || record.stageBytes !== 0 || record.queued
      || !count(charge.rasterBytes) || !count(charge.encodedBytes) || !count(bytes) || bytes < 1 || bytes > this.#limits.stageBytesService) return Promise.reject(unavailable());
    if (signal.aborted) return Promise.reject(cancelled());
    if (this.#waiters.length === 0 && bytes <= this.#limits.stageBytesService - this.#stageBytes) return Promise.resolve(this.#enter(record, bytes));
    if (this.#waiters.length >= this.#limits.maxQueuedStages) return Promise.reject(unavailable());
    return new Promise((resolve, reject) => {
      const abort = () => {
        const index = this.#waiters.indexOf(waiter);
        if (index === -1) return;
        this.#waiters.splice(index, 1); record.queued = null; signal.removeEventListener('abort', abort); reject(cancelled()); this.#drain();
      };
      const waiter: Waiter = { record, bytes, signal, resolve, reject, abort };
      record.queued = waiter; this.#waiters.push(waiter); signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
    });
  }

  #enter(record: RecordState, bytes: number): IntermediateStageReservation {
    record.stageBytes = bytes; this.#stageBytes += bytes;
    this.#stageHighWaterBytes = Math.max(this.#stageHighWaterBytes, this.#stageBytes);
    let released = false;
    return Object.freeze({ releaseAfterClear: () => {
      if (released) return;
      released = true;
      // Uncertain cleanup retains both charges; no later callback silently rehabilitates this lifecycle.
      if (record.quarantined) return;
      this.#stageBytes -= bytes; record.stageBytes = 0; this.#drain();
    } });
  }

  #drain(): void {
    while (this.#waiters.length) {
      const waiter = this.#waiters[0]!;
      if (waiter.bytes > this.#limits.stageBytesService - this.#stageBytes) return;
      this.#waiters.shift(); waiter.record.queued = null; waiter.signal.removeEventListener('abort', waiter.abort);
      if (waiter.signal.aborted || waiter.record.retiring || waiter.record.quarantined) waiter.reject(cancelled());
      else waiter.resolve(this.#enter(waiter.record, waiter.bytes));
    }
  }

  /** Draining is owner supplied; a failed drain or uncleared lease quarantines capacity until worker restart. */
  retireAfterDrain(token: IntermediateResourceReservation, drain: () => Promise<void>): Promise<void> {
    const record = records.get(token);
    if (!record || record.owner !== this) return Promise.reject(unavailable());
    if (record.retirement) return record.retirement;
    record.retiring = true;
    record.queued?.abort();
    // Store before invoking owner code so reentrant retirement cannot release twice.
    record.retirement = Promise.resolve().then(drain).then(() => {
      if (record.attached && !record.cleared || record.stageBytes !== 0 || record.quarantined) throw unavailable();
      if (!record.released) { record.released = true; this.#registryBytes -= record.bytes; this.#live.delete(record.taskId); }
    }).catch((error: unknown) => { record.quarantined = true; throw error; });
    return record.retirement;
  }

  reservationState(token: IntermediateResourceReservation) {
    const record = records.get(token);
    return record?.owner === this ? Object.freeze({ taskId: record.taskId, width: record.width, height: record.height,
      registryBytes: record.bytes, stageBytes: record.stageBytes, attached: record.attached, cleared: record.cleared,
      retiring: record.retiring, released: record.released, quarantined: record.quarantined }) : null;
  }

  snapshot() {
    return Object.freeze({ registryBytes: this.#registryBytes, stageBytes: this.#stageBytes, retainedFinalBytes: this.#retainedFinalBytes,
      totalBytes: this.#registryBytes + this.#stageBytes + this.#retainedFinalBytes,
      retainedFinalHighWaterBytes: this.#retainedFinalHighWaterBytes, retainedFinals: this.#finals.size,
      registryHighWaterBytes: this.#registryHighWaterBytes, stageHighWaterBytes: this.#stageHighWaterBytes,
      lifecycles: this.#live.size, queuedStages: this.#waiters.length,
      quarantinedLifecycles: [...this.#live.values()].filter(record => record.quarantined).length });
  }
}

/** The same opaque reservation can attach to exactly one issued admission. */
export function attachIntermediateResourceReservation(token: IntermediateResourceReservation, taskId: string, width: number, height: number): boolean {
  const record = records.get(token);
  if (!record || record.attached || record.retiring || record.released || record.quarantined || record.taskId !== taskId || record.width !== width || record.height !== height) return false;
  record.attached = true;
  return true;
}
export function clearIntermediateResourceReservation(token: IntermediateResourceReservation): void {
  const record = records.get(token);
  if (record?.attached) { record.cleared = true; record.retiring = true; record.queued?.abort(); }
}
export function retireIntermediateResourcesAfterDrain(token: IntermediateResourceReservation, drain: () => Promise<void>): Promise<void> {
  const record = records.get(token);
  return record ? record.owner.retireAfterDrain(token, drain) : Promise.reject(unavailable());
}
/** Shared fallback keeps research issuers bounded; ordinary hosts inject a service-owned reservation. */
export const defaultIntermediateResourceBudget = new IntermediateResourceBudget();
