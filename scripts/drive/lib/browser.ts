// The Playwright side of `app:drive`: one Chromium persistent context at a real device scale whose only way
// off this machine is the egress proxy, listeners that record page errors, guards against native dialogs, and a `DrivePage` over it.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { chromium, type BrowserContext, type CDPSession, type Locator, type Page } from '@playwright/test';

import type {} from '@/driver/driverApi';
import { driverAnchorSelector } from '@/driver/driverAnchors';
import type { StoredRunResult } from '../page/storedRuns';
import { headlessLaunchOptions } from '../../headlessBrowser/launchOptions.mjs';
import { egressArgs, startEgressProxy, watchEgress, withoutUrlQueries } from './egress';
import { DriveFaults, answerPickers, applyLimits, probePage, watchAnnouncements, type DriveLimits } from './faults';
import { readNetLog } from './netLog';
import { installDriveCursor } from './pointer';
import type { Box, DriverCalls, DrivePage, ElementName, FrameMark, RunEvents, SeedFile } from './runner';
import type { TimedFrame } from './sheet';

/** The on-device model cache (src/ui/canvas/segmentation-lazy/objectSegmentationRuntime.ts) survives a profile clean. */
export const KEEP_CACHE_PREFIX = 'gimpshop-local-models';
const CLOSE_TIMEOUT_MS = 10_000;

/** Cache Storage names to delete from a reused profile: everything but the local model cache. */
export function cachesToDelete(names: readonly string[]): string[] {
  return names.filter((name) => !name.startsWith(KEEP_CACHE_PREFIX));
}

/** Chromium flags: the device-scale flag is what makes screencast frames 2x (deviceScaleFactor alone stays 1x). */
export function chromiumArgs(o: { width: number; height: number; scale: number }): string[] {
  return [
    `--force-device-scale-factor=${o.scale.toString()}`,
    `--window-size=${o.width.toString()},${(o.height + 90).toString()}`,
    '--hide-scrollbars',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--no-first-run',
    '--no-default-browser-check',
    // Chrome keeps only the last such flag, so Playwright's own network-quieting entries are repeated here.
    '--disable-features=Translate,MediaRouter,OptimizationHints,HttpsUpgrades',
  ];
}

/**
 * Page init script: File System Access pickers cannot be answered by a script, so they reject the way a
 * cancelled picker does, and say so on the console where the CLI records it.
 */
function refuseNativePickers(): void {
  for (const name of ['showDirectoryPicker', 'showOpenFilePicker', 'showSaveFilePicker'] as const) {
    if (!(name in window)) continue;
    Object.defineProperty(window, name, {
      configurable: true,
      value: () => {
        console.info(`[app:drive] native picker refused: ${name}`);
        return Promise.reject(new DOMException('app:drive cannot answer a native picker.', 'AbortError'));
      },
    });
  }
}

export interface DriveBrowserOptions {
  readonly width: number;
  readonly height: number;
  readonly scale: number;
  readonly scheme: 'dark' | 'light';
  readonly profile: string | null;
  readonly cursor: boolean;
  readonly headed: boolean;
  readonly browser: 'chrome' | 'chromium';
  /** Lower size limits served to the page (dev server only). */
  readonly limits?: DriveLimits;
  /** Stops the stand-in engine the take started. */
  readonly stopEngine?: () => Promise<void>;
  /** Reach the app's own address only, and nothing else on this machine. */
  readonly onlyApp?: boolean;
}

export interface DriveBrowser {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly drivePage: DrivePage;
  readonly profileDir: string;
  /** Closes the browser, then adds its net log to `events.egress`: only a finished log is complete. */
  close(): Promise<void>;
}

/** Chrome answers questions about a site's caches only on a page of that site, so an empty one is served in the app's place. */
async function cleanReusedProfile(page: Page, origin: string, log: (line: string) => void): Promise<void> {
  const cdp = await page.context().newCDPSession(page);
  const blank = `${origin}/__drive-clean-profile`;
  try {
    // Before the page opens: a worker left behind would answer for it.
    await cdp.send('Storage.clearDataForOrigin', { origin, storageTypes: 'service_workers' });
    await page.route(blank, (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html>' }));
    await page.goto(blank);
    const names = await page.evaluate(() => caches.keys());
    const doomed = cachesToDelete(names);
    await page.evaluate((list) => Promise.all(list.map((name) => caches.delete(name))), doomed);
    log(`profile cleaned: service workers unregistered, ${doomed.length.toString()} cache(s) deleted, ${(names.length - doomed.length).toString()} kept`);
    await page.goto('about:blank');
  } finally {
    await page.unroute(blank).catch(() => undefined);
    await cdp.detach().catch(() => undefined);
  }
}

function driverCalls(page: Page): DriverCalls {
  type W = Window & { __driveStillUndo?: (() => void) | null };
  return {
    present: () => page.evaluate(() => {
      const driver = window.__gimpshopDriver;
      return driver && typeof driver.version === 'number' ? { version: driver.version, build: driver.build ?? null } : null;
    }),
    ready: (timeoutMs) => page.evaluate((t) => window.__gimpshopDriver!.ready!({ timeoutMs: t }), timeoutMs),
    seedSampleProject: () => page.evaluate(() => window.__gimpshopDriver!.seed!.sampleProject()),
    seedProject: (p) => page.evaluate((arg) => window.__gimpshopDriver!.seed!.project({
      name: arg.name,
      files: arg.files === 'sample' ? 'sample' : arg.files.map((file) => ({ ...file })),
      ...(arg.colorLabel ? { colorLabel: arg.colorLabel as never } : {}),
    }), { name: p.name, files: p.files, colorLabel: p.colorLabel ?? null }),
    seedOpenImage: (file, as) => page.evaluate((arg) => window.__gimpshopDriver!.seed!.openImage({ ...arg.file }, { as: arg.as }), { file, as }),
    goto: (screen, o) => page.evaluate((arg) => window.__gimpshopDriver!.goto!(arg.screen as never, arg.o as never), { screen, o }),
    idle: (o) => page.evaluate(async (arg) => {
      const report = await window.__gimpshopDriver!.idle!(arg);
      return { elapsedMs: report.elapsedMs };
    }, o),
    still: (o) => page.evaluate((arg) => {
      const w = window as W;
      w.__driveStillUndo?.();
      w.__driveStillUndo = window.__gimpshopDriver!.still!(arg);
    }, o),
    unstill: () => page.evaluate(() => {
      const w = window as W;
      w.__driveStillUndo?.();
      w.__driveStillUndo = null;
    }),
    clearToasts: () => page.evaluate(() => window.__gimpshopDriver!.clearToasts!()),
    rect: (anchor) => page.evaluate((id) => {
      const rect = window.__gimpshopDriver!.rect!(id);
      return rect ? { x: rect.x, y: rect.y, width: rect.width, height: rect.height } : null;
    }, anchor),
    photoPoint: (fx, fy) => page.evaluate((arg) => window.__gimpshopDriver!.photoPoint!(arg.fx, arg.fy), { fx, fy }),
    errors: () => page.evaluate(() => [...(window.__gimpshopDriver?.errors?.() ?? [])]),
  };
}

class Screencast {
  private cdp = null as CDPSession | null;
  private frames: { file: string; t: number }[] = [];
  private dir = '';
  private writes: Promise<void>[] = [];

  constructor(private readonly page: Page, private readonly size: { width: number; height: number; scale: number }) {}

  async start(dir: string): Promise<void> {
    if (this.cdp) throw new Error('A recording is already running.');
    await rm(dir, { recursive: true, force: true });
    await mkdir(dir, { recursive: true });
    this.dir = dir;
    this.frames = [];
    this.writes = [];
    const cdp = await this.page.context().newCDPSession(this.page);
    this.cdp = cdp;
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      const file = `f${String(this.frames.length).padStart(6, '0')}.jpg`;
      this.frames.push({ file, t: metadata.timestamp ?? Date.now() / 1000 });
      this.writes.push(writeFile(join(dir, file), Buffer.from(data, 'base64')));
      void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
    });
    await cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 90,
      maxWidth: Math.round(this.size.width * this.size.scale),
      maxHeight: Math.round(this.size.height * this.size.scale),
      everyNthFrame: 1,
    });
  }

  async stop(marks: readonly FrameMark[]): Promise<{ frames: number }> {
    const cdp = this.cdp;
    if (!cdp) return { frames: 0 };
    this.cdp = null;
    await cdp.send('Page.stopScreencast').catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 300));
    await cdp.detach().catch(() => undefined);
    await Promise.all(this.writes);
    const count = this.frames.length;
    await writeFile(join(this.dir, 'frames.json'), `${JSON.stringify({ schema: 'drive-frames-v1', frames: this.frames, marks }, null, 1)}\n`);
    return { frames: count };
  }
}

/** Films the window into memory for one strip; the returned function stops it and gives the frames. */
async function filmFrames(page: Page, size: { width: number; height: number; scale: number }): Promise<() => Promise<TimedFrame[]>> {
  const frames: TimedFrame[] = [];
  const cdp = await page.context().newCDPSession(page);
  const first = new Promise<void>((resolve) => {
    cdp.on('Page.screencastFrame', ({ data, metadata, sessionId }) => {
      frames.push({ data, at: metadata.timestamp === undefined ? Date.now() : metadata.timestamp * 1000 });
      void cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => undefined);
      resolve();
    });
  });
  const view = page.viewportSize() ?? size;
  await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: Math.round(view.width * size.scale), maxHeight: Math.round(view.height * size.scale), everyNthFrame: 1 });
  // The first frame is the state before the movement; without it the strip's first cell would show a later one.
  await Promise.race([first, page.waitForTimeout(2000)]);
  return async () => {
    // Frames arrive a little after they are painted.
    await page.waitForTimeout(250);
    await cdp.send('Page.stopScreencast').catch(() => undefined);
    await cdp.detach().catch(() => undefined);
    return frames.sort((a, b) => a.at - b.at);
  };
}

/** The box a slider's thumb travels in: a bar slider is its own track, a thumb's is the nearest sized ancestor. */
export async function sliderTrackBox(slider: Locator, own: Box): Promise<Box> {
  const track = own.width > 60 ? own : await slider.locator('xpath=ancestor::*[@data-orientation][1]').boundingBox({ timeout: 5000 });
  if (!track) throw new Error('the slider has no track on screen');
  return track;
}

/** Launches the browser. It reaches this machine and `events.egress.allowHosts`, nothing else. */
export async function launchDriveBrowser(o: DriveBrowserOptions, events: RunEvents, origin: string, log: (line: string) => void): Promise<DriveBrowser> {
  const profileDir = o.profile ?? await mkdtemp(join(tmpdir(), 'app-drive-profile-'));
  const fresh = o.profile === null;
  const proxy = await startEgressProxy(events.egress);
  // The log holds full URLs, so it lives in its own folder and is deleted as soon as it is read. A walk keeps none: it grows
  // by some 35 MB a minute, and with one address allowed there is no other host to explain.
  const netLogDir = o.onlyApp ? null : await mkdtemp(join(tmpdir(), 'app-drive-netlog-'));
  const netLogFile = netLogDir === null ? null : join(netLogDir, 'net.json');
  const launch = headlessLaunchOptions({ args: [...chromiumArgs(o), ...egressArgs(proxy.port, o.onlyApp ? new URL(origin).host : undefined), ...(netLogFile === null ? [] : [`--log-net-log=${netLogFile}`])] });
  const context = await chromium.launchPersistentContext(profileDir, {
    ...launch,
    channel: o.browser,
    headless: !o.headed,
    viewport: { width: o.width, height: o.height },
    deviceScaleFactor: o.scale,
    colorScheme: o.scheme,
    ignoreDefaultArgs: ['--enable-automation'],
  }).catch(async (error: unknown) => {
    await proxy.close();
    if (netLogDir !== null) await rm(netLogDir, { recursive: true, force: true }).catch(() => undefined);
    throw error;
  });
  watchEgress(context, events.egress);
  const page = context.pages()[0] ?? await context.newPage();

  page.on('pageerror', (error) => events.pageErrors.push(withoutUrlQueries(error.message.split('\n')[0]!).slice(0, 500)));
  page.on('console', (entry) => {
    const text = entry.text();
    if (text.startsWith('[app:drive] native picker refused')) events.nativeDialogs.push(text.slice('[app:drive] '.length));
    else if (entry.type() === 'error') events.consoleErrors.push(withoutUrlQueries(text).slice(0, 500));
  });
  // Intercepting the chooser keeps the OS file dialog from opening; nothing is chosen.
  page.on('filechooser', (chooser) => events.nativeDialogs.push(`file chooser (${chooser.isMultiple() ? 'multiple' : 'single'}) left unanswered`));
  page.on('dialog', (dialog) => {
    // A leave-page prompt only appears while this script closes its own browser (unsaved work in a
    // throwaway profile); dismissing it would keep the browser open, so it is answered "leave".
    if (dialog.type() === 'beforeunload') {
      void dialog.accept().catch(() => undefined);
      return;
    }
    events.nativeDialogs.push(`${dialog.type()} dismissed: ${dialog.message().slice(0, 160)}`);
    void dialog.dismiss().catch(() => undefined);
  });

  await context.addInitScript(refuseNativePickers);
  await context.addInitScript(watchAnnouncements);
  if (o.limits) await applyLimits(context, o.limits);
  if (o.cursor) await context.addInitScript(installDriveCursor);
  if (!fresh) await cleanReusedProfile(page, origin, log);

  const screencast = new Screencast(page, o);
  const faults = new DriveFaults({ page, stopEngine: o.stopEngine ?? null });
  const locate = (element: ElementName): Locator => (element.testId !== undefined
    ? page.getByTestId(element.testId)
    : page.getByRole(element.role as Parameters<Page['getByRole']>[0], element.name === undefined ? {} : { name: element.name, exact: element.exact ?? true })).locator('visible=true').first();
  const drivePage: DrivePage = {
    mouse: page.mouse,
    driver: driverCalls(page),
    typeChar: (char) => page.keyboard.type(char),
    press: (key) => page.keyboard.press(key),
    elementBox: async (element, timeoutMs, enabled = true) => {
      const locator = locate(element);
      const deadline = Date.now() + timeoutMs;
      try {
        await locator.waitFor({ state: 'visible', timeout: Math.max(1, timeoutMs) });
        // A disabled control (e.g. a button waiting on samples) is never what a step means to press.
        while (enabled && !(await locator.isEnabled())) {
          if (Date.now() >= deadline) return null;
          await page.waitForTimeout(100);
        }
      } catch {
        return null;
      }
      await locator.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
      return locator.boundingBox();
    },
    sliderTrack: async (element) => {
      const slider = locate(element);
      const own = await slider.boundingBox({ timeout: 5000 });
      if (!own) throw new Error('the slider is not on screen');
      const value = await slider.evaluate((node) => {
        const read = (name: string): number => Number(node.getAttribute(`aria-value${name}`));
        return (read('now') - read('min')) / (read('max') - read('min'));
      });
      if (!Number.isFinite(value)) throw new Error('the slider does not say its value and range');
      const box = await sliderTrackBox(slider, own);
      // The app's thumb stays inside its track, so it travels the track less its own drawn width.
      const thumb = await slider.evaluate((node) => node.querySelector<HTMLElement>('[data-slider-dot]')?.offsetWidth ?? 0);
      return { box, value, travel: box.width - thumb };
    },
    revealAnchor: async (anchor) => {
      const selector = driverAnchorSelector(anchor);
      if (selector) await page.locator(selector).first().scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => undefined);
    },
    // As text: vite-node rewrites an `import()` written in this file into a helper the page does not have.
    seedStoredRun: (request, projectId) => page.evaluate<StoredRunResult>(`import('/scripts/drive/page/storedRuns.ts')
        .catch(() => { throw new Error('a stored run needs a dev server: a build serves no /scripts/ page'); })
        .then((seed) => seed.seedStoredRun(${JSON.stringify(request)}, ${JSON.stringify(projectId)}))`),
    answerPickers: (folder, files) => page.evaluate(answerPickers, { folder, files: files.map((file) => ({ name: file.name, bytes: file.bytes })) }),
    setFault: (fault, on) => faults.set(fault, on),
    reload: async (timeoutMs) => {
      await page.reload({ waitUntil: 'domcontentloaded', timeout: timeoutMs });
      await page.waitForFunction(() => window.__gimpshopDriver !== undefined, null, { timeout: timeoutMs });
      await page.evaluate((t) => window.__gimpshopDriver!.ready!({ timeoutMs: t }), timeoutMs);
    },
    probe: () => page.evaluate(probePage),
    setView: async (view) => {
      await page.setViewportSize(view ?? { width: o.width, height: o.height });
      await page.emulateMedia({ colorScheme: view?.scheme ?? o.scheme });
    },
    waitForText: (text, present, timeoutMs) => page.getByText(text).locator('visible=true').first()
      .waitFor({ state: present ? 'visible' : 'hidden', timeout: timeoutMs }).then(() => true, () => false),
    viewport: () => page.viewportSize() ?? { width: o.width, height: o.height },
    windowFacts: () => page.evaluate(() => ({ width: innerWidth, height: innerHeight, scale: devicePixelRatio, theme: document.documentElement.dataset.theme ?? null })),
    screenshot: async (file, clip, scale = 'device') => {
      await page.screenshot({ path: file, scale, animations: 'allow', ...(clip ? { clip: clip as Box } : {}) });
    },
    filmFrames: () => filmFrames(page, o),
    photographSheet: async (file, { html, width }) => {
      const sheetPage = await context.newPage();
      try {
        await sheetPage.setViewportSize({ width, height: 600 });
        await sheetPage.setContent(html, { waitUntil: 'load' });
        await sheetPage.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
        await sheetPage.screenshot({ path: file, fullPage: true });
        return { width, height: await sheetPage.evaluate(() => document.documentElement.scrollHeight) };
      } finally {
        await sheetPage.close();
      }
    },
    gpu: () => page.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const names = gl?.getExtension('WEBGL_debug_renderer_info');
      const name: unknown = gl && names ? gl.getParameter(names.UNMASKED_RENDERER_WEBGL) : null;
      gl?.getExtension('WEBGL_lose_context')?.loseContext();
      return typeof name === 'string' ? name : null;
    }),
    startScreencast: (dir) => screencast.start(dir),
    stopScreencast: (marks) => screencast.stop(marks),
  };

  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await screencast.stop([]).catch(() => undefined);
    const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), CLOSE_TIMEOUT_MS).unref());
    const shut = async (): Promise<'closed'> => {
      const t0 = Date.now();
      for (const open of context.pages()) await open.close({ runBeforeUnload: false }).catch(() => undefined);
      const t1 = Date.now();
      await context.close().catch(() => undefined);
      if (process.env.DRIVE_DEBUG) log(`close: pages ${(t1 - t0).toString()} ms, context ${(Date.now() - t1).toString()} ms`);
      return 'closed';
    };
    const outcome = await Promise.race([shut(), timeout]);
    if (outcome === 'timeout') log(`the browser did not close within ${CLOSE_TIMEOUT_MS.toString()} ms; leaving it to process exit`);
    await proxy.close();
    try {
      if (netLogFile !== null) events.egress.explain(await readNetLog(netLogFile));
    } catch (error) {
      log(`the net log could not be read (${error instanceof Error ? error.message : String(error)}); any host not known to be Chrome's own counts as the app's`);
    }
    if (netLogDir !== null) await rm(netLogDir, { recursive: true, force: true }).catch(() => undefined);
    if (fresh) await rm(profileDir, { recursive: true, force: true }).catch(() => undefined);
  };
  return { context, page, drivePage, profileDir, close };
}

/** Bytes of a seed file as base64 with its type; the name is the file's base name. */
export function seedFileFrom(name: string, bytes: Uint8Array): SeedFile {
  const lower = name.toLowerCase();
  const type = lower.endsWith('.png') ? 'image/png' : lower.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
  return { name, type, bytes: Buffer.from(bytes).toString('base64') };
}
