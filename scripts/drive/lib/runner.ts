// The step runner: plays a validated scenario against a `DrivePage`. The page is an interface so the
// runner is tested without a browser (runner.test.ts); `browser.ts` provides the Playwright one.
import { join } from 'node:path';

import { EgressLog, type BlockedDetail } from './egress';
import type { DriveFault, ProbeReport } from './faults';
import { Pointer, realClock, type DriveClock, type DriveMouse } from './pointer';
import type { StoredRunRequest, StoredRunResult } from '../page/storedRuns';
import type { DriveScenario, DriveStep, DriveTarget } from './scenario';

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

export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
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
  /** The first visible, enabled element with this accessible role and name (exact unless `exact` is false), scrolled into view; null after `timeoutMs`. */
  roleBox(role: string, name: string, timeoutMs: number, exact?: boolean): Promise<Box | null>;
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
  screenshot(file: string, clip: Box | null): Promise<void>;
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
  readonly settle?: () => Promise<void>;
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

function center(box: Box): { x: number; y: number } {
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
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

  async targetPoint(target: DriveTarget, timeoutMs = TARGET_WAIT_MS): Promise<{ x: number; y: number }> {
    let point: { x: number; y: number };
    if (target.anchor !== undefined) {
      await this.waitForAnchor(target.anchor, true, timeoutMs);
      await this.ctx.page.revealAnchor(target.anchor);
      point = center((await this.waitForAnchor(target.anchor, true, TARGET_WAIT_MS))!);
    } else if (target.photo !== undefined) {
      point = await this.photoPoint(target.photo[0], target.photo[1]);
    } else {
      const box = await this.ctx.page.roleBox(target.role!, target.name!, timeoutMs, target.exact ?? true);
      if (!box) throw new Error(`no visible, enabled ${target.role!} named "${target.name!}" within ${timeoutMs.toString()} ms`);
      point = center(box);
    }
    const view = this.ctx.page.viewport();
    if (point.x < 0 || point.y < 0 || point.x > view.width || point.y > view.height) {
      throw new Error(`the target is off screen at (${Math.round(point.x).toString()}, ${Math.round(point.y).toString()})`);
    }
    return point;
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
        await this.pointer.click(point.x, point.y, { ...(step.ms !== undefined ? { ms: step.ms } : {}), ...(step.double ? { double: true } : {}) });
        return;
      }
      case 'clickAgain':
        await this.pointer.press();
        return;
      case 'hover': {
        const point = await this.targetPoint(step, step.timeoutMs);
        await this.pointer.to(point.x, point.y, step.ms ?? 600);
        return;
      }
      case 'type':
        for (const char of step.text) {
          await page.typeChar(char);
          await this.clock.sleep(step.perCharMs ?? 60);
        }
        return;
      case 'key':
        await page.press(step.key);
        return;
      case 'drag': {
        const points = [];
        for (const [fx, fy] of step.photo) points.push(await this.photoPoint(fx, fy));
        await this.pointer.drag(points, step.ms ?? 900);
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
          for (const view of DRIVE_VIEWS) {
            await page.setView(view);
            await this.clock.sleep(VIEW_SETTLE_MS);
            this.probes.push({ name: `${step.name}-${view.name}`, ...await page.probe() });
            await this.shoot(`${step.name}-${view.name}`, null);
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
        const clip = step.anchor !== undefined ? await this.waitForAnchor(step.anchor, true, TARGET_WAIT_MS) : null;
        await this.shoot(step.name, clip);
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

  async shoot(name: string, clip: Box | null): Promise<void> {
    this.shotCount += 1;
    const file = `${String(this.shotCount).padStart(2, '0')}-${name}.png`;
    await this.ctx.page.screenshot(join(this.ctx.outDir, file), clip);
    this.shots.push(file);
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

  if (exitCode === 0) {
    for (const [index, step] of scenario.steps.entries()) {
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
        break;
      }
    }
  }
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
  await ctx.settle?.();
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
