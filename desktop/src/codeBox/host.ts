// The main process's side of the program box: one closed page, one file at a time, a clock, a memory limit, and an end
// that does not ask the page. It passes frames on without reading them; what a program says is checked by the app page
// (`ProgramBoxResults`), and what it may do is decided by the page's process (electron.ts).

import { PROGRAM_BOX_LIMITS } from '../../../src/lib/automation/generalImage/capability/programBox';
import type { ProgramBoxFailureCode } from '../../../src/lib/automation/generalImage/capability/programBoxFailures';

export interface BoxPageMessage { readonly mounted?: true; readonly reply?: Uint8Array; readonly broken?: true; readonly holds?: number }

export interface BoxPage {
  post(message: { readonly mount: string } | { readonly send: Uint8Array }): void;
  /** Bytes all processes of the page hold in memory, as the system counts them from outside. */
  resident(): number;
  /** Ends its processes now, whatever it is doing. */
  kill(): void;
}

export interface ProgramBoxDeps {
  openPage(onMessage: (message: BoxPageMessage) => void, onGone: () => void): Promise<BoxPage>;
  readonly workerSource: () => string;
  readonly limits?: { readonly seconds?: number; readonly memoryBytes?: number };
}

export type BoxAnswer = { readonly frame: Uint8Array; readonly failed: null } | { readonly frame: null; readonly failed: ProgramBoxFailureCode };

const WATCH_MS = 100;
/** A page that has not said for this long how much it holds is no longer in our hands. */
const SILENT_MS = 5_000;

export class ProgramBox {
  private page: BoxPage | null = null;
  private waiting: ((answer: BoxAnswer | 'mounted') => void) | null = null;
  private spentMs = 0;
  private heardAt = 0;
  private busy = false;
  private run = 0;
  /** The most the process held during the last file, for measuring. */
  peakBytes = 0;

  constructor(private readonly deps: ProgramBoxDeps) {}

  /** Starts a program on a file, in a worker that no other file has used, and answers its first frame. */
  async start(frame: Uint8Array): Promise<BoxAnswer> {
    if (this.busy) return { frame: null, failed: 'busy' };
    this.busy = true;
    const run = ++this.run;
    this.spentMs = 0;
    this.peakBytes = 0;
    try {
      if (!this.page) {
        const page = await this.deps.openPage(message => { if (this.run === run || this.page === page) this.hear(message); }, () => { if (this.page === page) this.stop('crashed'); });
        if (this.run !== run) { page.kill(); return { frame: null, failed: 'cancelled' }; }
        this.page = page;
      }
      const mounted = await this.wait({ mount: this.deps.workerSource() });
      if (mounted !== 'mounted') return mounted;
      return await this.exchange(frame);
    } catch {
      this.stop('unavailable');
      return { frame: null, failed: 'unavailable' };
    } finally {
      if (this.run === run) this.busy = false;
    }
  }

  /** Hands the program what it asked for, or asks for the next piece of its results. */
  async step(frame: Uint8Array): Promise<BoxAnswer> {
    if (this.busy || !this.page) return { frame: null, failed: this.page ? 'busy' : 'cancelled' };
    this.busy = true;
    const { run } = this;
    try { return await this.exchange(frame); } finally { if (this.run === run) this.busy = false; }
  }

  /** The person cancelled, the last file is done, or the app page is gone. */
  end(): void {
    this.run += 1;
    this.busy = false;
    this.stop('cancelled');
  }

  private async exchange(frame: Uint8Array): Promise<BoxAnswer> {
    const answer = await this.wait({ send: frame });
    if (answer !== 'mounted') return answer;
    this.stop('reply');
    return { frame: null, failed: 'reply' };
  }

  private wait(message: Parameters<BoxPage['post']>[0]): Promise<BoxAnswer | 'mounted'> {
    const { page } = this;
    if (!page) return Promise.resolve({ frame: null, failed: 'cancelled' });
    const limits = { ...PROGRAM_BOX_LIMITS, ...this.deps.limits };
    return new Promise((resolve) => {
      const from = Date.now();
      this.heardAt = from;
      // The clock runs only while the program does; it stands still while the app reads a layer.
      const watch = setInterval(() => {
        const now = Date.now();
        // A box that cannot be counted is not in our hands: it ends.
        try { this.peakBytes = Math.max(this.peakBytes, page.resident()); } catch { this.stop('crashed'); return; }
        if (this.peakBytes > limits.memoryBytes) this.stop('memory');
        else if (this.spentMs + now - from > limits.seconds * 1000) this.stop('time');
        else if (now - this.heardAt > SILENT_MS) this.stop('crashed');
      }, WATCH_MS);
      this.waiting = (answer) => {
        clearInterval(watch);
        this.waiting = null;
        this.spentMs += Date.now() - from;
        resolve(answer);
      };
      page.post(message);
    });
  }

  private hear(message: BoxPageMessage): void {
    this.heardAt = Date.now();
    if (typeof message.holds === 'number') {
      this.peakBytes = Math.max(this.peakBytes, message.holds);
      if (this.peakBytes > (this.deps.limits?.memoryBytes ?? PROGRAM_BOX_LIMITS.memoryBytes)) this.stop('memory');
    } else if (message.broken) this.stop('crashed');
    else if (message.mounted) this.waiting?.('mounted');
    else if (message.reply instanceof Uint8Array) this.waiting?.({ frame: message.reply, failed: null });
  }

  private stop(failed: ProgramBoxFailureCode): void {
    const { page } = this;
    this.page = null;
    page?.kill();
    this.waiting?.({ frame: null, failed });
  }
}
