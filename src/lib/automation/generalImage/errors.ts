import { readExactDataRecord } from '@/lib/automation/core/exactData';
import type { GeneralImageModelReceipt } from './types';
export type GeneralImageModelTurnFailureReason = 'output-incomplete' | 'invalid-json' | 'invalid-proposal' | 'wrong-role' | 'provider-refused' | 'model-budget-exhausted' | 'model-repair-limit-reached' | 'routing-policy-changed' | 'model-provider-unavailable' | 'invalid-model-receipt';
export type GeneralImageModelTurnErrorReason = GeneralImageModelTurnFailureReason;

export function isRepairableGeneralImageModelTurnFailure(reason: GeneralImageModelTurnFailureReason): boolean {
  return reason === 'output-incomplete' || reason === 'invalid-json' || reason === 'invalid-proposal' || reason === 'wrong-role';
}

/** A closed provider outcome permits one bounded repair without exposing provider text. */
export class GeneralImageModelTurnError extends Error {
  readonly reason: GeneralImageModelTurnFailureReason;
  readonly receipt: GeneralImageModelReceipt | null;

  constructor(reason: GeneralImageModelTurnFailureReason, receipt: GeneralImageModelReceipt | null = null) {
    super('The model response could not be used.');
    this.name = 'GeneralImageModelTurnError';
    this.reason = reason;
    this.receipt = receipt;
  }
}

/** Incompatible peers cannot interpret the current routing and evidence contract. */
export class GeneralImageWorkerUpdateRequiredError extends Error {
  constructor() {
    super('Update the local image worker to use this version.');
    this.name = 'GeneralImageWorkerUpdateRequiredError';
  }
}

export type GeneralImageImageServiceFailureKind = 'billing' | 'auth' | 'model-unavailable' | 'input' | 'rate' | 'content' | 'invalid' | 'unknown';
export type GeneralImageDispatchState = 'sent' | 'notSent' | 'unknown';

/** Closed provider failure information never contains raw provider messages. */
export class GeneralImageImageServiceError extends Error {
  constructor(readonly kind: GeneralImageImageServiceFailureKind, readonly dispatch: GeneralImageDispatchState) {
    super('The image service could not complete the request.');
    this.name = 'GeneralImageImageServiceError';
  }
}

export interface GeneralImageImageServiceFailure { readonly code: 'image-service-failed'; readonly kind: GeneralImageImageServiceFailureKind; readonly dispatch: GeneralImageDispatchState }
export function parseGeneralImageImageServiceFailure(value: unknown): GeneralImageImageServiceFailure | null {
  const v = readExactDataRecord(value, { required: ['code', 'kind', 'dispatch'] });
  return v && v.code === 'image-service-failed' && typeof v.kind === 'string' && ['billing', 'auth', 'model-unavailable', 'input', 'rate', 'content', 'invalid', 'unknown'].includes(v.kind) && (v.dispatch === 'sent' || v.dispatch === 'notSent' || v.dispatch === 'unknown') ? { code: 'image-service-failed', kind: v.kind as GeneralImageImageServiceFailureKind, dispatch: v.dispatch } : null;
}
