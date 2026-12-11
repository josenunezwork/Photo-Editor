// Ask half of the speed bench: send a fixed request on a synthetic photo and time the click to the first draft
// painted on the canvas, against a replay engine the bench starts itself on loopback. The replay answers every
// model turn from a fixture at once and spends nothing, so the number is the editor and worker cost of an Ask
// send, never end-to-end Ask latency. Stage marks: docs/agents/speed-benchmark.md.
import { request as httpRequest } from 'node:http';
import { loadavg } from 'node:os';

import type { Browser, BrowserContext, Page, Request } from '@playwright/test';

import { createGeneralImageReplayService } from '../../generalImageWorker/replayService';
import { arm, installPageInstrumentation, startProfiler, stopProfiler, trigger, type MarkWindow } from './browserSteps';
import {
  ADR0162_PROFILE, ASK_PHOTO_NAME, ASK_REQUEST, BENCH_VIEWPORT, askStages, isLoopbackHost, syntheticPhotoPng,
  type AskMarks, type AskRun, type CpuProfile, type ThrottleProfile,
} from './core';

const STEP_TIMEOUT_MS = 180_000;
/** The run ends once a draft is drawn and no engine turn is open or has ended within this long. */
const TURN_QUIET_MS = 1500;

export interface ReplayEngine {
  readonly port: number;
  readonly origin: string;
  close(): Promise<void>;
}

/**
 * Starts the replay engine on the port the app calls. Listening fails if anything (a real engine included) holds
 * the port, so the bench can only ever reach its own replay. Reads no credentials and makes no provider request.
 */
export async function startReplayEngine(port: number, appUrl: string): Promise<ReplayEngine> {
  const origin = new URL(appUrl).origin;
  const service = createGeneralImageReplayService({ port, origin });
  try {
    await service.listen();
  } catch (error) {
    const code = (error as { code?: unknown }).code;
    throw new Error(code === 'EADDRINUSE'
      ? `Port ${port.toString()} is in use (an engine may be running there); the Ask step only runs against its own replay engine. Stop it or build the app with another VITE_GENERAL_IMAGE_WORKER_PORT and pass --engine-port.`
      : `The replay engine could not listen on 127.0.0.1:${port.toString()}.`, { cause: error });
  }
  return { port, origin, close: () => service.close() };
}

function loopbackCall(port: number, origin: string, method: 'GET' | 'POST', path: string, body?: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = httpRequest({ host: '127.0.0.1', port, method, path, headers: { host: `127.0.0.1:${port.toString()}`, origin, ...(body ? { 'content-type': 'application/json' } : {}) } }, response => {
      let text = '';
      response.setEncoding('utf8').on('data', (chunk: string) => { text += chunk; }).on('end', () => {
        try {
          resolve(JSON.parse(text) as unknown);
        } catch (error) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/** Pairs as the real engine's link does: discover, connect, and hand the page `#engine=<token>`. The token stays in memory. */
async function pairingToken(engine: ReplayEngine): Promise<string> {
  const discovered = await loopbackCall(engine.port, engine.origin, 'GET', '/v1/discover') as { challenge?: unknown };
  if (typeof discovered.challenge !== 'string') throw new Error('The replay engine gave no pairing challenge.');
  const connected = await loopbackCall(engine.port, engine.origin, 'POST', '/v1/connect', JSON.stringify({ challenge: discovered.challenge })) as { token?: unknown };
  if (typeof connected.token !== 'string' || !/^[a-f0-9]{64}$/u.test(connected.token)) throw new Error('The replay engine refused to pair.');
  return connected.token;
}

/** Untimed: write the synthetic photo into OPFS and answer the app's open-file picker with it. */
async function stageSyntheticPhoto(page: Page): Promise<void> {
  await page.evaluate(async ([name, base64]) => {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(name!, { create: true });
    if (typeof handle.createWritable !== 'function') throw new Error('This Chromium has no OPFS createWritable.');
    const writable = await handle.createWritable();
    await writable.write(Uint8Array.from(atob(base64!), char => char.charCodeAt(0)));
    await writable.close();
    Object.defineProperty(window, 'showOpenFilePicker', { configurable: true, writable: true, value: async () => [handle] });
  }, [ASK_PHOTO_NAME, syntheticPhotoPng().toString('base64')]);
}

export interface AskRunOptions {
  readonly url: string;
  readonly engine: ReplayEngine;
  readonly profile: ThrottleProfile;
  readonly cpuProfile?: boolean;
}

export interface AskRunResult {
  readonly run: AskRun;
  readonly nonLoopbackRequests: readonly string[];
  readonly cpuProfile: CpuProfile | null;
}

/** One measured Ask send in a fresh context. */
export async function runAskPass(browser: Browser, options: AskRunOptions): Promise<AskRunResult> {
  const context: BrowserContext = await browser.newContext({ viewport: BENCH_VIEWPORT });
  const nonLoopback: string[] = [];
  const enginePrefix = `http://127.0.0.1:${options.engine.port.toString()}/v1/turn`;
  // Wall-clock (epoch ms) turn timings from the browser's own network stack; mapped to the page clock below.
  const turns: { start: number; end: number | null }[] = [];
  const pending = new Map<Request, { start: number; end: number | null }>();
  context.on('request', request => {
    try {
      const url = new URL(request.url());
      if (/^(?:https?|wss?):$/u.test(url.protocol) && !isLoopbackHost(url.hostname)) nonLoopback.push(url.host);
    } catch {
      // data:, blob: and similar never leave the machine
    }
    if (request.method() === 'POST' && request.url().startsWith(enginePrefix)) {
      const turn = { start: Date.now(), end: null as number | null };
      turns.push(turn);
      pending.set(request, turn);
    }
  });
  const settle = (request: Request): void => {
    const turn = pending.get(request);
    if (!turn) return;
    pending.delete(request);
    const timing = request.timing();
    // timing.startTime is the request's wall-clock start; responseEnd is relative to it (-1 when unknown).
    if (timing.startTime > 0) turn.start = timing.startTime;
    turn.end = timing.responseEnd >= 0 && timing.startTime > 0 ? timing.startTime + timing.responseEnd : Date.now();
  };
  context.on('requestfinished', settle);
  context.on('requestfailed', settle);
  try {
    await context.addInitScript(installPageInstrumentation);
    const page = await context.newPage();
    const cdp = await context.newCDPSession(page);
    if (options.profile === 'adr0162') {
      await cdp.send('Network.enable');
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: ADR0162_PROFILE.cpuRate });
      await cdp.send('Network.emulateNetworkConditions', ADR0162_PROFILE.network);
    }

    // Untimed setup: arrive by the engine link (Ask opens, paired), open the synthetic photo, type the request.
    await page.goto(`${options.url}#engine=${await pairingToken(options.engine)}`, { waitUntil: 'load', timeout: STEP_TIMEOUT_MS });
    await stageSyntheticPhoto(page);
    await page.getByRole('button', { name: /^(?:Open File|Open Photo…)$/u }).first().click({ timeout: STEP_TIMEOUT_MS });
    await page.getByRole('button', { name: 'Close photo-ask', exact: true }).waitFor({ timeout: STEP_TIMEOUT_MS });
    // Keep the pointer off the starting-point tiles: a hovered tile previews its look on the canvas.
    await page.mouse.move(2, BENCH_VIEWPORT.height - 2);
    const composer = page.getByPlaceholder('What would you like to change?');
    await composer.waitFor({ timeout: STEP_TIMEOUT_MS });
    // The box can remount while the photo settles; type again until the words stay.
    for (let attempt = 0; attempt < 10 && (await composer.inputValue().catch(() => '')) !== ASK_REQUEST; attempt += 1) {
      await composer.fill(ASK_REQUEST);
      await page.waitForTimeout(500);
    }
    // Enter on words the device cannot serve hands them to the engine: Ask pairs with the offered engine and shows
    // what leaves the device, with "Send with photo".
    await composer.press('Enter');
    const send = page.getByRole('button', { name: 'Send with photo', exact: true });
    try {
      await send.waitFor({ timeout: 60_000 });
    } catch (error) {
      throw new Error('Ask did not offer to send to the engine. The app at --url must be an agentic build (`npm run dev:engine`) calling --engine-port (VITE_GENERAL_IMAGE_WORKER_PORT); the shared preview has no engine.', { cause: error });
    }
    await page.evaluate(() => { (window as MarkWindow).__speedbench!.drawLog = []; });
    const turnsBefore = turns.length;

    // Timed: Send with photo click -> first draft painted.
    await arm(page, 'ask', 'click');
    let cpuProfile = null as CpuProfile | null;
    if (options.cpuProfile) await startProfiler(cdp);
    await send.click();
    const sendAt = await trigger(page, 'ask');
    const deadline = Date.now() + STEP_TIMEOUT_MS;
    let marks = null as AskMarks | null;
    const timeOrigin = await page.evaluate(() => performance.timeOrigin);
    for (;;) {
      if (Date.now() > deadline) throw new Error('No Ask draft was painted within 180 s.');
      await page.waitForTimeout(100);
      const mine = turns.slice(turnsBefore);
      if (mine.length === 0 || mine.some(turn => turn.end === null)) continue;
      const plannerEnd = Math.min(...mine.map(turn => turn.end!)) - timeOrigin;
      const lastWall = Math.max(...mine.map(turn => turn.end!));
      const draws = await page.evaluate(() => (window as MarkWindow).__speedbench!.drawLog!.filter(entry => entry.frame > 0));
      if (!draws.some(draw => draw.draw > plannerEnd) || Date.now() - lastWall < TURN_QUIET_MS) continue;
      marks = { send: sendAt, turns: mine.map(turn => ({ start: turn.start - timeOrigin, end: turn.end! - timeOrigin })), draws };
      break;
    }
    if (options.cpuProfile) cpuProfile = await stopProfiler(cdp);
    return { run: askStages(marks, loadavg()[0] ?? 0), nonLoopbackRequests: nonLoopback, cpuProfile };
  } finally {
    await context.close();
  }
}
