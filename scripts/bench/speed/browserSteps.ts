// Browser half of the speed bench: one fresh Chromium context per run drives the shared preview through
// cold start, folder import, first thumbnail, open, Auto Levels and batch export. Start events are the
// trigger's own DOM event timeStamp; end events are recorded in the page (see docs/agents/speed-benchmark.md).
import { readFile } from 'node:fs/promises';

import type { Browser, BrowserContext, CDPSession, Page } from '@playwright/test';

import { ADR0162_PROFILE, BENCH_VIEWPORT, BROWSER_STEPS, isLoopbackHost, type CpuProfile, type InputPhoto, type SpeedStep, type ThrottleProfile } from './core';

/** A frame counts as settled when no canvas draw follows it for this long. */
export const SETTLE_QUIET_MS = 500;
const STEP_TIMEOUT_MS = 180_000;
const PROJECT_NAME = 'Speed bench';

export interface BrowserRunOptions {
  readonly url: string;
  readonly inputs: readonly InputPhoto[];
  readonly profile: ThrottleProfile;
  /** When set, record a CPU profile of this step's start→end window. */
  readonly cpuProfileStep?: SpeedStep | null;
  /** Steps the caller wants; the pass stops after the last of them (earlier steps still run as setup). */
  readonly steps?: readonly SpeedStep[];
}

export interface BrowserRunResult {
  readonly seconds: Partial<Record<SpeedStep, number>>;
  readonly nonLoopbackRequests: readonly string[];
  readonly cpuProfile: CpuProfile | null;
}

interface PageMarks {
  hubFrame?: number;
  armed: { name: string; type: string } | null;
  triggers: Record<string, number>;
  ends: Record<string, number>;
  draws: number;
  lastDrawFrame: number;
  expected: number;
  exportError?: string;
  /** Set by the Ask pass: every workspace draw with the frame that showed it. */
  drawLog?: { draw: number; frame: number; width: number; height: number }[];
}

export type MarkWindow = Window & { __speedbench?: PageMarks };

/** Installed before any app script. Pure DOM; the strings it matches are the app's own visible labels. */
export function installPageInstrumentation(): void {
  const w = window as MarkWindow;
  const marks: PageMarks = { armed: null, triggers: {}, ends: {}, draws: 0, lastDrawFrame: 0, expected: 0 };
  w.__speedbench = marks;

  // 1. Usable Hub, as scripts/check-startup-timing.ts defines it: #project-hub with an enabled start button,
  //    stamped in the next animation frame.
  const checkHub = (): void => {
    if (marks.hubFrame !== undefined) return;
    const hub = document.getElementById('project-hub');
    const start = hub ? Array.from(hub.querySelectorAll('button')).find(button => !button.disabled
      && /Open the layered sample document|Choose Photo/i.test(`${button.textContent ?? ''} ${button.getAttribute('aria-label') ?? ''}`)) : null;
    if (hub && start) requestAnimationFrame(() => { marks.hubFrame ??= performance.now(); });
  };
  const observer = new MutationObserver(checkHub);
  window.addEventListener('DOMContentLoaded', () => {
    checkHub();
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true });
  });
  const poll = setInterval(() => {
    checkHub();
    if (marks.hubFrame !== undefined) {
      clearInterval(poll);
      observer.disconnect();
    }
  }, 10);

  // 2. Start events: the first armed event of the armed type, by its own timeStamp (same clock as performance.now).
  for (const type of ['click', 'dblclick']) {
    document.addEventListener(type, event => {
      const armed = marks.armed;
      if (!armed || armed.type !== event.type) return;
      marks.triggers[armed.name] = event.timeStamp;
      marks.armed = null;
    }, true);
  }

  // 3. Canvas draws inside the editor workspace (rulers and small canvases excluded). The frame after the last
  //    draw is when the result is on screen.
  let framePending = false;
  let unframed: { frame: number }[] = [];
  const noteDraw = (canvas: unknown): void => {
    if (!(canvas instanceof HTMLCanvasElement) || canvas.width < 200 || canvas.height < 200 || !canvas.closest('#canvas-workspace')) return;
    marks.draws += 1;
    if (marks.drawLog) {
      const entry = { draw: performance.now(), frame: 0, width: canvas.width, height: canvas.height };
      marks.drawLog.push(entry);
      unframed.push(entry);
    }
    if (framePending) return;
    framePending = true;
    requestAnimationFrame(() => {
      framePending = false;
      marks.lastDrawFrame = performance.now();
      for (const entry of unframed) entry.frame = marks.lastDrawFrame;
      unframed = [];
    });
  };
  for (const proto of [WebGL2RenderingContext.prototype, WebGLRenderingContext.prototype] as unknown as Record<string, unknown>[]) {
    for (const name of ['drawArrays', 'drawElements', 'drawArraysInstanced', 'drawElementsInstanced', 'drawRangeElements']) {
      const original = proto[name];
      if (typeof original !== 'function') continue;
      proto[name] = function (this: WebGLRenderingContext, ...args: unknown[]) {
        noteDraw(this.canvas);
        return (original as (...a: unknown[]) => unknown).apply(this, args);
      };
    }
  }
}

/** Untimed: write the inputs into OPFS and answer the app's folder pickers with those real directory handles. */
async function stageInputs(page: Page, inputs: readonly InputPhoto[]): Promise<void> {
  const payload: [string, string][] = [];
  for (const input of inputs) payload.push([input.stagedName, (await readFile(input.path)).toString('base64')]);
  await page.evaluate(async (items) => {
    const root = await navigator.storage.getDirectory();
    const inputDir = await root.getDirectoryHandle('speedbench-input', { create: true });
    const outputDir = await root.getDirectoryHandle('speedbench-output', { create: true });
    for (const [name, base64] of items) {
      const bytes = Uint8Array.from(atob(base64), char => char.charCodeAt(0));
      const fileHandle = await inputDir.getFileHandle(name, { create: true });
      if (typeof fileHandle.createWritable !== 'function') throw new Error('This Chromium has no OPFS createWritable.');
      const writable = await fileHandle.createWritable();
      await writable.write(bytes);
      await writable.close();
    }
    const picker = async (options?: { mode?: string }): Promise<FileSystemDirectoryHandle> => (options?.mode === 'readwrite' ? outputDir : inputDir);
    Object.defineProperty(window, 'showDirectoryPicker', { configurable: true, writable: true, value: picker });
    const marks = (window as MarkWindow).__speedbench!;
    marks.expected = items.length;
  }, payload);
}

export async function arm(page: Page, name: string, type: 'click' | 'dblclick'): Promise<void> {
  await page.evaluate(([n, t]) => { (window as MarkWindow).__speedbench!.armed = { name: n!, type: t! }; }, [name, type]);
}

export async function trigger(page: Page, name: string): Promise<number> {
  const value = await page.evaluate(n => (window as MarkWindow).__speedbench!.triggers[n], name);
  if (value === undefined) throw new Error(`The ${name} start event was not seen.`);
  return value;
}

/** In-page frame loop: stamps `ends[name]` in the first animation frame where `predicate` holds. */
async function startFrameWatch(page: Page, name: string, predicate: 'tiles' | 'thumbnail'): Promise<void> {
  await page.evaluate(([n, kind]) => {
    const marks = (window as MarkWindow).__speedbench!;
    const done = (): boolean => {
      if (kind === 'tiles') return document.querySelectorAll('[data-project-doc-tile]').length >= marks.expected;
      return Array.from(document.querySelectorAll<HTMLImageElement>('img[data-project-doc-thumbnail]')).some(img => img.complete && img.naturalWidth > 0);
    };
    const frame = (): void => {
      if (done()) marks.ends[n!] = performance.now();
      else requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }, [name, predicate]);
}

/** In-page poll of the OPFS export folder: stamps `ends[name]` when every expected file has committed bytes. */
async function startExportWatch(page: Page, name: string): Promise<void> {
  await page.evaluate(n => {
    const marks = (window as MarkWindow).__speedbench!;
    const committed = new Set<string>();
    const tick = async (): Promise<void> => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('speedbench-output');
      for await (const [entryName, handle] of (dir as unknown as { entries(): AsyncIterable<[string, FileSystemHandle]> }).entries()) {
        if (committed.has(entryName) || handle.kind !== 'file' || !/\.(?:jpe?g|png|webp)$/iu.test(entryName)) continue;
        if ((await (handle as FileSystemFileHandle).getFile()).size > 0) committed.add(entryName);
      }
      if (committed.size >= marks.expected) marks.ends[n] = performance.now();
      else setTimeout(() => void tick().catch(error => { marks.exportError = String(error); }), 20);
    };
    void tick().catch(error => { marks.exportError = String(error); });
  }, name);
}

async function waitForEnd(page: Page, name: string): Promise<number> {
  const handle = await page.waitForFunction(n => {
    const marks = (window as MarkWindow).__speedbench!;
    if (marks.exportError) throw new Error(marks.exportError);
    return marks.ends[n] ?? false;
  }, name, { timeout: STEP_TIMEOUT_MS, polling: 50 });
  return (await handle.jsonValue()) as number;
}

/** Waits until a workspace canvas draw after `since` is followed by SETTLE_QUIET_MS without draws. */
async function waitForSettledFrame(page: Page, since: number): Promise<number> {
  const handle = await page.waitForFunction(([after, quiet]) => {
    const marks = (window as MarkWindow).__speedbench!;
    return marks.lastDrawFrame > after! && performance.now() - marks.lastDrawFrame >= quiet! ? marks.lastDrawFrame : false;
  }, [since, SETTLE_QUIET_MS], { timeout: STEP_TIMEOUT_MS, polling: 50 });
  return (await handle.jsonValue()) as number;
}

export async function startProfiler(cdp: CDPSession): Promise<void> {
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
  await cdp.send('Profiler.start');
}

export async function stopProfiler(cdp: CDPSession): Promise<CpuProfile> {
  const { profile } = await cdp.send('Profiler.stop');
  return profile as unknown as CpuProfile;
}

/** One measured pass over every browser step, in a fresh context. */
export async function runBrowserPass(browser: Browser, options: BrowserRunOptions): Promise<BrowserRunResult> {
  const context: BrowserContext = await browser.newContext({ viewport: BENCH_VIEWPORT });
  const nonLoopback: string[] = [];
  context.on('request', request => {
    try {
      const url = new URL(request.url());
      if (/^(?:https?|wss?):$/u.test(url.protocol) && !isLoopbackHost(url.hostname)) nonLoopback.push(url.host);
    } catch {
      // data:, blob: and similar never leave the machine
    }
  });
  try {
    await context.addInitScript(installPageInstrumentation);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    if (options.profile === 'adr0162') {
      await cdp.send('Network.enable');
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: ADR0162_PROFILE.cpuRate });
      await cdp.send('Network.emulateNetworkConditions', ADR0162_PROFILE.network);
    }
    const seconds: Partial<Record<SpeedStep, number>> = {};
    let cpuProfile = null as CpuProfile | null;
    const profiling = (step: SpeedStep): boolean => options.cpuProfileStep === step;
    const wanted = options.steps ?? BROWSER_STEPS;
    const done = (step: SpeedStep): boolean => !BROWSER_STEPS.slice(BROWSER_STEPS.indexOf(step) + 1).some(later => wanted.includes(later) || options.cpuProfileStep === later);
    const result = (): BrowserRunResult => ({ seconds, nonLoopbackRequests: nonLoopback, cpuProfile });

    // 1. Cold start: navigation (time origin) → usable Hub frame.
    if (profiling('cold-start')) await startProfiler(cdp);
    await page.goto(options.url, { waitUntil: 'load', timeout: STEP_TIMEOUT_MS });
    const hub = await page.waitForFunction(() => (window as MarkWindow).__speedbench?.hubFrame ?? false, null, { timeout: STEP_TIMEOUT_MS, polling: 20 });
    seconds['cold-start'] = ((await hub.jsonValue()) as number) / 1000;
    if (profiling('cold-start')) cpuProfile = await stopProfiler(cdp);
    if (done('cold-start')) return result();

    // Untimed setup: an empty project, inputs staged in OPFS.
    await page.getByRole('button', { name: 'New Project…', exact: true }).click();
    await page.getByPlaceholder('Name this project').fill(PROJECT_NAME);
    await page.getByRole('button', { name: 'Create Project', exact: true }).click();
    const addFolder = page.getByRole('button', { name: 'Add Folder…', exact: true });
    await addFolder.waitFor({ timeout: STEP_TIMEOUT_MS });
    await stageInputs(page, options.inputs);

    // 2 + 3. Folder import: Add Folder… click → every photo listed / first thumbnail painted.
    await arm(page, 'import', 'click');
    await startFrameWatch(page, 'import-folder', 'tiles');
    await startFrameWatch(page, 'first-thumbnail', 'thumbnail');
    if (profiling('import-folder') || profiling('first-thumbnail')) await startProfiler(cdp);
    await addFolder.click();
    const importStart = await trigger(page, 'import');
    const listed = await waitForEnd(page, 'import-folder');
    const thumb = await waitForEnd(page, 'first-thumbnail');
    if (profiling('import-folder') || profiling('first-thumbnail')) cpuProfile = await stopProfiler(cdp);
    seconds['import-folder'] = (listed - importStart) / 1000;
    seconds['first-thumbnail'] = (thumb - importStart) / 1000;
    if (done('first-thumbnail')) return result();

    // 4. Open the first input: thumbnail double-click → first settled canvas frame.
    const photoTitle = options.inputs[0]!.stagedName.replace(/\.[^.]+$/u, '');
    const opener = page.locator('[data-project-photo-target]').and(page.getByRole('button', { name: photoTitle })).first();
    await opener.waitFor({ timeout: STEP_TIMEOUT_MS });
    await arm(page, 'open', 'dblclick');
    if (profiling('open-photo')) await startProfiler(cdp);
    await opener.dblclick();
    const openStart = await trigger(page, 'open');
    const opened = await waitForSettledFrame(page, openStart);
    if (profiling('open-photo')) cpuProfile = await stopProfiler(cdp);
    seconds['open-photo'] = (opened - openStart) / 1000;
    if (done('open-photo')) return result();

    // 5. Image > Auto Levels (a non-destructive Levels node from the photo's histogram): click → settled frame.
    await page.getByRole('menuitem', { name: 'Image', exact: true }).or(page.getByRole('button', { name: 'Image', exact: true })).first().click();
    const autoLevels = page.getByRole('menuitem', { name: 'Auto Levels' }).first();
    await autoLevels.waitFor({ timeout: STEP_TIMEOUT_MS });
    await arm(page, 'edit', 'click');
    if (profiling('apply-edit')) await startProfiler(cdp);
    await autoLevels.click();
    const editStart = await trigger(page, 'edit');
    const edited = await waitForSettledFrame(page, editStart);
    if (profiling('apply-edit')) cpuProfile = await stopProfiler(cdp);
    seconds['apply-edit'] = (edited - editStart) / 1000;
    if (done('apply-edit')) return result();

    // 6. Export Photos… with the defaults a fresh device gets (JPEG, full size, 90%), Save N Photos to Folder…
    //    click → the last file committed in the chosen folder.
    await page.getByText(PROJECT_NAME, { exact: true }).first().click();
    await page.getByRole('button', { name: 'Export Photos…', exact: true }).click();
    const save = page.getByRole('button', { name: `Save ${options.inputs.length.toString()} Photos to Folder…`, exact: true });
    await save.waitFor({ timeout: STEP_TIMEOUT_MS });
    await arm(page, 'export', 'click');
    await startExportWatch(page, 'export-batch');
    if (profiling('export-batch')) await startProfiler(cdp);
    await save.click();
    const exportStart = await trigger(page, 'export');
    const exported = await waitForEnd(page, 'export-batch');
    if (profiling('export-batch')) cpuProfile = await stopProfiler(cdp);
    seconds['export-batch'] = (exported - exportStart) / 1000;

    return result();
  } finally {
    await context.close();
  }
}
