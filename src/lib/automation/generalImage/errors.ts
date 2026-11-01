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
