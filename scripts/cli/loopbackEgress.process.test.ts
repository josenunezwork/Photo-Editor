import { createServer, type Server } from 'node:http';

import { chromium, type Browser } from '@playwright/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { loopbackOnlyProxy, startEgressSink, type EgressSink } from './loopbackEgress';

async function listen(): Promise<{ server: Server; origin: string; posted: () => number; hits: () => number }> {
  let posted = 0;
  let hits = 0;
  const server = createServer((req, res) => {
    hits += 1;
    res.setHeader('access-control-allow-origin', '*');
    if (req.method === 'POST') {
      req.on('data', (chunk: Buffer) => { posted += chunk.byteLength; });
      req.on('end', () => res.end('ok'));
      return;
    }
    res.setHeader('content-type', 'text/html');
    res.end('<!doctype html><title>egress</title>');
  });
  await new Promise<void>(resolveListen => server.listen(0, '127.0.0.1', () => resolveListen()));
  const address = server.address();
  if (address === null || typeof address === 'string') throw new Error('no port');
  return { server, origin: `http://127.0.0.1:${address.port.toString()}/`, posted: () => posted, hits: () => hits };
}

describe('loopbackOnlyProxy', () => {
  it('allows only the given 127.0.0.1 origin and puts the loopback exclusion first', () => {
    expect(loopbackOnlyProxy('http://127.0.0.1:5173/', 6000)).toEqual({ server: 'http://127.0.0.1:6000', bypass: '<-loopback>, 127.0.0.1:5173' });
    expect(() => loopbackOnlyProxy('http://localhost:5173/', 6000)).toThrow(/127\.0\.0\.1/u);
    expect(() => loopbackOnlyProxy('https://127.0.0.1:5173/', 6000)).toThrow(/127\.0\.0\.1/u);
    expect(() => loopbackOnlyProxy('http://127.0.0.1/', 6000)).toThrow(/127\.0\.0\.1/u);
    expect(() => loopbackOnlyProxy('http://127.0.0.1:5173/', 5173)).toThrow(/sink port/u);
  });

  it('accepts localhost and [::1] only when asked, and bypasses exactly that host and port', () => {
    const any = { anyLoopbackHost: true } as const;
    expect(loopbackOnlyProxy('http://localhost:5173/', 6000, any)).toEqual({ server: 'http://127.0.0.1:6000', bypass: '<-loopback>, localhost:5173' });
    expect(loopbackOnlyProxy('http://[::1]:5173/', 6000, any)).toEqual({ server: 'http://127.0.0.1:6000', bypass: '<-loopback>, [::1]:5173' });
    expect(loopbackOnlyProxy('http://127.0.0.1:5173/', 6000, any)).toEqual({ server: 'http://127.0.0.1:6000', bypass: '<-loopback>, 127.0.0.1:5173' });
    expect(() => loopbackOnlyProxy('http://[::1]:5173/', 6000)).toThrow(/127\.0\.0\.1/u);
    for (const origin of ['http://example.com:5173/', 'https://localhost:5173/', 'http://localhost/', 'http://0.0.0.0:5173/', 'http://127.0.0.2:5173/']) {
      expect(() => loopbackOnlyProxy(origin, 6000, any)).toThrow(/Refusing/u);
    }
    expect(() => loopbackOnlyProxy('http://localhost:5173/', 5173, any)).toThrow(/sink port/u);
  });
});

describe('headless Chromium behind the egress sink', () => {
  let browser: Browser;
  let sink: EgressSink;
  let allowed: Awaited<ReturnType<typeof listen>>;
  let other: Awaited<ReturnType<typeof listen>>;

  beforeAll(async () => {
    allowed = await listen();
    other = await listen();
    sink = await startEgressSink();
    browser = await chromium.launch({ ...headlessLaunchOptions({ channel: 'chromium' }), proxy: loopbackOnlyProxy(allowed.origin, sink.port) });
  }, 60_000);

  afterAll(async () => {
    await browser?.close();
    await sink?.close();
    allowed?.server.close();
    other?.server.close();
  });

  it('reaches its own origin, posts a body there, and drops every other origin at the sink', async () => {
    const page = await browser.newPage();
    await page.goto(allowed.origin);
    const posted = await page.evaluate(async origin => (await fetch(new URL('/up', origin), { method: 'POST', body: new Uint8Array(1 << 20) })).text(), allowed.origin);
    expect(posted).toBe('ok');
    expect(allowed.posted()).toBe(1 << 20);

    const otherPort = new URL(other.origin).port;
    const elsewhere = [
      other.origin, // another loopback port
      `http://localhost:${new URL(allowed.origin).port}/`, // same port under another host name
      'http://192.0.2.1/', // TEST-NET-1, never routed
      `ws://127.0.0.1:${otherPort}/`,
    ];
    const results = await page.evaluate(async urls => Promise.all(urls.map(async url => {
      if (url.startsWith('ws:')) {
        return new Promise<string>(resolveSocket => {
          const socket = new WebSocket(url);
          socket.onopen = () => { socket.close(); resolveSocket('reached'); };
          socket.onerror = () => resolveSocket('blocked');
        });
      }
      try {
        await fetch(url);
        return 'reached';
      } catch {
        return 'blocked';
      }
    })), elsewhere);
    expect(results).toEqual(elsewhere.map(() => 'blocked'));
    expect(other.hits()).toBe(0);
    expect(sink.dropped()).toBeGreaterThanOrEqual(elsewhere.length);
    await page.close();
  }, 60_000);
});
