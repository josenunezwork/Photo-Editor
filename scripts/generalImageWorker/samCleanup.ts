/** An unconfirmed native SAM child exit; the worker closes itself to further compute when it sees one. */
export class SamCleanupUncertainError extends Error {
  constructor() { super('sam-child-cleanup-uncertain'); this.name = 'SamCleanupUncertainError'; }
}
