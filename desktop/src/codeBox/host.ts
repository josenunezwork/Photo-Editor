// The main process's side of the program box: one closed page, one program at a time, a clock, a memory limit, and an end
// that does not ask the page. It never reads what a program says: that is checked by the app page (`ProgramBoxResults`),
// and what it may do is decided by the page's process (electron.ts).

import { PROGRAM_BOX_LIMITS, readBoxFrame, type ProgramBoxFailureCode } from '../../../src/lib/automation/programBox/programBox';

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
  readonly limits?: { readonly seconds?: number; readonly secondsPerStep?: number; readonly memoryBytes?: number };
}

export type BoxAnswer = { readonly frame: Uint8Array; readonly failed: null } | { readonly frame: null; readonly failed: ProgramBoxFailureCode };

const WATCH_MS = 100;
/** A page of which nobody has told for this long how much it holds is no longer in our hands. */
const SILENT_MS = 5_000;
/** The watch looks ten times a second; after a pause this long the Mac was asleep, and the program was, too. */
const ASLEEP_MS = 10_000;
/** After a shorter one it was this process that stood still (a full Mac, a slow disk): nobody could hear the page then, so that is no silence of the page. */
const STALLED_MS = 1_000;
/** The time that many files have saved up is no time to stand still in: since its last new file a program has this many times `seconds` at most. */
const MOST_AT_ONE_FILE = 4;

/** How long the page for the next program waits for it: the model thinks about that long between two programs. */
export const NEXT_PAGE_MS = 120_000;

export class ProgramBox {
  private page: BoxPage | null = null;
  private waiting: ((answer: BoxAnswer | 'mounted') => void) | null = null;
  private watch: ReturnType<typeof setInterval> | null = null;
  /** Why the box was ended while the app was busy reading a file; the next step says so. */
  private ended: ProgramBoxFailureCode = 'cancelled';
  private waitingSince = 0;
  private spentMs = 0;
  /** Files and layers handed over since the start, each counted once: each gives the clock a little more. */
  private steps = 0;
  /** The program's time when it got the last of them. */
  private spentAtStepMs = 0;
  private heardAt = 0;
  private lookedAt = 0;
  private busy = false;
  private run = 0;
  /** A page with our tools in it that no program has seen. */
  private next: { readonly take: () => BoxPage | null; readonly drop: () => void } | null = null;
  /** The most the process held during the last program, for measuring. */
  peakBytes = 0;

  constructor(private readonly deps: ProgramBoxDeps) {}

  /** Starts a program in a process that no other program has used, and answers its first frame. */
  async start(frame: Uint8Array): Promise<BoxAnswer> {
    if (this.busy) return { frame: null, failed: 'busy' };
    this.busy = true;
    const run = ++this.run;
    this.spentMs = 0;
    this.steps = 0;
    this.spentAtStepMs = 0;
    this.peakBytes = 0;
    try {
      // Whoever started the last program ends the box after it; what is left all the same is not for this one.
      if (this.page) this.stop('cancelled');
      const open = async (): Promise<BoxPage> => { const mine = await this.deps.openPage(message => { if (this.run === run || this.page === mine) this.hear(message); }, () => { if (this.page === mine) this.stop('crashed'); }); return mine; };
      // On a very busy Mac a page may not open in its ten seconds. Nothing has run yet, so one more is opened, new from the ground up and with all its walls.
      const ready = this.next?.take() ?? null, page = ready ?? await open().catch((error: unknown) => { if (this.run !== run) throw error; return open(); });
      if (this.run !== run) { page.kill(); return { frame: null, failed: 'cancelled' }; }
      this.page = page;
      this.startWatch(page);
      if (!ready) {
        const mounted = await this.wait({ mount: this.deps.workerSource() });
        if (mounted !== 'mounted') return mounted;
      }
      return await this.exchange(frame);
    } catch {
      // The page that is there now belongs to a later run.
      if (this.run !== run) return { frame: null, failed: 'cancelled' };
      this.stop('unavailable');
      return { frame: null, failed: 'unavailable' };
    } finally {
      if (this.run === run) this.busy = false;
    }
  }

  /** Hands the program what it asked for, or asks for the next piece of its results. */
  async step(frame: Uint8Array): Promise<BoxAnswer> {
    if (this.busy || !this.page) return { frame: null, failed: this.page ? 'busy' : this.ended };
    this.busy = true;
    const { run } = this;
    // The app's own frame: only `runProgramInBox` says `more`.
    try { if (readBoxFrame(frame).header.more === true) { this.steps += 1; this.spentAtStepMs = this.spentMs; } } catch { /* No frame of ours: the worker will not know it, either. */ }
    try { return await this.exchange(frame); } finally { if (this.run === run) this.busy = false; }
  }

  /** Opens the page for the next program, so that it need not wait for one. Each page is still for one program only; one that nobody comes for is closed. */
  getReady(): void {
    if (this.busy || this.page || this.next) return;
    let page: BoxPage | null = null, isMounted = false, isDropped = false;
    const forget = (): void => { clearTimeout(timer); if (this.next === next) this.next = null; };
    const drop = (): void => { forget(); isDropped = true; page?.kill(); };
    const next = { drop, take: () => { if (!isMounted) { drop(); return null; } forget(); return page; } };
    const timer = setTimeout(drop, NEXT_PAGE_MS);
    this.next = next;
    this.deps.openPage((message) => {
      if (page && this.page === page) this.hear(message);
      else if (message.mounted) isMounted = true;
      else if (message.broken) drop();
    }, () => { if (page && this.page === page) this.stop('crashed'); else drop(); }).then((opened) => {
      page = opened;
      if (isDropped) opened.kill(); else opened.post({ mount: this.deps.workerSource() });
    }).catch(drop);
  }

  /** The person cancelled, the program is done, or the app page is gone. */
  end(): void {
    this.next?.drop();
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

  /** Time counts for each file, not for the whole of four hundred: only a program that is over its time in all, and long at work since its last new file, is stopped. */
  private isOverTime(now: number, { seconds, secondsPerStep }: { readonly seconds: number; readonly secondsPerStep: number }): boolean {
    const spent = this.spentMs + (this.waiting ? now - this.waitingSince : 0), atThisFile = spent - this.spentAtStepMs;
    return atThisFile > seconds * 1000 && (spent > (seconds + this.steps * secondsPerStep) * 1000 || atThisFile > MOST_AT_ONE_FILE * seconds * 1000);
  }

  /**
   * One watch from a program's start to the box's end, also while the app reads a file: a program that works in short steps
   * is never between two looks. The clock alone stands still then.
   */
  private startWatch(page: BoxPage): void {
    const limits = { ...PROGRAM_BOX_LIMITS, ...this.deps.limits };
    if (this.watch) clearInterval(this.watch);
    this.heardAt = this.lookedAt = Date.now();
    this.watch = setInterval(() => {
      const now = this.look();
      // A box that cannot be counted is not in our hands: it ends.
      try { this.peakBytes = Math.max(this.peakBytes, page.resident()); } catch { this.stop('crashed'); return; }
      if (this.peakBytes > limits.memoryBytes) this.stop('memory');
      else if (this.isOverTime(now, limits)) this.stop('time');
      else if (now - this.heardAt > SILENT_MS) this.stop('crashed');
    }, WATCH_MS);
  }

  private wait(message: Parameters<BoxPage['post']>[0]): Promise<BoxAnswer | 'mounted'> {
    const { page } = this;
    if (!page) return Promise.resolve({ frame: null, failed: this.ended });
    return new Promise((resolve) => {
      this.waitingSince = Date.now();
      this.waiting = (answer) => {
        this.waiting = null;
        this.spentMs += Date.now() - this.waitingSince;
        resolve(answer);
      };
      page.post(message);
    });
  }

  /** The time now. A night with the lid closed is neither the program's time nor its silence. */
  private look(): number {
    const now = Date.now(), pause = now - this.lookedAt;
    if (pause > ASLEEP_MS) this.waitingSince += pause;
    if (pause > STALLED_MS) this.heardAt = Math.min(now, this.heardAt + pause);
    this.lookedAt = now;
    return now;
  }

  private hear(message: BoxPageMessage): void {
    this.heardAt = this.look();
    if (typeof message.holds === 'number') {
      this.peakBytes = Math.max(this.peakBytes, message.holds);
      if (this.peakBytes > (this.deps.limits?.memoryBytes ?? PROGRAM_BOX_LIMITS.memoryBytes)) this.stop('memory');
    } else if (message.broken) this.stop('crashed');
    else if (message.mounted) this.waiting?.('mounted');
    else if (message.reply instanceof Uint8Array) this.waiting?.({ frame: message.reply, failed: null });
  }

  private stop(failed: ProgramBoxFailureCode): void {
    const { page } = this;
    if (this.watch) clearInterval(this.watch);
    this.watch = null;
    if (page) this.ended = failed;
    this.page = null;
    page?.kill();
    this.waiting?.({ frame: null, failed });
  }
}
