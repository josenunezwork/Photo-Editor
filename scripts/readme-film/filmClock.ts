import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { CDPSession, Page } from '@playwright/test';

/** One film step in milliseconds. */
export const STEP = 1000 / 30;
/** How long a take may think, in real time, before the film goes on without it. */
const THINKING = 250;

const real = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

/**
 * The time of a film. While it is filmed, the page's timers and animations and the pointer go on by one step for each
 * picture, so a busy computer makes filming longer and never the film uneven. At any other time it is the real time.
 */
export class FilmClock {
  private time = 0;
  private loop = null as Promise<void> | null;
  private isOn = false;
  private failed = null as Error | null;
  private waiting: { readonly due: number; readonly go: () => void }[] = [];
  private frames: { file: string; t: number }[] = [];
  private cdp = null as CDPSession | null;

  constructor(private readonly page: Page) {}

  now = (): number => (this.isOn ? this.time : Date.now());

  sleep = async (ms: number): Promise<void> => {
    if (ms <= 0) return;
    if (!this.isOn) { await real(ms); return; }
    await new Promise<void>((go) => { this.waiting.push({ due: this.time + ms, go }); });
    if (this.failed) throw this.failed;
  };

  /** Before the app opens: its timers then follow the film. */
  async install(): Promise<void> {
    await this.page.clock.install();
    // The stand-in always says that no time is left, and work that waits for a quiet moment would never begin.
    await this.page.addInitScript(() => {
      const own = window.requestIdleCallback.bind(window);
      window.requestIdleCallback = (work, options) => own(() => { work({ didTimeout: false, timeRemaining: () => 12 }); }, options);
    });
  }

  async start(dir: string): Promise<void> {
    await mkdir(dir, { recursive: true });
    this.cdp = await this.page.context().newCDPSession(this.page);
    await this.page.addStyleTag({ content: '*{caret-animation:manual!important;scroll-behavior:auto!important}' });
    await this.page.clock.pauseAt(await this.page.evaluate(() => Date.now()) + 1000);
    this.time = 0;
    this.isOn = true;
    await this.picture(dir, this.cdp);
    this.loop = this.run(dir, this.cdp).catch((error: unknown) => {
      this.failed = error as Error;
      for (const { go } of this.waiting.splice(0)) go();
    });
  }

  async stop(dir: string, marks: readonly { readonly label: string; readonly t: number }[]): Promise<void> {
    await this.end();
    if (this.failed) throw this.failed;
    await writeFile(join(dir, 'frames.json'), `${JSON.stringify({ schema: 'drive-frames-v1', frames: this.frames, marks }, null, 1)}\n`);
  }

  /** Back to real time. */
  async end(): Promise<void> {
    if (!this.isOn) return;
    this.isOn = false;
    await this.loop;
    for (const { go } of this.waiting.splice(0)) go();
    await this.page.clock.resume();
  }

  private async run(dir: string, cdp: CDPSession): Promise<void> {
    while (this.isOn) {
      for (let waited = 0; waited < THINKING && this.waiting.length === 0 && this.isOn; waited += 5) await real(5);
      await this.page.clock.runFor(Math.round(this.time + STEP) - Math.round(this.time));
      this.time += STEP;
      await this.page.evaluate(advanceAnimations, STEP);
      await this.picture(dir, cdp);
      const due = this.waiting.filter((entry) => entry.due <= this.time + 1);
      this.waiting = this.waiting.filter((entry) => entry.due > this.time + 1);
      for (const { go } of due) go();
      await real(0);
    }
  }

  private async picture(dir: string, cdp: CDPSession): Promise<void> {
    const { data } = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 92, captureBeyondViewport: false, optimizeForSpeed: true });
    const file = `f${this.frames.length.toString().padStart(6, '0')}.jpg`;
    await writeFile(join(dir, file), Buffer.from(data, 'base64'));
    this.frames.push({ file, t: this.time / 1000 });
  }
}

/** Runs in the page. What has just begun is shown from its first moment, however late it is found. */
async function advanceAnimations(ms: number): Promise<void> {
  const settle = (): Promise<void> => new Promise((done) => { const { port1, port2 } = new MessageChannel(); port1.onmessage = () => { done(); }; port2.postMessage(0); });
  await settle();
  for (const animation of document.getAnimations()) {
    if (animation.timeline !== document.timeline || animation.playState === 'finished' || animation.playState === 'idle') continue;
    const own = animation as Animation & { __film?: boolean };
    const at = own.__film ? Number(animation.currentTime) + ms : Math.min(0, Number(animation.currentTime ?? 0));
    if (!own.__film) { own.__film = true; animation.pause(); }
    const end = Number(animation.effect?.getComputedTiming().endTime ?? 0);
    if (at >= end) animation.finish();
    else animation.currentTime = at;
  }
  await settle();
  await settle();
}
