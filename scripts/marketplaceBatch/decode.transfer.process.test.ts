// Process test: launches real Chromium. Pins the decoder's pixels and proves the egress rules without request
// interception.
import { createHash } from 'node:crypto';
import { connect } from 'node:net';
import { chromium } from '@playwright/test';
import { PNG } from 'pngjs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { startBrowserColorDecoder } from './decode';

type Page = { evaluate<T, A>(run: (arg: A) => Promise<T> | T, arg: A): Promise<T> };
const seen = { route: 0, proxy: undefined as undefined | { server: string; bypass?: string }, pages: [] as Page[] };

function spyLaunch() {
  const launch = chromium.launch.bind(chromium);
  vi.spyOn(chromium, 'launch').mockImplementation(async options => {
    seen.proxy = (options as { proxy?: { server: string; bypass?: string } } | undefined)?.proxy;
    const browser = await launch(options);
    const newContext = browser.newContext.bind(browser);
    browser.newContext = (async (...args: Parameters<typeof newContext>) => {
      const context = await newContext(...args);
      const route = context.route.bind(context);
      context.route = ((...r: Parameters<typeof route>) => { seen.route += 1; return route(...r); }) as typeof context.route;
      const newPage = context.newPage.bind(context);
      context.newPage = (async () => { const page = await newPage(); seen.pages.push(page as unknown as Page); return page; }) as typeof context.newPage;
      return context;
    }) as typeof browser.newContext;
    return browser;
  });
}

/** 16-bit RGB(A) PNG with a deterministic pattern, built with pngjs. */
function png16(width: number, height: number): Uint8Array {
  const data = Buffer.alloc(width * height * 8);
  for (let i = 0; i < width * height; i += 1) {
    const x = i % width, y = Math.floor(i / width);
    data.writeUInt16BE((x * 977 + y * 31) & 0xffff, i * 8);
    data.writeUInt16BE((y * 1213 + x * 7) & 0xffff, i * 8 + 2);
    data.writeUInt16BE(((x ^ y) * 4099) & 0xffff, i * 8 + 4);
    data.writeUInt16BE(x < width / 2 ? 0xffff : 0x8000, i * 8 + 6);
  }
  return new Uint8Array(PNG.sync.write({ width, height, data } as PNG, { colorType: 6, inputColorType: 6, inputHasAlpha: true, bitDepth: 16 }));
}

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const refused = (port: number) => new Promise<boolean>(done => {
  const socket = connect(port, '127.0.0.1');
  socket.once('connect', () => { socket.destroy(); done(false); });
  socket.once('error', () => done(true));
});

afterEach(() => { vi.restoreAllMocks(); seen.route = 0; seen.proxy = undefined; seen.pages = []; });

describe('browser colour decoder egress and pixels (real Chromium)', () => {
  it('decodes a 16-bit PNG to the pinned pixels, with no route handler and a loopback-only proxy', async () => {
    spyLaunch();
    const decoder = await startBrowserColorDecoder();
    try {
      const result = await decoder.decodeToSrgb(png16(300, 200), 'png');
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect({ width: result.source.width, height: result.source.height, alphaInput: result.source.alphaInput,
        sha256: sha(result.source.rgba) }).toEqual(PINNED);
      expect(seen.route).toBe(0);
      expect(seen.proxy?.bypass).toMatch(/^<-loopback>, 127\.0\.0\.1:\d+$/);
    } finally { await decoder.close(); }
  }, 60_000);

  it('cannot reach another loopback port, localhost or an outside host, and close() frees the sockets', async () => {
    spyLaunch();
    const decoder = await startBrowserColorDecoder();
    const proxyPort = Number(new URL(seen.proxy!.server).port);
    const ownPort = Number(/:(\d+)$/.exec(seen.proxy!.bypass!)![1]);
    const page = seen.pages[0]!;
    const reach = (url: string) => page.evaluate(async (u: string) => {
      try { await fetch(u, { mode: 'no-cors' }); return true; } catch { return false; }
    }, url);
    try {
      expect(await reach(`http://127.0.0.1:${ownPort}/decode.html`)).toBe(true);
      expect(await reach(`http://127.0.0.1:${proxyPort}/x`)).toBe(false);
      expect(await reach(`http://localhost:${ownPort}/decode.html`)).toBe(false);
      expect(await reach('http://example.com/')).toBe(false);
    } finally { await decoder.close(); }
    expect(await refused(ownPort)).toBe(true);
    expect(await refused(proxyPort)).toBe(true);
  }, 60_000);
});

// Pinned from main before the proxy change (route handler present).
const PINNED = { width: 300, height: 200, alphaInput: true, sha256: '6eb11fefcb267030270bc5cbfa0dc6354feb915517e9fb104267f9b6c453f53f' };
