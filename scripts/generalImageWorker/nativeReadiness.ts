/** Worker-owned initialization holds the same native permit as inference; status only reads runners. */
export interface NativeReadinessRunner {
  warmup(signal: AbortSignal): Promise<void>;
  close(): Promise<void>;
}
export interface NativeReadinessOptions {
  readonly runners: readonly NativeReadinessRunner[];
  readonly withNativePermit: <T>(operation: () => Promise<T>, signal: AbortSignal) => Promise<T>;
}

export class NativeReadiness {
  private readonly controller = new AbortController();
  private warming: Promise<void> | null = null;
  private closing: Promise<void> | null = null;

  constructor(private readonly options: NativeReadinessOptions) {}

  /** The service starts this only after it successfully claims its listening port. */
  start(): Promise<void> {
    if (this.closing) return this.closing;
    this.warming ??= this.initialize();
    return this.warming;
  }

  private async initialize(): Promise<void> {
    for (const runner of this.options.runners) {
      if (this.controller.signal.aborted) return;
      await this.options.withNativePermit(async () => {
        if (!this.controller.signal.aborted) await runner.warmup(this.controller.signal);
      }, this.controller.signal);
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.controller.abort();
    this.closing = this.finishClose();
    return this.closing;
  }

  private async finishClose(): Promise<void> {
    // Settle every child even if another child reports uncertain cleanup.
    const results = await Promise.allSettled(this.options.runners.map(runner => runner.close()));
    const warming = await Promise.allSettled(this.warming ? [this.warming] : []);
    const failedClose = results.find(result => result.status === 'rejected');
    if (failedClose?.status === 'rejected') throw failedClose.reason;
    const failedWarmup = warming.find(result => result.status === 'rejected');
    if (failedWarmup?.status === 'rejected' && !this.controller.signal.aborted) throw failedWarmup.reason;
  }
}
