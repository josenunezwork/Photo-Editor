/** Pending deliveries retain identities only; result bytes stay in the quota-bound collection store. */
export class GeneralImageCollectionDeliveryQueue {
  private readonly pending = new Set<Promise<void>>();
  private readonly maximumPending = 2;

  async enqueue(work: () => Promise<void>, isCurrent: () => boolean, failed: () => void): Promise<boolean> {
    while (this.pending.size >= this.maximumPending) {
      await Promise.race(this.pending);
      if (!isCurrent()) return false;
    }
    if (!isCurrent()) return false;
    const operation = Promise.resolve().then(async () => {
      if (isCurrent()) await work();
    }).catch(failed).finally(() => { this.pending.delete(operation); });
    this.pending.add(operation);
    return true;
  }

  async drain(): Promise<void> {
    while (this.pending.size > 0) await Promise.allSettled(this.pending);
  }
}
