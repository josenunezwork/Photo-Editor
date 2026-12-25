// One browser that walks: opens the app on a fresh project of three photos, plays steps, and looks after each one.
import { execFile } from 'node:child_process';
import { rm } from 'node:fs/promises';

import type { Page } from '@playwright/test';

import { launchDriveBrowser, type DriveBrowser } from '../lib/browser';
import { Pointer } from '../lib/pointer';
import { emptyRunEvents, type RunEvents } from '../lib/runner';
import type { WalkReading } from '../page/walkProbe';
import { faultsBetween, signatureOf, type Fault } from './faults';
import { perform, returnToPhoto, settleDialog, type Hand, type Performed } from './perform';
import type { WalkStep } from './steps';

export interface WalkSetting {
  readonly url: string;
  readonly width: number;
  readonly height: number;
  readonly scheme: 'dark' | 'light';
  /** Two photos of 24 MP and one small one, in place of three of 1.6 to 3 MP. */
  readonly big: boolean;
}

export interface PlayedStep {
  readonly step: WalkStep;
  readonly skipped: string | null;
  readonly first: string | null;
  readonly ms: number;
  readonly stoodStillMs: number;
}

export interface Broken {
  readonly fault: Fault;
  /** How many of the played steps lead up to it. */
  readonly after: number;
}

/** A page that answers nothing at all is given up after this long. */
const GIVE_UP_MS = 30_000;
const UNDO_CHECK_MS = 40_000;
const CHANGE_WITHIN_MS = 20_000;
/** A check or a start does many things, each with a limit of its own; this one keeps a night from hanging on a page that answers none. */
const GIVE_UP_CHECK_MS = 240_000;
const SMALL = [[1600, 1200], [1200, 1600], [2400, 1350]] as const;
const BIG = [[6000, 4000], [4000, 6000], [1600, 1200]] as const;

/** Keeps the real clipboard out of it: the page gets one of its own. */
function standInClipboard(): void {
  let items: unknown[] = [];
  let text = '';
  const own = {
    read: () => Promise.resolve(items),
    readText: () => Promise.resolve(text),
    write: (next: unknown[]) => { items = [...next]; return Promise.resolve(); },
    writeText: (next: string) => { text = next; return Promise.resolve(); },
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  };
  Object.defineProperty(Navigator.prototype, 'clipboard', { configurable: true, get: () => own });
  Document.prototype.execCommand = () => false;
}

/** Ends what is left of the browser on this profile; the folder's own random name is in no other program's command line. */
async function endBrowserOn(profile: string): Promise<void> {
  const list = await new Promise<string>((resolve) => { execFile('pgrep', ['-f', `user-data-dir=${profile}`], (_, out) => resolve(out)); });
  for (const pid of list.split('\n').map(Number).filter((entry) => entry > 1 && entry !== process.pid)) {
    try {
      process.kill(pid, 'SIGKILL');
    } catch {
      // Gone by itself.
    }
  }
}

async function within<T>(work: Promise<T>, what: string, atMostMs = GIVE_UP_MS): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([work, new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error(`no answer: ${what}`)), atMostMs); })]);
  } finally {
    clearTimeout(timer);
  }
}

export class Walker {
  readonly events: RunEvents = emptyRunEvents();
  readonly played: PlayedStep[] = [];
  /** The last few looks at the window, oldest first. */
  readonly pictures: { readonly after: number; readonly jpeg: Buffer }[] = [];
  /** The profile folder of the browser that is open: what a run that dies leaves behind. */
  get profileDir(): string | null {
    return this.browser?.profileDir ?? null;
  }

  /** What a check could not do; not a fault. */
  readonly notes: string[] = [];
  private browser: DriveBrowser | null = null;
  private hand: Hand | null = null;
  private last: WalkReading | null = null;
  private filled: string | null = null;
  private photos: readonly { name: string; type: string; bytes: string }[] = [];
  private projectId = '';
  private gone = false;
  /** Plays without the pictures that only a walk needs. */
  private quick = false;

  constructor(readonly setting: WalkSetting, private readonly log: (line: string) => void = () => undefined) {}

  private get page(): Page {
    return this.hand!.page;
  }

  private async open(): Promise<void> {
    this.gone = false;
    this.browser = await launchDriveBrowser({ ...this.setting, scale: 1, profile: null, cursor: false, headed: false, browser: 'chrome', onlyApp: true }, this.events, new URL(this.setting.url).origin, this.log);
    const { page, context } = this.browser;
    this.hand = { page, pointer: new Pointer(page.mouse) };
    page.setDefaultTimeout(8000);
    page.on('crash', () => { this.gone = true; });
    page.on('close', () => { this.gone = true; });
    // A link that opens a page of its own leaves the walk; the network guard has already kept it from loading.
    context.on('page', (other) => { if (other !== page) void other.close().catch(() => undefined); });
    await context.addInitScript(standInClipboard);
  }

  async close(): Promise<void> {
    // A photo with unsaved work holds a closing page for ten seconds; leaving it first does not.
    if (!this.gone) await this.hand?.page.goto('about:blank', { timeout: 5000 }).catch(() => undefined);
    if (this.browser) {
      const { profileDir } = this.browser;
      await this.browser.close().catch(() => undefined);
      await endBrowserOn(profileDir);
      await rm(profileDir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined);
    }
    this.browser = null;
    this.hand = null;
  }

  /** The app as a new person finds it, with a project of three photos open in three tabs. */
  async start(): Promise<void> {
    try {
      await within(this.arrange(), 'starting the app', GIVE_UP_CHECK_MS);
    } catch (error) {
      // The next start takes a new browser.
      if (String(error).includes('no answer')) this.gone = true;
      throw error;
    }
  }

  private async arrange(): Promise<void> {
    if (this.gone || this.browser === null) {
      await this.close();
      await this.open();
    }
    const { page } = this;
    this.played.length = 0;
    this.pictures.length = 0;
    this.filled = null;
    await page.goto('about:blank');
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Storage.clearDataForOrigin', { origin: new URL(this.setting.url).origin, storageTypes: 'all' });
    await cdp.detach();
    await page.setViewportSize({ width: this.setting.width, height: this.setting.height });
    await page.emulateMedia({ colorScheme: this.setting.scheme });
    await page.goto(this.setting.url, { waitUntil: 'domcontentloaded', timeout: 120_000 });
    await this.arrive();
    if (this.photos.length === 0) this.photos = await page.evaluate((sizes) => window.__gimpshopWalk!.drawPhotos(sizes), this.setting.big ? BIG : SMALL);
    this.projectId = await page.evaluate(async (files) => (await window.__gimpshopDriver!.seed!.project({ name: 'Walk', files: files as never })).projectId, this.photos);
    await this.openPhotos(null);
    this.events.consoleErrors.length = 0;
    this.last = await this.read();
  }

  /** Waits for the app after a load and reads in the walk's own page module. */
  private async arrive(): Promise<void> {
    await this.page.waitForFunction(() => window.__gimpshopDriver !== undefined, null, { timeout: 90_000 });
    await this.page.evaluate(() => window.__gimpshopDriver!.ready!({ timeoutMs: 60_000 }));
    // As text: vite-node rewrites an `import()` written in this file into a helper the page does not have.
    await this.page.evaluate(`import('/scripts/drive/page/walkProbe.ts').then(() => undefined)`);
  }

  /** Every photo of the project in a tab, `front` last so that it is the one on screen. */
  private async openPhotos(front: string | null): Promise<void> {
    await this.page.evaluate(async ({ projectId, front: last }) => {
      const all = window.__gimpshopWalk!.projectPhotos(projectId);
      const first = last ?? all[0]!;
      for (const documentId of [...all.filter((id) => id !== first), first]) await window.__gimpshopDriver!.goto!('editor', { projectId, documentId, workspace: 'pro', ask: 'closed' });
    }, { projectId: this.projectId, front });
    await this.settle(8000);
  }

  private read(): Promise<WalkReading> {
    return within(this.page.evaluate(() => window.__gimpshopWalk!.read()), 'reading the page');
  }

  private async settle(atMostMs: number): Promise<void> {
    await within(this.page.evaluate((timeoutMs) => window.__gimpshopDriver!.idle!({ quietMs: 120, timeoutMs }).then(() => undefined, () => undefined), atMostMs), 'waiting for the page to settle');
  }

  /**
   * Plays one step and looks, unless `next` follows at once. Returns what broke; an empty list is a good step.
   * It never throws for the app's own failures: a page that went away is one of the faults.
   */
  async play(step: WalkStep, next: WalkStep | null): Promise<Broken[]> {
    const start = Date.now();
    let done: Performed = { step, skipped: null, first: null };
    let found: Fault[] = [];
    try {
      // The last photo was closed, or a double click on a tile did not open it: a person opens a photo and goes on.
      const last = this.last!;
      if ((last.hub || last.photo === null) && step.hurry !== true) {
        await settleDialog(this.hand!, 0);
        const now = await this.read();
        if (now.photo === null) await within(this.openPhotos(null), 'opening the photos again');
        else if (now.hub) await this.page.evaluate(() => window.__gimpshopDriver!.goto!('editor'));
        this.last = { ...await this.read(), errors: last.errors };
      }
      if (step.do === 'checkUndo') found = await within(this.checkUndo(), 'comparing Undo and Redo', GIVE_UP_CHECK_MS);
      else if (step.do === 'checkSaved') found = await within(this.checkSaved(), 'comparing the saved photo', GIVE_UP_CHECK_MS);
      else done = await within(perform(this.hand!, step), `the step ${step.do}`);
      if (done.ignored !== undefined) found.push({ kind: 'ignored', message: done.ignored, place: step.do });
      // What a check or an ignored click shows is gone once the walk looks and goes on.
      if (found.length > 0) await this.keepPicture();
      if (next?.hurry !== true) found.push(...await within(this.look(done.step), 'looking at the photo', 90_000));
    } catch (error) {
      // The walk's own mistake, never a finding.
      if (/__gimpshopWalk[.\w]* is not|SyntaxError|ReferenceError/u.test(String(error))) throw error;
      const words = error instanceof Error ? error.message.split('\n')[0]! : String(error);
      if (this.gone || /crashed|has been closed|Target closed/iu.test(words)) found.push({ kind: 'crashed', message: 'The page went away', place: step.do });
      else if (words.startsWith('no answer')) {
        this.gone = true;
        found.push({ kind: 'crashed', message: 'The page stopped answering', place: step.do });
      } else if (/Execution context was destroyed|reading '\w+'/u.test(words)) found.push({ kind: 'crashed', message: 'The page loaded itself again', place: step.do });
      else done = { ...done, skipped: words.slice(0, 160) };
    }
    this.played.push({ step: done.step, skipped: done.skipped, first: done.first, ms: Date.now() - start, stoodStillMs: this.last?.stoodStillMs ?? 0 });
    return found.map((fault) => ({ fault, after: this.played.length }));
  }

  private async look(step: WalkStep): Promise<Fault[]> {
    await this.settle(1200);
    const before = this.last!;
    let now = await this.read();
    this.last = now;
    const consoleError = this.events.consoleErrors.at(-1) ?? null;
    const faults = faultsBetween(before, now, step, consoleError);
    if (!this.quick && now.stopped === null && now.photo !== null && !now.hub && !now.busy) faults.push(...await this.lookAtPhoto(now));
    if (now.failures.length > 0) {
      await this.page.evaluate(() => window.__gimpshopDriver!.clearToasts!());
      now = { ...now, failures: [] };
      this.last = now;
    }
    if (faults.length > 0 || this.played.length % 3 === 0) await this.keepPicture();
    return faults;
  }

  private async keepPicture(): Promise<void> {
    if (this.quick || this.pictures.at(-1)?.after === this.played.length + 1) return;
    const jpeg = await this.page.screenshot({ type: 'jpeg', quality: 60, scale: 'css', timeout: 8000 }).catch(() => null);
    if (jpeg) this.pictures.push({ after: this.played.length + 1, jpeg });
    if (this.pictures.length > 4) this.pictures.shift();
  }

  /** An empty picture is a fault only when the document says that nothing changed. */
  private async lookAtPhoto(now: WalkReading): Promise<Fault[]> {
    const { state } = now.photo!;
    const draw = () => this.page.evaluate(() => window.__gimpshopWalk!.picture('now'));
    let drawn = await draw();
    if (drawn && !drawn.filled && this.filled === state) {
      await this.page.waitForTimeout(800);
      drawn = await draw();
      if (drawn && !drawn.filled) return [{ kind: 'empty', message: 'The photo drew nothing although no step had changed it', place: 'document' }];
    }
    if (drawn?.filled) this.filled = state;
    if (drawn?.varied && now.dialog === null && this.played.length % 3 === 0 && await this.windowIsFlat()) {
      await this.page.waitForTimeout(800);
      if (await this.windowIsFlat()) return [{ kind: 'empty', message: 'The window shows no photo although the document has one', place: 'window' }];
    }
    return [];
  }

  /** The photo's place in the window is one flat colour or a plain pattern: such a picture packs to almost nothing. */
  private async windowIsFlat(): Promise<boolean> {
    const stage = await this.page.evaluate(() => window.__gimpshopWalk!.stage());
    if (!stage?.whole || stage.width * stage.height < 20_000) return false;
    const { x, y, width, height } = stage;
    const png = await this.page.screenshot({ type: 'png', scale: 'css', clip: { x, y, width, height }, timeout: 8000 }).catch(() => null);
    return png !== null && png.length < width * height / 100;
  }

  /** Nothing open, nothing half done, the keyboard on the photo; otherwise what is in the way. */
  private async calm(): Promise<string | null> {
    await settleDialog(this.hand!, 0);
    if (!await returnToPhoto(this.hand!)) return 'no photo was on screen';
    await this.page.keyboard.press('Escape');
    await this.page.keyboard.press('Escape');
    await this.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await this.settle(6000);
    const open = (await this.read()).dialog;
    return open === null ? null : `“${open}” stayed open`;
  }

  /** A change of photo or a save still under way is waited for, as a person does; one that never ends is a fault. */
  private async stillChanging(): Promise<Fault[] | null> {
    const deadline = Date.now() + CHANGE_WITHIN_MS;
    while ((await this.read()).busy) {
      if (Date.now() > deadline) return [{ kind: 'ignored', message: `A change of photo or a save was still under way after ${(CHANGE_WITHIN_MS / 1000).toString()} s, and nothing said why`, place: 'switch' }];
      await this.page.waitForTimeout(100);
    }
    return null;
  }

  /** Presses Undo or Redo and waits for History to move; the new number of steps to undo, or null when a second press did nothing either. */
  private async travel(way: 'undo' | 'redo', from: number): Promise<number | null> {
    for (let press = 1; press <= 2; press += 1) {
      await this.page.keyboard.press(way === 'undo' ? 'Meta+z' : 'Shift+Meta+z');
      const deadline = Date.now() + 5000;
      while (Date.now() < deadline) {
        const now = await this.page.evaluate(() => window.__gimpshopWalk!.history().length);
        if (now !== from) return now;
        await this.page.waitForTimeout(8);
      }
      if (press === 1) this.note(`${way === 'undo' ? 'Undo' : 'Redo'} needed a second press`);
    }
    return null;
  }

  /** What differs at this step of History, in words, once a slow redraw is ruled out; null when nothing does. */
  private async confirmDifference(at: number, top: number): Promise<string | null> {
    const { page } = this;
    const undone = `undo-${at.toString()}`;
    const compare = async (): Promise<string | null> => {
      const found = await page.evaluate((name) => window.__gimpshopWalk!.difference(name, 'redo', 4), undone);
      if (found === null) return 'the photo has another shape';
      return found.pixels > 2 ? `${(found.share * 100).toFixed(2)}% of the picture differs, by up to ${found.largest.toString()} of 255` : null;
    };
    const again = async (key: string): Promise<void> => {
      await this.settle(3000);
      await page.waitForTimeout(600);
      await page.evaluate((name) => window.__gimpshopWalk!.steadyPicture(name), key);
    };
    if (await compare() === null) return null;
    await again('redo');
    if (await compare() === null) return null;
    // The picture taken on the way back may be the early one: go one step on, come back by Undo and take it again.
    if (at < top && await this.travel('redo', at) !== null && await this.travel('undo', at + 1) !== null) await again(undone);
    return compare();
  }

  private async checkUndo(): Promise<Fault[]> {
    const inTheWay = await this.calm();
    if (inTheWay !== null) return this.note(`Undo was not checked: ${inTheWay}`);
    const stuck = await this.stillChanging();
    if (stuck !== null) return stuck;
    const photo = (await this.read()).photo!;
    const found = await this.compareUndo();
    const now = (await this.read()).photo;
    // A switch asked for just before can arrive late: two photos were compared, which says nothing about Undo.
    if (found.length > 0 && now?.id !== photo.id) return this.note('Undo was not checked: another photo came to the front meanwhile');
    return found;
  }

  private async compareUndo(): Promise<Fault[]> {
    const { page } = this;
    const deadline = Date.now() + UNDO_CHECK_MS;
    let at = (await this.read()).undo;
    while ((await this.read()).redo > 0) {
      const next = await this.travel('redo', at);
      if (next === null) return this.note('Undo was not checked: Redo stood still before it');
      at = next;
    }
    const steps = await page.evaluate(() => window.__gimpshopWalk!.history());
    const seen = new Map<number, true>();
    const take = async (key: string): Promise<boolean> => await page.evaluate((name) => window.__gimpshopWalk!.steadyPicture(name), key) !== null;
    const top = at;
    if (await take(`undo-${at.toString()}`)) seen.set(at, true);
    while (at > 0 && Date.now() < deadline - UNDO_CHECK_MS / 2) {
      const next = await this.travel('undo', at);
      if (next === null) return [{ kind: 'undo', message: `Undo does nothing at “${steps[at - 1] ?? ''}”, with ${at.toString()} step(s) left`, place: (steps[at - 1] ?? '').replace(/[“"].*[”"]/u, '…') }];
      at = next;
      if (await take(`undo-${at.toString()}`)) seen.set(at, true);
    }
    for (;;) {
      if (seen.has(at) && await take('redo')) {
        const difference = await this.confirmDifference(at, top);
        if (difference !== null) return [{ kind: 'undo', message: `After Undo and Redo, the step “${steps[at - 1] ?? 'Open'}” looks different: ${difference}`, place: (steps[at - 1] ?? 'Open').replace(/[“"].*[”"]/u, '…') }];
      }
      if (at >= top) break;
      const next = await this.travel('redo', at);
      if (next === null) return [{ kind: 'undo', message: `Redo stopped before “${steps[at] ?? ''}” although it was undone a moment ago`, place: (steps[at] ?? '').replace(/[“"].*[”"]/u, '…') }];
      at = next;
    }
    const after = await page.evaluate(() => window.__gimpshopWalk!.history());
    await page.evaluate(() => window.__gimpshopWalk!.forgetPictures());
    return after.join('\n') === steps.join('\n') ? [] : [{ kind: 'undo', message: 'After Undo and Redo, History lists other steps', place: '' }];
  }

  private async checkSaved(): Promise<Fault[]> {
    const inTheWay = await this.calm();
    if (inTheWay !== null) return this.note(`Saving was not checked: ${inTheWay}`);
    const stuck = await this.stillChanging();
    if (stuck !== null) return stuck;
    const { page } = this;
    const own = await page.evaluate((id) => window.__gimpshopWalk!.projectPhoto(id), this.projectId);
    if (own === null) return this.note('Saving was not checked: the open photo belongs to no project');
    await page.keyboard.press('Meta+s');
    const deadline = Date.now() + 25_000;
    while (!await page.evaluate(() => window.__gimpshopWalk!.isSaved())) {
      const now = await this.read();
      if (now.failures.length > 0) return [];
      if (now.dialog !== null) return this.note(`Saving was not checked: it asked “${now.dialog}”`);
      if (Date.now() > deadline) return [{ kind: 'ignored', message: 'Save neither finished nor said why within 25 s', place: 'save' }];
      await page.waitForTimeout(150);
    }
    const layers = await page.evaluate(() => window.__gimpshopWalk!.layers());
    const kept = await page.evaluate(async () => (await window.__gimpshopWalk!.steadyPicture('saved') ? window.__gimpshopWalk!.exportPicture('saved') : null));
    await page.reload({ waitUntil: 'domcontentloaded', timeout: 60_000 });
    await this.arrive();
    await settleDialog(this.hand!, 0);
    await this.openPhotos(own);
    this.filled = null;
    this.last = { ...await this.read(), stoodStillMs: 0 };
    const back = await page.evaluate(() => window.__gimpshopWalk!.layers());
    if (back.join('\n') !== layers.join('\n')) {
      const index = Math.max(0, layers.findIndex((layer, number) => layer !== back[number]));
      return [{ kind: 'saved', message: `The layers came back different: “${layers[index] ?? '(none)'}” is now “${back[index] ?? '(none)'}”`, place: 'layers' }];
    }
    if (kept === null) return this.note('The saved picture was not compared: the photo could not be drawn');
    const difference = await page.evaluate(async (picture) => {
      window.__gimpshopWalk!.importPicture('saved', picture);
      return await window.__gimpshopWalk!.steadyPicture('back') ? { found: window.__gimpshopWalk!.difference('saved', 'back', 12) } : null;
    }, kept);
    if (difference === null) return this.note('The saved picture was not compared: the opened photo could not be drawn');
    // A project keeps 8 bits a channel, so a strong adjustment may turn a few pixels; a changed picture is more than that.
    if (difference.found !== null && difference.found.share < 0.002) return [];
    return [{ kind: 'saved', message: difference.found === null ? 'The photo came back in another shape' : `${(difference.found.share * 100).toFixed(1)}% of the picture came back different, by up to ${difference.found.largest.toString()} of 255`, place: 'picture' }];
  }

  private note(words: string): Fault[] {
    this.notes.push(words);
    return [];
  }

  /** True when these steps, on a fresh app, break in the same way. */
  async breaks(steps: readonly WalkStep[], signature: string): Promise<boolean> {
    await this.start();
    this.quick = !signature.startsWith('empty');
    try {
      for (const [index, step] of steps.entries()) {
        const broken = await this.play(step, steps[index + 1] ?? null);
        if (broken.some(({ fault }) => signatureOf(fault) === signature)) return true;
        if (this.isOver) return false;
      }
      return false;
    } finally {
      this.quick = false;
    }
  }

  /** No use going on: the editor stopped or the page is gone. */
  get isOver(): boolean {
    return this.gone || this.last === null || this.last.stopped !== null;
  }
}
