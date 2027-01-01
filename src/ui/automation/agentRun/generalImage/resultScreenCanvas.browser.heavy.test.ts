import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BrowserContext, Page } from '@playwright/test';

import { decodePngPixels } from '@/lib/image/pngDecoder';
import { startModuleBrowser } from '@/test/moduleBrowser';
import type { ResultOverlayInput } from './resultScreenCanvas.browserFixture';

let host: Awaited<ReturnType<typeof startModuleBrowser>>;

beforeAll(async () => {
  host = await startModuleBrowser({ args: ['--enable-webgl', '--ignore-gpu-blocklist'] });
}, 180_000);

afterAll(async () => {
  await host?.close();
});

const FIXTURE = '/src/ui/automation/agentRun/generalImage/resultScreenCanvas.browserFixture.ts';

/** The site's own Content-Security-Policy, exactly as deployed (public/_headers, every path). */
function sitePolicy(): string {
  const line = readFileSync(resolve(process.cwd(), 'public/_headers'), 'utf8').split('\n')
    .find(entry => entry.trim().startsWith('Content-Security-Policy:'));
  if (!line) throw new Error('public/_headers has no Content-Security-Policy.');
  return line.trim().slice('Content-Security-Policy:'.length).trim();
}

type Spec = Omit<ResultOverlayInput, 'original' | 'result' | 'edit'> & {
  /** 'small': 1203x803 with fine lines and a ring; 'photo': a picture that is not symmetrical either way, any size. */
  readonly picture: 'small' | Readonly<{ width: number; height: number }>;
  readonly variants?: number;
  /** Keep the first result and send another request before looking. Session only. */
  readonly again?: boolean;
  /** False: no policy, as the development server serves the page. */
  readonly policy?: boolean;
};

interface Stage {
  readonly context: BrowserContext;
  readonly page: Page;
  readonly photo: Readonly<{ left: number; top: number; width: number; height: number }>;
}

/** A page under the real policy with the real result layer over a real canvas (see the fixture). */
async function open(dpr: number, spec: Spec): Promise<Stage> {
  // The sharp patch is made only where the result's controls sit on the photo, in a window at least 1024 px wide.
  const viewport = spec.route === 'scaled' ? { width: Math.max(1100, spec.workspace.width), height: spec.workspace.height } : spec.workspace;
  const context = await host.browser.newContext({ deviceScaleFactor: dpr, viewport });
  const page = await context.newPage();
  if (spec.policy !== false) {
    const policy = sitePolicy();
    await page.route(url => url.href === host.url, async route => {
      const response = await route.fetch();
      await route.fulfill({ response, headers: { ...response.headers(), 'content-security-policy': policy } });
    });
  }
  await page.goto(host.url);
  await page.evaluate(() => {
    const refused: string[] = [];
    (window as unknown as { __refused: string[] }).__refused = refused;
    document.addEventListener('securitypolicyviolation', event => {
      // The test server's own hot-reload socket is not part of the site; everything else the policy refuses is a fault.
      if (event.blockedURI.startsWith('ws:')) return;
      refused.push(`${event.effectiveDirective} ${event.blockedURI.slice(0, 16)}`);
    });
  });
  await page.addScriptTag({ url: FIXTURE, type: 'module' });
  await page.waitForFunction(() => '__resultScreenFixture' in window, undefined, { timeout: 60_000 });
  const photo = await page.evaluate(async (spec) => {
    const fixture = (window as unknown as { __resultScreenFixture: typeof import('./resultScreenCanvas.browserFixture') }).__resultScreenFixture;
    const small = (changed: boolean) => {
      // Fine detail that steps and blurs when shrunk badly: a ring (a mug handle), thin lines and a fine grid.
      const canvas = document.createElement('canvas'); canvas.width = 1203; canvas.height = 803;
      const context = canvas.getContext('2d')!;
      context.fillStyle = '#c8a27a'; context.fillRect(0, 0, 1203, 803);
      for (let x = 0; x < 1203; x += 7) { context.fillStyle = x % 14 ? '#5a3a22' : '#e8d8c0'; context.fillRect(x, 0, 1, 400); }
      context.strokeStyle = '#3d4a3a'; context.lineWidth = 9;
      context.beginPath(); context.ellipse(820, 520, 120, 170, 0.3, 0, Math.PI * 2); context.stroke();
      context.lineWidth = 1;
      for (let i = 0; i < 40; i += 1) { context.beginPath(); context.moveTo(60, 430 + i * 9); context.lineTo(560, 400 + i * 11); context.stroke(); }
      if (changed) { context.fillStyle = '#c8a27a'; context.fillRect(900, 120, 220, 160); }
      return context.getImageData(0, 0, 1203, 803);
    };
    // Nothing in it mirrors onto anything else: different ramps across and down, a triangle and stripes in one corner.
    const photo = (width: number, height: number) => {
      const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
      const context = canvas.getContext('2d')!;
      const across = context.createLinearGradient(0, 0, width, 0);
      across.addColorStop(0, '#20304a'); across.addColorStop(1, '#d0b070');
      context.fillStyle = across; context.fillRect(0, 0, width, height);
      const down = context.createLinearGradient(0, 0, 0, height);
      down.addColorStop(0, 'rgba(255,255,255,0)'); down.addColorStop(1, 'rgba(40,120,60,0.6)');
      context.fillStyle = down; context.fillRect(0, 0, width, height);
      context.fillStyle = '#e04030';
      context.beginPath(); context.moveTo(width * 0.08, height * 0.1); context.lineTo(width * 0.3, height * 0.12); context.lineTo(width * 0.12, height * 0.4); context.fill();
      for (let y = Math.round(height * 0.55); y < height * 0.9; y += 5) { context.fillStyle = (y / 5) % 3 ? '#101010' : '#f0f0f0'; context.fillRect(Math.round(width * 0.6), y, Math.round(width * 0.3), 2); }
      return context.getImageData(0, 0, width, height);
    };
    // The change: a ramp in a box left of centre, with a bright corner mark at its top left. Request-size coordinates.
    const edit = (shade: number) => (rgba: Uint8Array, width: number, height: number) => {
      const x0 = Math.round(width * 0.175), x1 = Math.round(width * 0.475), y0 = Math.round(height * 0.167), y1 = Math.round(height * 0.433);
      for (let y = y0; y < y1; y += 1) {
        for (let x = x0; x < x1; x += 1) {
          const offset = (y * width + x) * 4;
          const corner = x < x0 + (x1 - x0) * 0.15 && y < y0 + (y1 - y0) * 0.2;
          rgba[offset] = corner ? 250 : Math.round(60 + 150 * (x - x0) / (x1 - x0));
          rgba[offset + 1] = corner ? 240 : shade;
          rgba[offset + 2] = corner ? 40 : Math.round(200 - 120 * (y - y0) / (y1 - y0));
          rgba[offset + 3] = 255;
        }
      }
    };
    const { picture, variants = 1, policy: _policy, again: _again, ...rest } = spec;
    const stage = await fixture.mountResultOverlay(picture === 'small'
      ? { ...rest, original: small(false), result: small(true) }
      : { ...rest, original: photo(picture.width, picture.height), edit: edit(90) });
    for (let index = 1; index < variants; index += 1) stage.variant(edit(90 + index * 3));
    (window as unknown as { __stage: typeof stage }).__stage = stage;
    return stage.photo;
  }, spec);
  return { context, page, photo };
}

/** Waits for the result to be on screen: drawn on the canvas, or the image element decoded (the old way). */
async function settle(page: Page): Promise<void> {
  await page.waitForFunction(() => {
    const image = document.querySelector('img[alt]:not([alt=""])');
    return image instanceof HTMLImageElement && (image.dataset.generalImageDrawnOnCanvas === 'true' || (image.complete && image.naturalWidth > 0));
  }, undefined, { timeout: 120_000 });
  // The sharp patch is made 100 ms after the view settles, off the page's thread.
  await page.waitForTimeout(2500);
}

async function grab(page: Page, clip: Readonly<{ x: number; y: number; width: number; height: number }>): Promise<Uint8Array> {
  const png = await page.screenshot({ clip, scale: 'device', type: 'png' });
  return (await decodePngPixels(new Uint8Array(png))).data;
}

/** `edge`: CSS pixels left out along the window, where the photo goes on past it. */
function insidePhoto(stage: Stage, workspace: Readonly<{ width: number; height: number }>, edge = 0) {
  const { photo } = stage;
  const x = Math.max(edge, Math.ceil(photo.left) + 2), y = Math.max(edge, Math.ceil(photo.top) + 2);
  return {
    x, y,
    width: Math.min(workspace.width - edge, Math.floor(photo.left + photo.width) - 2) - x,
    height: Math.min(workspace.height - edge, Math.floor(photo.top + photo.height) - 2) - y,
  };
}

function difference(a: Uint8Array, b: Uint8Array) {
  let sum = 0, count = 0, large = 0, rounded = 0, beyondRounding = 0;
  for (let i = 0; i < a.length; i += 4) {
    for (let c = 0; c < 3; c += 1) {
      const d = Math.abs(a[i + c]! - b[i + c]!);
      sum += d; count += 1;
      if (d > 2) large += 1;
      if (d === 1) rounded += 1; else beyondRounding += d;
    }
  }
  return { mean: sum / count, largeShare: large / count, roundedShare: rounded / count, meanBeyondRounding: beyondRounding / count };
}

interface Seen { readonly mean: number; readonly largeShare: number; readonly roundedShare: number; readonly meanBeyondRounding: number; readonly drawnOnCanvas: boolean; readonly sharpImageShown: boolean; readonly refused: readonly string[]; readonly fallbacks: readonly string[] }

/** The shown result against the same canvas after Keep, inside the photo, under the real policy. */
async function compare(dpr: number, spec: Spec): Promise<Seen> {
  const stage = await open(dpr, spec);
  try {
    await settle(stage.page);
    if (spec.again) {
      await stage.page.evaluate(() => (window as unknown as { __stage: { keepAndAskAgain: () => Promise<void> } }).__stage.keepAndAskAgain());
      await settle(stage.page);
    }
    // From 100% the full-size part follows the preview. A busy machine needs longer for it than settle's fixed wait, and
    // the comparison would then read the blurrier preview.
    const isFullSizePart = spec.route === 'scaled' && spec.zoom >= 1;
    if (isFullSizePart) await stage.page.waitForSelector('[data-general-image-screen-result~="native"]', { state: 'attached', timeout: 60_000 });
    // The full-size part ends at the window and leaves its outermost two screen pixels to the preview under it (PATCH_EDGE_DEVICE_PX).
    const clip = insidePhoto(stage, spec.workspace, isFullSizePart ? 2 / dpr : 0);
    // Only the picture is compared: the action bar over it goes with Keep.
    await stage.page.addStyleTag({ content: '[data-general-image-canvas-result-bar]{visibility:hidden!important}' });
    const state = await stage.page.evaluate(() => ({
      drawnOnCanvas: document.querySelector('[data-general-image-drawn-on-canvas]') !== null,
      sharpImageShown: document.querySelector('img[data-general-image-native-detail]') !== null,
    }));
    const shown = await grab(stage.page, clip);
    await stage.page.evaluate(() => (window as unknown as { __stage: { keep: () => Promise<void> } }).__stage.keep());
    await stage.page.waitForTimeout(150);
    const kept = await grab(stage.page, clip);
    const report = await stage.page.evaluate(() => ({
      refused: (window as unknown as { __refused: string[] }).__refused,
      fallbacks: (window as unknown as { __stage: { diagnostics: () => string[] } }).__stage.diagnostics(),
    }));
    return { ...difference(shown, kept), ...state, ...report };
  } finally {
    await stage.context.close();
  }
}

const SMALL = { width: 700, height: 500 } as const;
const WORKSPACE = { width: 945, height: 735 } as const;
const PHOTO_12MP = { width: 4000, height: 3000 } as const;
const PHOTO_4MP = { width: 2400, height: 1700 } as const;

function exact(seen: Seen) {
  expect(seen.refused).toEqual([]);
  expect(seen.fallbacks).toEqual([]);
  expect(seen.drawnOnCanvas).toBe(true);
  // Two draws may round a channel to neighbouring levels. A graphics card hardly does; the software renderer CI uses does
  // so for 11.3% of them at 0.5x, all by exactly one level, which put a plain mean over its limit on every run. One level
  // is therefore counted apart, and only up to a share: a shift of the whole picture by one level still fails. Another
  // variant left on screen differs by three levels and fails the other two limits.
  expect(seen.meanBeyondRounding).toBeLessThan(0.01);
  expect(seen.roundedShare).toBeLessThan(0.2);
  expect(seen.largeShare).toBeLessThan(0.001);
}

describe('AI result over the photo, under the site policy', () => {
  it.each([
    [0.34, 2], [0.69, 1], [0.5, 2], [2, 1],
  ])('whole photo: looks as the kept photo will at %s zoom, screen scale %s', async (zoom, dpr) => {
    exact(await compare(dpr, { picture: 'small', workspace: SMALL, zoom }));
  }, 180_000);

  // Past six photo pixels a screen pixel the canvas averages from its cached pyramid; the result must read the same one.
  it.each([[0.12, 1], [0.06, 2], [0.05, 1]])('4 MP whole photo far zoomed out, at %s, screen scale %s: looks as the kept photo will', async (zoom, dpr) => {
    exact(await compare(dpr, { picture: PHOTO_4MP, workspace: WORKSPACE, zoom }));
  }, 300_000);

  // A 12 MP photo is sent downscaled: a screen-size preview plus, at 100% and above, the visible part at full size.
  it.each([
    [1, 1, -600, -400], [1, 2, -600, -400], [2, 1, -1300, -900], [2, 2, -1300, -900],
  ])('12 MP at %sx, screen scale %s: the full-size part looks as the kept photo will', async (zoom, dpr, panX, panY) => {
    const seen = await compare(dpr, { picture: PHOTO_12MP, route: 'scaled', workspace: WORKSPACE, zoom, pan: { x: panX, y: panY } });
    exact(seen);
    expect(seen.sharpImageShown).toBe(false);
  }, 300_000);

  it.each([
    [1, 1, -600, -400], [2, 2, -1300, -900],
  ])('12 MP at %sx, screen scale %s, without the policy (development): the full-size part is the right way up', async (zoom, dpr, panX, panY) => {
    const seen = await compare(dpr, { picture: PHOTO_12MP, route: 'scaled', workspace: WORKSPACE, zoom, pan: { x: panX, y: panY }, policy: false });
    exact(seen);
    expect(seen.sharpImageShown).toBe(false);
  }, 300_000);

  it.each([[0.25, 1], [0.25, 2]])('12 MP at %s, screen scale %s: the preview lies the right way up where Keep puts the change', async (zoom, dpr) => {
    const seen = await compare(dpr, { picture: PHOTO_12MP, route: 'scaled', workspace: WORKSPACE, zoom });
    expect(seen.refused).toEqual([]);
    expect(seen.fallbacks).toEqual([]);
    expect(seen.drawnOnCanvas).toBe(true);
    // The preview is made from the downscaled result, so it is not exact; upside down or missing it is far off.
    expect(seen.mean).toBeLessThan(0.6);
  }, 300_000);

  // The last one starts between two screen pixels, as zooming about the pointer leaves it.
  it.each([[1, 1, -600, -400], [0.5, 2, 0, 0], [0.5, 2, -300.25, -200.25]])('a marked area at %sx, screen scale %s looks as the kept photo will', async (zoom, dpr, panX, panY) => {
    exact(await compare(dpr, { picture: PHOTO_4MP, route: 'area', workspace: WORKSPACE, zoom, ...(panX || panY ? { pan: { x: panX, y: panY } } : {}) }));
  }, 300_000);

  // The pixels and capture shown are chosen by the panel's own rule from Ask's real follow-up session.
  it.each([[0.4, 1], [1, 1], [1, 2]])('4 MP from an Ask session at %sx, screen scale %s: every pixel Keep writes is shown', async (zoom, dpr) => {
    exact(await compare(dpr, { picture: PHOTO_4MP, workspace: WORKSPACE, zoom, session: true, ...(zoom >= 1 ? { pan: { x: -300, y: -200 } } : {}) }));
  }, 300_000);

  it.each([[1, 1], [1, 2]])('12 MP, a second request after Keep at %sx, screen scale %s: the full-size part is shown again', async (zoom, dpr) => {
    exact(await compare(dpr, { picture: PHOTO_12MP, route: 'scaled', workspace: WORKSPACE, zoom, pan: { x: -600, y: -400 }, session: true, again: true }));
  }, 300_000);

  it.each([[0.5, 1], [1, 2]])('the third variant at %sx, screen scale %s looks as it will once kept', async (zoom, dpr) => {
    exact(await compare(dpr, { picture: PHOTO_4MP, workspace: WORKSPACE, zoom, variants: 3, ...(zoom >= 1 ? { pan: { x: -300, y: -200 } } : {}) }));
  }, 300_000);

  it.each([
    ['whole photo', { picture: 'small' as const, workspace: SMALL, zoom: 0.69 }],
    ['12 MP at 100%', { picture: PHOTO_12MP, route: 'scaled' as const, workspace: WORKSPACE, zoom: 1, pan: { x: -600, y: -400 } }],
  ])('in React StrictMode (development builds) the %s is still drawn on the canvas', async (_name, spec) => {
    exact(await compare(1, { ...spec, strict: true }));
  }, 300_000);

  it('keeps decoded pixels for the last two results only', async () => {
    const stage = await open(1, { picture: { width: 1000, height: 1000 }, workspace: WORKSPACE, zoom: 0.5 });
    try {
      await settle(stage.page);
      const cdp = await stage.context.newCDPSession(stage.page);
      const heap = async () => {
        await cdp.send('HeapProfiler.collectGarbage');
        const usage = await cdp.send('Runtime.getHeapUsage') as { usedSize: number; backingStorageSize?: number };
        return usage.usedSize + (usage.backingStorageSize ?? 0);
      };
      const before = await heap();
      for (let index = 2; index <= 24; index += 1) {
        await stage.page.evaluate((shade) => {
          const stage = (window as unknown as { __stage: { variant: (edit: (rgba: Uint8Array, width: number) => void) => void } }).__stage;
          stage.variant((rgba, width) => { for (let x = 0; x < width; x += 1) rgba[(500 * width + x) * 4] = shade; });
        }, index * 9);
        await stage.page.waitForTimeout(400);
      }
      await settle(stage.page);
      const after = await heap();
      const held = await stage.page.evaluate(() => (window as unknown as { __stage: { results: () => number } }).__stage.results());
      // Each result is held encoded (as the app holds its results): 1000x1000x4 bytes as base64. Decoded copies on top of
      // that may be two (4 MB each); every result decoded would be 92 MB more.
      const encoded = (held - 1) * Math.ceil((1000 * 1000 * 4) / 3) * 4;
      expect(after - before - encoded).toBeLessThan(24 * 1024 * 1024);
    } finally {
      await stage.context.close();
    }
  }, 300_000);
});
