export type GeneralImageModelTurnFailureReason = 'output-incomplete' | 'invalid-json' | 'invalid-proposal' | 'wrong-role' | 'provider-refused';
export type GeneralImageModelTurnErrorReason = GeneralImageModelTurnFailureReason;

export function isRepairableGeneralImageModelTurnFailure(reason: GeneralImageModelTurnFailureReason): boolean {
  return reason !== 'provider-refused';
}

/** A closed provider outcome permits one bounded repair without exposing provider text. */
export class GeneralImageModelTurnError extends Error {
  readonly reason: GeneralImageModelTurnFailureReason;

  constructor(reason: GeneralImageModelTurnFailureReason) {
    super('The model response could not be used.');
    this.name = 'GeneralImageModelTurnError';
    this.reason = reason;
  }
}

/** A paired V1 worker cannot safely interpret the V2 evidence and inspection contract. */
export class GeneralImageWorkerUpdateRequiredError extends Error {
  constructor() {
    super('Update the local image worker to use this version.');
    this.name = 'GeneralImageWorkerUpdateRequiredError';
  }
}
