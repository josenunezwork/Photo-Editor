// The step runner: plays a validated scenario against a `DrivePage`. The page is an interface so the
// runner does not depend on a browser; `browser.ts` provides the Playwright one.
import { join } from 'node:path';

import { EgressLog, type BlockedDetail } from './egress';
import type { DriveFault, ProbeReport } from './faults';
import { Pointer, realClock, type DriveClock, type DriveMouse } from './pointer';
import type { StoredRunRequest, StoredRunResult } from '../page/storedRuns';
import { validateStep, type DragStep, type DriveCut, type DriveScenario, type DriveStep, type DriveStrip, type DriveTarget } from './scenario';
import { pickFrames, stripSheet, type SheetHtml, type TimedFrame } from './sheet';

export const NO_DRIVER_MESSAGE = 'this build has no driver: use --serve dev or a VITE_GIMPSHOP_DRIVER=true build';
export const RUN_SCHEMA = 'drive-run-v1';
/** What a `views` step looks at: the two desktop sizes every screen is judged at, in both themes. */
export const DRIVE_VIEWS = [
  { name: '1440-dark', width: 1440, height: 900, scheme: 'dark' },
  { name: '1440-light', width: 1440, height: 900, scheme: 'light' },
  { name: '1280-light', width: 1280, height: 720, scheme: 'light' },
  { name: '1280-dark', width: 1280, height: 720, scheme: 'dark' },
] as const;
const VIEW_SETTLE_MS = 400;
const DEFAULT_WAIT_MS = 30_000;
const TARGET_WAIT_MS = 10_000;
const POLL_MS = 100;
/** How long a click, hover or key is filmed when the strip does not say. */
const STRIP_MS = 400;
/** Long enough to find a part that is on screen already, short enough not to wait for one the movement brings. */
const PART_BEFORE_MS = 150;

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** An element by test id, or by accessible role and name (exact unless `exact` is false). */
export type ElementName = Pick<DriveTarget, 'testId' | 'role' | 'name' | 'exact'>;

/** The window a picture was taken in, as the page itself reports it. */
export interface WindowFacts {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly theme: string | null;
}

/** One saved picture; `size` is what it covers in CSS pixels. */
export interface DrivePicture {
  readonly file: string;
  readonly size: { readonly width: number; readonly height: number };
  readonly window: WindowFacts;
}

/** A seed file as the driver takes it: base64 bytes, never a path. */
export interface SeedFile {
  readonly name: string;
  readonly type: 'image/png' | 'image/jpeg' | 'image/webp';
  readonly bytes: string;
}

export interface DriverInfo {
  readonly version: number;
  readonly build: unknown;
}

/** The fixed driver calls the runner makes. Each is one method of `window.__gimpshopDriver`; none runs caller code. */
export interface DriverCalls {
  present(): Promise<DriverInfo | null>;
  ready(timeoutMs: number): Promise<unknown>;
  seedSampleProject(): Promise<{ projectId: string }>;
  seedProject(p: { name: string; files: 'sample' | readonly SeedFile[]; colorLabel?: string }): Promise<{ projectId: string }>;
  seedOpenImage(file: SeedFile, as: 'document' | 'layer'): Promise<{ documentId: string }>;
  goto(screen: string, o: { projectId?: string; workspace?: string; ask?: string }): Promise<void>;
  idle(o: { quietMs?: number; timeoutMs?: number; models?: readonly string[] }): Promise<{ elapsedMs: number }>;
  still(o: { caret?: boolean; scrollbars?: boolean }): Promise<void>;
  unstill(): Promise<void>;
  clearToasts(): Promise<void>;
  rect(anchor: string): Promise<Box | null>;
  photoPoint(fx: number, fy: number): Promise<{ x: number; y: number } | null>;
  errors(): Promise<readonly unknown[]>;
}

export interface FrameMark {
  readonly label: string;
  /** Seconds, same clock as the screencast's frame timestamps (wall clock). */
  readonly t: number;
}

export interface DrivePage {
  readonly mouse: DriveMouse;
  readonly driver: DriverCalls;
  typeChar(char: string): Promise<void>;
  press(key: string): Promise<void>;
  /** The first visible (and, unless `enabled` is false, enabled) element of this name, scrolled into view; null after `timeoutMs`. */
  elementBox(element: ElementName, timeoutMs: number, enabled?: boolean): Promise<Box | null>;
  /** A slider's track, where the value stands in its range (0 to 1), and the pixels from one end of the range to the other. */
  sliderTrack(element: ElementName): Promise<{ box: Box; value: number; travel: number }>;
  /** Scrolls the anchor's element into view inside its scroll container, as a person would before clicking it. */
  revealAnchor(anchor: string): Promise<void>;
  /** Stores one automation run in the page (scripts/drive/page/storedRuns.ts); needs a dev server. */
  seedStoredRun(request: StoredRunRequest, projectId: string | null): Promise<StoredRunResult>;
  /** The next folder or file picker answers with these files. */
  answerPickers(folder: string, files: readonly SeedFile[]): Promise<void>;
  setFault(fault: DriveFault, on: boolean): Promise<void>;
  /** Loads the page again and waits for its driver. */
  reload(timeoutMs: number): Promise<void>;
  probe(): Promise<ProbeReport>;
  /** Changes the window size and color scheme under the open page; null puts both back as the run started. */
  setView(view: { readonly width: number; readonly height: number; readonly scheme: 'dark' | 'light' } | null): Promise<void>;
  /** True once this text is on screen (or gone); false after `timeoutMs`. */
  waitForText(text: string, present: boolean, timeoutMs: number): Promise<boolean>;
  viewport(): { width: number; height: number };
  windowFacts(): Promise<WindowFacts>;
  screenshot(file: string, clip: Box | null, scale?: 'device' | 'css'): Promise<void>;
  /** Films the window from now on; the returned function stops and gives the frames, oldest first. */
  filmFrames(): Promise<() => Promise<TimedFrame[]>>;
  /** Photographs HTML in a page of its own. It takes the focus from the app, so only after the last step. */
  photographSheet(file: string, sheet: SheetHtml): Promise<DrivePicture['size']>;
  /** What draws WebGL2 here, as the browser names it; null without WebGL2. */
  gpu(): Promise<string | null>;
  startScreencast(dir: string): Promise<void>;
  stopScreencast(marks: readonly FrameMark[]): Promise<{ frames: number }>;
}

/** What the browser layer saw while the scenario ran. Filled by listeners; read once at the end. */
export interface RunEvents {
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  /** What tried to leave this machine, and the hosts this run may reach. */
  readonly egress: EgressLog;
  /** Native pickers, file choosers and dialogs this script refused or dismissed so the take could not hang. */
  readonly nativeDialogs: string[];
}

/** Fresh events for one run. With no `allowHosts`, nothing may leave this machine. */
export function emptyRunEvents(allowHosts: readonly string[] = []): RunEvents {
  return { pageErrors: [], consoleErrors: [], egress: new EgressLog(allowHosts), nativeDialogs: [] };
}

export interface StepRecord {
  readonly index: number;
  readonly step: DriveStep['step'];
  readonly summary: string;
  readonly startMs: number;
  readonly ms: number;
  readonly ok: boolean;
  readonly error?: string;
}

export interface RunRecord {
  readonly schema: typeof RUN_SCHEMA;
  readonly scenario: string;
  readonly ok: boolean;
  readonly exitCode: 0 | 1 | 2;
  readonly failure: string | null;
  readonly driver: DriverInfo | null;
  readonly steps: readonly StepRecord[];
  readonly idleWaits: readonly { readonly index: number; readonly waitedMs: number }[];
  readonly shots: readonly string[];
  /** The same pictures (all but `failed.png`) with their size and the window they were taken in. */
  readonly pictures: readonly DrivePicture[];
  readonly gpu: string | null;
  /** What each `probe` step read: the messages on screen, where focus was, and what was announced since the last one. */
  readonly probes: readonly (ProbeReport & { readonly name: string })[];
  readonly marks: readonly FrameMark[];
  readonly frames: number;
  readonly allowHosts: readonly string[];
  readonly pageErrors: readonly string[];
  readonly consoleErrors: readonly string[];
  readonly driverErrors: readonly unknown[];
  /** Host + path of each blocked address, never a query string. Any entry fails the run. */
  readonly blockedRequests: readonly string[];
  /** The same addresses with the kind of request and who made it (host + path, or an origin). */
  readonly blockedDetails: readonly BlockedDetail[];
  readonly allowedRequests: readonly string[];
  /** Addresses Chrome itself tried and was refused; these do not fail the run. */
  readonly browserOwnBlocked: readonly string[];
  readonly nativeDialogs: readonly string[];
}

export interface RunContext {
  readonly page: DrivePage;
  readonly events: RunEvents;
  readonly outDir: string;
  /** Runs after the last step and before blocked addresses are judged; `DriveBrowser.close` completes the log here. */
  readonly settle?: (pictures: readonly DrivePicture[]) => Promise<void>;
  /** Plays after the scenario's own steps: an agent's script, whose `play` runs one step as a scenario would. */
  readonly script?: (play: (step: DriveStep) => Promise<void>) => Promise<void>;
  /** Reads a committed sample (`samples/<name>`) as base64. */
  readSample(file: string): Promise<SeedFile>;
  readonly clock?: DriveClock;
  readonly log?: (line: string) => void;
}

function summarize(step: DriveStep): string {
  const { step: kind, ...rest } = step;
  const text = JSON.stringify(rest);
  return text === '{}' ? kind : `${kind} ${text.length > 120 ? `${text.slice(0, 117)}...` : text}`;
}

function union(a: Box | null, b: Box | null): Box | null {
  if (!a || !b) return a ?? b;
  const x = Math.min(a.x, b.x);
  const y = Math.min(a.y, b.y);
  return { x, y, width: Math.max(a.x + a.width, b.x + b.width) - x, height: Math.max(a.y + a.height, b.y + b.height) - y };
}

function message(error: unknown): string {
  return error instanceof Error ? error.message.split('\n')[0]! : String(error);
}

class Run {
  readonly pointer: Pointer;
  readonly clock: DriveClock;
  readonly shots: string[] = [];
  readonly probes: (ProbeReport & { name: string })[] = [];
  readonly marks: FrameMark[] = [];
  readonly idleWaits: { index: number; waitedMs: number }[] = [];
  projectId = null as string | null;
  recording = false;
  frames = 0;
  shotCount = 0;
  readonly pictures: DrivePicture[] = [];
  readonly strips: { file: string; sheet: SheetHtml; window: WindowFacts }[] = [];

  constructor(readonly ctx: RunContext) {
    this.clock = ctx.clock ?? realClock;
    const view = ctx.page.viewport();
    this.pointer = new Pointer(ctx.page.mouse, this.clock, { x: view.width / 2, y: view.height / 2 });
  }

  async waitForAnchor(anchor: string, present: boolean, timeoutMs: number): Promise<Box | null> {
    const deadline = this.clock.now() + timeoutMs;
    for (;;) {
      const box = await this.ctx.page.driver.rect(anchor);
      const found = box !== null && box.width > 0 && box.height > 0;
      if (found === present) return box;
      if (this.clock.now() >= deadline) {
        throw new Error(`anchor "${anchor}" still ${present ? 'absent' : 'present'} after ${timeoutMs.toString()} ms`);
      }
      await this.clock.sleep(POLL_MS);
    }
  }

  async photoPoint(fx: number, fy: number): Promise<{ x: number; y: number }> {
    const point = await this.ctx.page.driver.photoPoint(fx, fy);
    if (!point) throw new Error('no photo is open in the editor (photoPoint is null)');
    return point;
  }

  async elementBox(target: Omit<DriveTarget, 'photo'>, timeoutMs: number, enabled = true): Promise<Box> {
    if (target.anchor !== undefined) {
      await this.waitForAnchor(target.anchor, true, timeoutMs);
      await this.ctx.page.revealAnchor(target.anchor);
      return (await this.waitForAnchor(target.anchor, true, TARGET_WAIT_MS))!;
    }
    const box = await this.ctx.page.elementBox(target, timeoutMs, enabled);
    if (!box) {
      const what = target.testId !== undefined ? `element with test id "${target.testId}"` : target.name === undefined ? target.role! : `${target.role!} named "${target.name}"`;
      throw new Error(`no visible${enabled ? ', enabled' : ''} ${what} within ${timeoutMs.toString()} ms`);
    }
    return box;
  }

  async targetPoint(target: DriveTarget, timeoutMs = TARGET_WAIT_MS, at: readonly [number, number] = [0.5, 0.5]): Promise<{ x: number; y: number }> {
    let point: { x: number; y: number };
    if (target.photo !== undefined) {
      point = await this.photoPoint(target.photo[0], target.photo[1]);
    } else {
      const box = await this.elementBox(target, timeoutMs);
      point = { x: box.x + box.width * at[0], y: box.y + box.height * at[1] };
    }
    const view = this.ctx.page.viewport();
    if (point.x < 0 || point.y < 0 || point.x > view.width || point.y > view.height) {
      throw new Error(`the target is off screen at (${Math.round(point.x).toString()}, ${Math.round(point.y).toString()})`);
    }
    return point;
  }

  async dragPoints(step: DragStep): Promise<{ x: number; y: number }[]> {
    if (step.photo !== undefined) {
      const points = [];
      for (const [fx, fy] of step.photo) points.push(await this.photoPoint(fx, fy));
      return points;
    }
    const from = await this.targetPoint(step, TARGET_WAIT_MS, step.at);
    if (step.to) return [from, await this.targetPoint(step.to, TARGET_WAIT_MS, step.to.at)];
    if (step.by) return [from, { x: from.x + step.by[0], y: from.y + step.by[1] }];
    const { box, value, travel } = await this.ctx.page.sliderTrack(step);
    const own = await this.elementBox(step, TARGET_WAIT_MS);
    // A bar slider is taken at its value, a thumb at its middle. The way to go is counted from there and not from the
    // track's edge: a thumb keeps its distance to the pointer, and near an end it is not drawn over its own value.
    const start = own.width === box.width ? { x: box.x + box.width * value, y: from.y } : from;
    return [start, { x: start.x + (step.slide! - value) * travel, y: start.y }];
  }

  /** The part of the window a picture is cut to, with its margin and inside the window; null for the whole window. */
  async cutBox(cut: DriveCut, timeoutMs = TARGET_WAIT_MS): Promise<Box | null> {
    if (!cut.of) return null;
    const [x, y, width, height] = cut.of.box ?? [];
    return this.withMargin(cut.of.box ? { x: x!, y: y!, width: width!, height: height! } : await this.elementBox(cut.of, timeoutMs, false), cut.margin ?? 0);
  }

  withMargin(box: Box, margin: number): Box {
    const view = this.ctx.page.viewport();
    const left = Math.max(0, Math.floor(box.x - margin));
    const top = Math.max(0, Math.floor(box.y - margin));
    const width = Math.min(view.width, Math.ceil(box.x + box.width + margin)) - left;
    const height = Math.min(view.height, Math.ceil(box.y + box.height + margin)) - top;
    if (width <= 0 || height <= 0) throw new Error('the part to photograph is outside the window');
    return { x: left, y: top, width, height };
  }

  /**
   * Plays one movement and, with a strip, films it. The part is measured before and after, and the strip covers both:
   * a menu is not there before its click, and a dragged panel edge changes its panel.
   */
  async filmed(strip: DriveStrip | undefined, move: () => Promise<{ from: number; to: number }>): Promise<void> {
    if (!strip) {
      await move();
      return;
    }
    const { page } = this.ctx;
    const before = await this.cutBox(strip, PART_BEFORE_MS).catch(() => null);
    const stop = await page.filmFrames();
    let span: { from: number; to: number };
    let frames: TimedFrame[];
    try {
      span = await move();
      await this.clock.sleep(span.to - this.clock.now());
    } finally {
      frames = await stop();
    }
    const window = await page.windowFacts();
    const after = await this.cutBox(strip, before ? PART_BEFORE_MS : TARGET_WAIT_MS).catch((error: unknown) => {
      if (before) return null;
      throw error;
    });
    const box = union(before, after) ?? { x: 0, y: 0, width: window.width, height: window.height };
    const file = this.nextFile(strip.name);
    this.strips.push({ file, sheet: stripSheet(strip.name, pickFrames(frames, span.from, span.to, strip.frames ?? 8), box, window), window });
  }

  async step(step: DriveStep, index: number): Promise<void> {
    const { page } = this.ctx;
    switch (step.step) {
      case 'seed': {
        if (step.seed === 'sampleProject') {
          this.projectId = (await page.driver.seedSampleProject()).projectId;
        } else if (step.seed === 'project') {
          const files = step.files === 'sample' ? 'sample' as const : await Promise.all(step.files.map((file) => this.ctx.readSample(file)));
          this.projectId = (await page.driver.seedProject({ name: step.name, files, ...(step.colorLabel ? { colorLabel: step.colorLabel } : {}) })).projectId;
        } else if (step.seed === 'storedRun') {
          const run = await page.seedStoredRun({ kind: step.kind, ending: step.ending }, this.projectId);
          this.projectId = run.projectId ?? this.projectId;
        } else {
          await page.driver.seedOpenImage(await this.ctx.readSample(step.file), step.as ?? 'document');
        }
        return;
      }
      case 'goto': {
        const usesProject = step.screen === 'project' || (step.screen === 'editor' && step.openPhoto === true);
        if (usesProject && this.projectId === null && step.screen === 'editor') throw new Error('openPhoto needs a seeded project first');
        await page.driver.goto(step.screen, {
          ...(usesProject && this.projectId !== null ? { projectId: this.projectId } : {}),
          ...(step.workspace ? { workspace: step.workspace } : {}),
          ...(step.ask ? { ask: step.ask } : {}),
        });
        return;
      }
      case 'idle': {
        const report = await page.driver.idle({
          ...(step.quietMs !== undefined ? { quietMs: step.quietMs } : {}),
          ...(step.timeoutMs !== undefined ? { timeoutMs: step.timeoutMs } : {}),
          ...(step.models ? { models: step.models } : {}),
        });
        this.idleWaits.push({ index, waitedMs: Math.round(report.elapsedMs) });
        return;
      }
      case 'still':
        if (step.off) await page.driver.unstill();
        else await page.driver.still({ ...(step.caret !== undefined ? { caret: step.caret } : {}), ...(step.scrollbars !== undefined ? { scrollbars: step.scrollbars } : {}) });
        return;
      case 'clearToasts':
        await page.driver.clearToasts();
        return;
      case 'click': {
        const point = await this.targetPoint(step, step.timeoutMs);
        if (step.strip) await this.pointer.to(point.x, point.y, step.ms ?? 600);
        await this.filmed(step.strip, async () => {
          await this.pointer.click(point.x, point.y, { ...(step.strip ? { ms: 0 } : step.ms !== undefined ? { ms: step.ms } : {}), ...(step.double ? { double: true } : {}) });
          return { from: this.pointer.pressedAt, to: this.pointer.pressedAt + (step.strip?.ms ?? STRIP_MS) };
        });
        return;
      }
      case 'clickAgain':
        await this.pointer.press();
        return;
      case 'hover': {
        const point = await this.targetPoint(step, step.timeoutMs);
        await this.filmed(step.strip, async () => {
          await this.pointer.to(point.x, point.y, step.ms ?? 600);
          const from = this.clock.now();
          return { from, to: from + (step.strip?.ms ?? STRIP_MS) };
        });
        return;
      }
      case 'type':
        for (const char of step.text) {
          await page.typeChar(char);
          await this.clock.sleep(step.perCharMs ?? 60);
        }
        return;
      case 'key':
        await this.filmed(step.strip, async () => {
          const from = this.clock.now();
          await page.press(step.key);
          return { from, to: from + (step.strip?.ms ?? STRIP_MS) };
        });
        return;
      case 'drag': {
        const points = await this.dragPoints(step);
        if (step.strip) {
          // At rest on the control before the film starts, so the first frame is not one of the way there.
          await this.pointer.to(points[0]!.x, points[0]!.y);
          await this.clock.sleep(150);
        }
        await this.filmed(step.strip, async () => {
          await this.pointer.drag(points, step.ms ?? 900, step.steps);
          return { from: this.pointer.pressedAt, to: this.pointer.releasedAt + (step.strip?.ms ?? 0) };
        });
        return;
      }
      case 'folder':
        await page.answerPickers(step.name, await Promise.all(step.files.map((file) => this.ctx.readSample(file))));
        return;
      case 'fault':
        await page.setFault(step.fault, step.off !== true);
        return;
      case 'reload':
        await page.reload(DEFAULT_WAIT_MS * 4);
        return;
      case 'probe':
        this.probes.push({ name: step.name, ...await page.probe() });
        return;
      case 'views':
        try {
          for (const view of DRIVE_VIEWS.filter((entry) => step.only?.includes(entry.name) ?? true)) {
            await page.setView(view);
            await this.clock.sleep(VIEW_SETTLE_MS);
            this.probes.push({ name: `${step.name}-${view.name}`, ...await page.probe() });
            await this.shoot(`${step.name}-${view.name}`, await this.cutBox(step));
          }
        } finally {
          await page.setView(null);
        }
        return;
      case 'wait':
        if (step.text !== undefined) {
          const timeoutMs = step.timeoutMs ?? DEFAULT_WAIT_MS;
          if (!await page.waitForText(step.text, step.state !== 'absent', timeoutMs)) {
            throw new Error(`the text "${step.text}" is still ${step.state === 'absent' ? 'on screen' : 'not on screen'} after ${timeoutMs.toString()} ms`);
          }
          return;
        }
        await this.waitForAnchor(step.anchor!, step.state !== 'absent', step.timeoutMs ?? DEFAULT_WAIT_MS);
        return;
      case 'shot': {
        const anchorBox = step.anchor !== undefined ? await this.waitForAnchor(step.anchor, true, TARGET_WAIT_MS) : null;
        const clip = anchorBox && step.margin !== undefined ? this.withMargin(anchorBox, step.margin) : anchorBox ?? await this.cutBox(step);
        await this.shoot(step.name, clip, step.scale);
        return;
      }
      case 'record':
        if (step.action === 'start') {
          await page.startScreencast(join(this.ctx.outDir, 'frames'));
          this.recording = true;
        } else {
          await this.stopRecording();
        }
        return;
      case 'mark':
        this.marks.push({ label: step.label, t: this.clock.now() / 1000 });
        return;
      case 'pause':
        await this.clock.sleep(step.ms);
        return;
    }
  }

  nextFile(name: string): string {
    this.shotCount += 1;
    return `${String(this.shotCount).padStart(2, '0')}-${name}.png`;
  }

  async shoot(name: string, clip: Box | null, scale?: 1 | 2): Promise<void> {
    const window = await this.ctx.page.windowFacts();
    if (scale === 2 && window.scale !== 2) throw new Error(`a picture at scale 2 needs a run at --scale 2 (this one is at ${window.scale.toString()})`);
    const file = this.nextFile(name);
    await this.ctx.page.screenshot(join(this.ctx.outDir, file), clip, scale === 1 ? 'css' : 'device');
    this.shots.push(file);
    this.pictures.push({ file, size: { width: clip?.width ?? window.width, height: clip?.height ?? window.height }, window: scale === 1 ? { ...window, scale } : window });
  }

  /** The strips as pictures. Last, because the page that lays them out takes the focus from the app. */
  async photographStrips(): Promise<void> {
    for (const { file, sheet, window } of this.strips) {
      this.pictures.push({ file, size: await this.ctx.page.photographSheet(join(this.ctx.outDir, file), sheet), window });
      this.shots.push(file);
    }
  }

  async stopRecording(): Promise<void> {
    if (!this.recording) return;
    this.recording = false;
    this.frames += (await this.ctx.page.stopScreencast(this.marks)).frames;
  }
}

/**
 * Plays `scenario`. Never throws for a step failure: the record says what failed and the exit code is
 * 2 when the app has no driver, 1 when a step failed, the page threw, or the app tried to reach a
 * host outside this machine that the run does not allow, else 0.
 */
export async function runScenario(scenario: DriveScenario, ctx: RunContext): Promise<RunRecord> {
  const run = new Run(ctx);
  const log = ctx.log ?? (() => undefined);
  const steps: StepRecord[] = [];
  const t0 = run.clock.now();
  let failure = null as string | null;
  let exitCode: 0 | 1 | 2 = 0;

  const driver = await ctx.page.driver.present().catch(() => null);
  if (!driver) {
    failure = NO_DRIVER_MESSAGE;
    exitCode = 2;
  } else {
    try {
      await ctx.page.driver.ready(DEFAULT_WAIT_MS);
    } catch (error) {
      failure = `the driver did not report ready: ${message(error)}`;
      exitCode = 1;
    }
  }

  const play = async (step: DriveStep): Promise<void> => {
    if (failure !== null) throw new Error(failure);
    const index = steps.length;
    const start = run.clock.now();
    const summary = summarize(step);
    log(`[${index.toString().padStart(2, '0')}] ${summary}`);
    try {
      await run.step(step, index);
      steps.push({ index, step: step.step, summary, startMs: start - t0, ms: run.clock.now() - start, ok: true });
    } catch (error) {
      const text = message(error);
      steps.push({ index, step: step.step, summary, startMs: start - t0, ms: run.clock.now() - start, ok: false, error: text });
      failure = `step ${index.toString()} (${step.step}) failed: ${text}`;
      exitCode = 1;
      try {
        await ctx.page.screenshot(join(ctx.outDir, 'failed.png'), null);
        run.shots.push('failed.png');
      } catch {
        // Best effort: the page may be gone.
      }
      throw error;
    }
  };
  if (exitCode === 0) {
    try {
      for (const step of scenario.steps) await play(step);
      await ctx.script?.((step) => play(validateStep(step, `step ${steps.length.toString()}`)));
    } catch (error) {
      failure ??= `the script stopped: ${message(error)}`;
      exitCode = 1;
    }
  }
  const gpu = driver ? await ctx.page.gpu().catch(() => null) : null;
  try {
    await run.stopRecording();
  } catch (error) {
    if (exitCode === 0) {
      failure = `stopping the recording failed: ${message(error)}`;
      exitCode = 1;
    }
  }

  const driverErrors = driver ? await ctx.page.driver.errors().catch(() => []) : [];
  const events = ctx.events;
  if (exitCode === 0 && events.pageErrors.length > 0) {
    failure = `the page threw ${events.pageErrors.length.toString()} error(s): ${events.pageErrors[0]!}`;
    exitCode = 1;
  }
  // Copied first: closing the page can add errors that are not the take's.
  const seen = { pageErrors: [...events.pageErrors], consoleErrors: [...events.consoleErrors], nativeDialogs: [...events.nativeDialogs] };
  try {
    await run.photographStrips();
  } catch (error) {
    failure ??= `a strip could not be photographed: ${message(error)}`;
    exitCode = exitCode === 0 ? 1 : exitCode;
  }
  await ctx.settle?.(run.pictures);
  const blockedRequests = events.egress.blocked();
  if (exitCode === 0 && blockedRequests.length > 0) {
    failure = `blocked ${blockedRequests.length.toString()} address(es) outside this machine (first: ${blockedRequests[0]!}); a host the take needs goes in the scenario's "allowHosts" or --allow-host`;
    exitCode = 1;
  }
  return {
    schema: RUN_SCHEMA,
    scenario: scenario.name,
    ok: exitCode === 0,
    exitCode,
    failure,
    driver,
    steps,
    idleWaits: run.idleWaits,
    shots: run.shots,
    pictures: run.pictures,
    gpu,
    probes: run.probes,
    marks: run.marks,
    frames: run.frames,
    allowHosts: events.egress.allowHosts,
    pageErrors: seen.pageErrors,
    consoleErrors: seen.consoleErrors,
    driverErrors,
    blockedRequests,
    blockedDetails: events.egress.blockedDetails(),
    allowedRequests: events.egress.allowed(),
    browserOwnBlocked: events.egress.browserOwn(),
    nativeDialogs: seen.nativeDialogs,
  };
}
