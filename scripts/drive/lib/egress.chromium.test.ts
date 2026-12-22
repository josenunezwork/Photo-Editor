// @vitest-environment node
// Run by hand: DRIVE_REAL_BROWSER=1. Starts one headless Chromium through `launchDriveBrowser` and checks the
// network block from a page, a worker, a service worker and a WebSocket. The outside names end in .invalid,
// which never resolves, so nothing leaves the machine even if the block is broken.
import { createServer } from 'node:http';

import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { launchDriveBrowser, type DriveBrowser } from './browser';
import { emptyRunEvents } from './runner';

const WORKER = "fetch('https://worker.invalid/w?key=secret').catch(() => 0).then(() => postMessage('done'))";
const SERVICE_WORKER = "self.addEventListener('install', (e) => e.waitUntil(fetch('https://service.invalid/s').catch(() => 0)))";

describe.skipIf(process.env.DRIVE_REAL_BROWSER !== '1')('app:drive network block in Chromium', () => {
  const events = emptyRunEvents(['allowed.invalid']);
  const failures = new Map<string, string>();
  const server = createServer((incoming, response) => {
    const script = incoming.url === '/worker.js' ? WORKER : incoming.url === '/sw.js' ? SERVICE_WORKER : null;
    response.setHeader('content-type', script ? 'text/javascript' : 'text/html');
    response.end(script ?? 'here');
  });
  let browser: DriveBrowser | null = null;
  let origin = '';

  beforeAll(async () => {
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    origin = `http://127.0.0.1:${(server.address() as { port: number }).port.toString()}`;
    browser = await launchDriveBrowser({ width: 800, height: 600, scale: 1, scheme: 'dark', profile: null, cursor: false, headed: false, browser: 'chromium' }, events, origin, () => undefined);
    browser.context.on('requestfailed', (request) => failures.set(new URL(request.url()).hostname, request.failure()?.errorText ?? ''));
    await browser.page.goto(origin);
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    server.close();
  });

  it('passes loopback and refuses the page, a worker, a service worker and a socket at the proxy', async () => {
    const loopback = await browser!.page.evaluate(async () => {
      const text = await (await fetch('/ok')).text();
      await fetch('https://page.invalid/p?key=secret').catch(() => 0);
      await fetch('https://allowed.invalid/a').catch(() => 0);
      await new Promise((resolve) => { new Worker('/worker.js').onmessage = resolve; });
      await new Promise((resolve) => { new WebSocket('wss://socket.invalid/live').onclose = resolve; });
      await navigator.serviceWorker.register('/sw.js');
      await navigator.serviceWorker.ready;
      return text;
    });
    expect(loopback).toBe('here');
    // This error is the proxy's refusal; a name that merely failed to resolve reads ERR_NAME_NOT_RESOLVED.
    expect(failures.get('page.invalid')).toBe('net::ERR_TUNNEL_CONNECTION_FAILED');
    expect(failures.get('worker.invalid')).toBe('net::ERR_TUNNEL_CONNECTION_FAILED');
    const blocked = events.egress.blocked();
    expect(blocked).toContain('page.invalid/p');
    for (const host of ['worker.invalid', 'service.invalid', 'socket.invalid']) expect(blocked.some((text) => text.startsWith(host)), host).toBe(true);
    expect(blocked.some((text) => text.startsWith('allowed.invalid'))).toBe(false);
    expect(events.egress.allowed()).toEqual(['allowed.invalid/a']);
  }, 60_000);
});
