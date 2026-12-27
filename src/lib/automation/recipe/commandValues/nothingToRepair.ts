/** What a command that looks for something first gives back when there was nothing to do. */
export interface NothingToRepair {
  readonly status: 'nothing-done';
  /** How many it found; more than 0 when what it found was left alone on purpose. */
  readonly found: number;
  readonly reason: string;
}

/**
 * Thrown by a command that was given its values, looked, and rightly changed nothing. It is an answer and no failure:
 * the caller gets the outcome `unverified` with this as its receipt, where a refusal would reach it as an error.
 */
export class NothingToRepairError extends Error {
  readonly receipt: NothingToRepair;

  constructor(receipt: NothingToRepair) {
    super(receipt.reason);
    this.name = 'NothingToRepairError';
    this.receipt = receipt;
  }
}
