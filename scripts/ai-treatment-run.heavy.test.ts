import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PNG } from 'pngjs';

import { annotateVisionContext, installRunnerPageTrustGuard, launchRunnerBrowser, runAiTreatmentRunner, startViteOnPort } from './ai-treatment-run';

/**
 * Pairs a runner exit code with the reason the runner itself recorded.
 *
 * `runCanary`/`runApprovedRollout` catch every failure, record it in the run's
 * `report.json` as `failure.message`, and return 1. Asserting the bare exit code
 * therefore reduces a browser timeout, a dead dev server and a genuine
 * regression to the same opaque "expected 1 to be 0". This carries the recorded
 * reason into the assertion so contention names itself, while the exit code
 * stays an asserted property in its own right.
 */
function runnerOutcome(outputRoot: string, code: number): { code: number; failureMessage: string | null } {
  try {
    const runDirectory = join(outputRoot, readdirSync(outputRoot)[0]!);
    const report = JSON.parse(readFileSync(join(runDirectory, 'report.json'), 'utf8')) as { failure?: { message?: unknown } };
    const message = report.failure?.message;
    return { code, failureMessage: typeof message === 'string' ? message : null };
  } catch (error) {
    // No report at all is itself the diagnosis: the runner failed before it
    // could create a run directory.
    return { code, failureMessage: 'no report.json was written: ' + (error instanceof Error ? error.message : 'unknown') };
  }
}

const temporaryDirectories: string[] = [];
afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) rmSync(directory, { force: true, recursive: true });
});

/** Expands `#rgb` or `#rrggbb` into the three 8-bit channels a fixture needs. */
function fixtureChannels(color: string): [number, number, number] {
  const hex = color.startsWith('#') ? color.slice(1) : color;
  const full = hex.length === 3 ? hex.replace(/./g, (digit) => digit + digit) : hex;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error('A #rgb or #rrggbb fixture colour is required: ' + color);
  return [
    Number.parseInt(full.slice(0, 2), 16),
    Number.parseInt(full.slice(2, 4), 16),
    Number.parseInt(full.slice(4, 6), 16),
  ];
}

/**
 * Fixture swatches are encoded in-process with pngjs rather than through a real
 * browser canvas. These are opaque 1x1 PNGs — nothing about them needs a render
 * engine, so the Chromium launch this used to do per fixture bought only
 * wall-clock. `tests/unit/agent-run-live-fixtures.ts` already builds its fixtures
 * this way. The live-browser test further down still drives a real Chromium,
 * because there the browser *is* the thing under test.
 */
function png(directory: string, name: string, color = '#000'): string {
  const path = join(directory, name);
  const image = new PNG({ width: 1, height: 1 });
  const [red, green, blue] = fixtureChannels(color);
  image.data[0] = red;
  image.data[1] = green;
  image.data[2] = blue;
  image.data[3] = 255;
  writeFileSync(path, PNG.sync.write(image));
  return path;
}

async function unusedLoopbackPort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, rejectListen) => {
    server.once('error', rejectListen);
    server.listen(0, '127.0.0.1', () => resolveListen());
  });
  const address = server.address();
  await new Promise<void>((resolveClose, rejectClose) => {
    server.close((error) => error ? rejectClose(error) : resolveClose());
  });
  if (!address || typeof address === 'string') throw new Error('Expected a loopback port.');
  return address.port;
}

describe('AI treatment external runner guards', () => {

  it('runs a mock canary and two-target zero-provider rollout with bounded pages and privacy-safe reports', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-treatment-e2e-'));
    temporaryDirectories.push(directory);
    const targetOne = png(directory, 'client-secret-one.png', '#123456');
    const targetTwo = png(directory, 'client-secret-two.png', '#abcdef');
    const targetThree = png(directory, 'client-secret-three.png', '#fedcba');
    const vite = await startViteOnPort(await unusedLoopbackPort());
    try {
      const canaryOutput = join(directory, 'canary-output');
      const canaryCode = await runAiTreatmentRunner([
        '--mock',
        '--instruction', 'Apply a bounded denoise treatment.',
        '--target', targetOne,
        '--target', targetTwo,
        '--target', targetThree,
        '--app-url', vite.url,
        '--out-dir', canaryOutput,
        '--headless',
      ]);
      expect(runnerOutcome(canaryOutput, canaryCode)).toEqual({ code: 0, failureMessage: null });
      const canaryRun = join(canaryOutput, readdirSync(canaryOutput)[0]!);
      const canaryReportText = readFileSync(join(canaryRun, 'report.json'), 'utf8');
      const canaryReport = JSON.parse(canaryReportText) as {
        plannerInvocationCount: number;
        provider: unknown;
        providerRequestCount: number;
        targets: Array<{ target: { path: string } }>;
      };
      expect(canaryReport).toMatchObject({
        plannerInvocationCount: 1,
        provider: null,
        providerRequestCount: 0,
        targets: [{ target: { path: 'target-ordinal-001' } }],
      });
      expect(canaryReportText).not.toMatch(/client-secret|gimpshop-treatment-e2e-/);
      expect(canaryReportText).not.toContain('/tmp/');

      const approvalPath = join(canaryRun, 'approval.json');
      const approvalText = readFileSync(approvalPath, 'utf8');
      expect(approvalText).toContain('"modelLabel":"local-mock-ai-treatment-planner"');
      expect(approvalText).toContain('"providerLabel":"Local mock"');
      expect(approvalText).not.toContain('"providerLabel":"Gemini"');
      expect(approvalText).not.toMatch(/client-secret|gimpshop-treatment-e2e-/);
      expect(approvalText).not.toContain('/tmp/');
      const rolloutOutput = join(directory, 'rollout-output');
      const rolloutCode = await runAiTreatmentRunner([
        '--approved-artifact', approvalPath,
        '--target', targetOne,
        '--target', targetTwo,
        '--target', targetThree,
        '--app-url', vite.url,
        '--out-dir', rolloutOutput,
        '--headless',
      ]);
      const rolloutRun = join(rolloutOutput, readdirSync(rolloutOutput)[0]!);
      const rolloutReportText = readFileSync(join(rolloutRun, 'report.json'), 'utf8');
      const rolloutReport = JSON.parse(rolloutReportText) as {
        canaryReplayPerformed: boolean;
        provider: unknown;
        providerRequestCount: number;
        selectedTargetCount: number;
        targets: Array<{ target: { path: string } }>;
      };
      expect({ ...runnerOutcome(rolloutOutput, rolloutCode), report: rolloutReport }).toMatchObject({
        code: 0,
        failureMessage: null,
        report: {
          canaryReplayPerformed: false,
          provider: null,
          providerRequestCount: 0,
          selectedTargetCount: 2,
          targets: [
            { target: { path: 'target-ordinal-002' } },
            { target: { path: 'target-ordinal-003' } },
          ],
        },
      });
      expect(rolloutReportText).not.toMatch(/client-secret|gimpshop-treatment-e2e-/);
      expect(rolloutReportText).not.toContain('/tmp/');
      expect(readFileSync(join(rolloutRun, 'exports', 'target-002.png')).subarray(0, 8))
        .toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
      expect(readFileSync(join(rolloutRun, 'exports', 'target-003.png')).subarray(0, 8))
        .toEqual(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    } finally {
      vite.child.kill('SIGTERM');
    }
    // Headroom for the cold-start budget in `runnerStartupBudgetMs`. This case
    // drives a real dev server and a real headless browser; on a machine that is
    // also building something else the first transform dominates the run. The
    // ceiling exists to stop a hang, not to police throughput, so it must sit
    // above the budgets the runner itself allows rather than below them.
  }, 420_000);

  it('keeps the runner browser on the app origin and poisons a page that tries to leave it, without interception', async () => {
    const listen = async (body: string) => {
      let hits = 0;
      const server = createHttpServer((_request, response) => {
        hits += 1;
        response.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/html' });
        response.end(body);
      });
      await new Promise<void>((resolveListen) => server.listen(0, '127.0.0.1', () => resolveListen()));
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a loopback HTTP port.');
      return { hits: () => hits, port: address.port, server };
    };
    const app = await listen('<!doctype html><title>GIMPshop</title>');
    const other = await listen('<!doctype html><title>elsewhere</title>');
    const appUrl = 'http://127.0.0.1:' + app.port.toString() + '/';
    const otherUrl = 'http://127.0.0.1:' + other.port.toString() + '/';
    const launched = await launchRunnerBrowser(appUrl, true);
    const newPage = vi.spyOn(launched.browser, 'newPage');
    try {
      // The pinned page loads and stays trusted; nothing is intercepted.
      const page = await launched.browser.newPage();
      const route = vi.spyOn(page, 'route');
      const guard = await installRunnerPageTrustGuard(page, appUrl);
      await page.goto(appUrl);
      guard.assertTrusted();
      expect(route).not.toHaveBeenCalled();
      expect(await page.title()).toBe('GIMPshop');

      // An outside request (another loopback port, a non-loopback host, the same port under another
      // host name) is refused by the egress sink.
      const outside = await page.evaluate(async (urls) => Promise.all(urls.map(async (url) => {
        try { await fetch(url); return 'reached'; } catch { return 'blocked'; }
      })), [otherUrl, 'http://192.0.2.1/', 'http://localhost:' + app.port.toString() + '/']);
      expect(outside).toEqual(['blocked', 'blocked', 'blocked']);
      guard.assertTrusted();

      // A main-frame navigation away is dropped and recorded; the page is poisoned for good.
      const blocked = page.waitForEvent('requestfailed', (request) => request.isNavigationRequest() && request.url() === otherUrl);
      await page.evaluate((url) => { location.href = url; }, otherUrl);
      await blocked;
      expect(other.hits()).toBe(0);
      expect(page.url()).toBe(appUrl);
      expect(() => guard.assertTrusted()).toThrow('attempted to navigate away');
      await expect(annotateVisionContext(page, {
        imageUrl: 'data:image/png;base64,AA==',
        label: 'Planning target',
        role: 'target',
      })).rejects.toThrow('attempted to navigate away');
      await guard.dispose();
      await page.close();

      // A same-origin navigation to another path is not dropped (it is the trusted app), but it still poisons.
      const samePage = await launched.browser.newPage();
      const sameGuard = await installRunnerPageTrustGuard(samePage, appUrl);
      await samePage.goto(appUrl);
      sameGuard.assertTrusted();
      await samePage.evaluate(() => { location.href = '/spoof'; });
      await samePage.waitForURL(appUrl + 'spoof');
      expect(() => sameGuard.assertTrusted()).toThrow('attempted to navigate away');
      await sameGuard.dispose();
      await samePage.close();
      expect(newPage).toHaveBeenCalledTimes(2);
    } finally {
      await launched.close();
    }

    // The localhost app URL form is accepted: it loads, and the 127.0.0.1 spelling of the same port is refused.
    const localhostUrl = 'http://localhost:' + app.port.toString() + '/';
    const viaLocalhost = await launchRunnerBrowser(localhostUrl, true);
    try {
      const page = await viaLocalhost.browser.newPage();
      const guard = await installRunnerPageTrustGuard(page, localhostUrl);
      await page.goto(localhostUrl);
      guard.assertTrusted();
      const outside = await page.evaluate(async (url) => {
        try { await fetch(url); return 'reached'; } catch { return 'blocked'; }
      }, appUrl);
      expect(outside).toBe('blocked');
      await guard.dispose();
    } finally {
      await viaLocalhost.close();
      for (const { server } of [app, other]) {
        await new Promise<void>((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
      }
    }
  }, 180_000);
});
