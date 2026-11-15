import { createHash } from 'node:crypto';

import { expect, test, type Page } from '@playwright/test';
import { PNG } from 'pngjs';

import { collectBrowserErrors, mainCanvas, openFreshEditor, settleRender } from './helpers';

type Rgb = readonly [number, number, number];

interface CanvasRaster {
  height: number;
  pixels: Uint8Array;
  width: number;
}

function hash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function rgbAt(raster: CanvasRaster, x: number, y: number): [number, number, number] {
  const offset = (y * raster.width + x) * 4;
  return [raster.pixels[offset] ?? 0, raster.pixels[offset + 1] ?? 0, raster.pixels[offset + 2] ?? 0];
}

function expectRgb(actual: Rgb, expected: Rgb, tolerance = 0): void {
  for (let channel = 0; channel < 3; channel += 1) {
    expect(actual[channel]).toBeGreaterThanOrEqual((expected[channel] ?? 0) - tolerance);
    expect(actual[channel]).toBeLessThanOrEqual((expected[channel] ?? 0) + tolerance);
  }
}

/**
 * The settle hash covers only the top-left quadrant of the canvas — the region
 * every assertion below samples (the fixture sits at the origin; `outside`
 * reads the flat backdrop at 70 % x 55 %, past the settled quadrant but stable
 * once the theme applies). The canvas's own bottom-right corner hosts the floating view
 * bar, whose right-anchored, fractionally positioned icons Chromium rasterises
 * at alternating sub-pixel phases almost every frame (measured at the round-7
 * base commit `1791a235` as well as after it: four pixels on the zoom-in
 * circle's edge), so a whole-canvas hash only settled when two captures
 * happened to land on the same phase — under a full suite's load, sometimes
 * never inside the deadline.
 */
function settleRegionHash(png: Buffer): string {
  const decoded = PNG.sync.read(png);
  const width = Math.floor(decoded.width / 2);
  const height = Math.floor(decoded.height / 2);
  const region = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    decoded.data.copy(region, y * width * 4, y * decoded.width * 4, y * decoded.width * 4 + width * 4);
  }
  return hash(region);
}

/** Captures until the mounted WebGL canvas has presented the same sampled region twice. */
async function stableCanvasRaster(page: Page): Promise<CanvasRaster> {
  const box = await mainCanvas(page).boundingBox();
  if (!box) throw new Error('The WebGL canvas has no visible bounds.');

  const clip = {
    height: Math.max(1, Math.floor(box.height)),
    width: Math.max(1, Math.floor(box.width)),
    x: Math.floor(box.x),
    y: Math.floor(box.y),
  };
  const capture = async () => page.screenshot({ animations: 'disabled', clip });
  let previous = await capture();
  let identicalFrames = 0;
  const deadline = Date.now() + 10_000;

  while (identicalFrames < 2) {
    if (Date.now() > deadline) {
      throw new Error('The WebGL canvas did not settle into a stable presented frame.');
    }
    await page.evaluate(() => new Promise<void>((resolve) => {
      requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
    }));
    const current = await capture();
    identicalFrames = settleRegionHash(current) === settleRegionHash(previous) ? identicalFrames + 1 : 0;
    previous = current;
  }

  const decoded = PNG.sync.read(previous);
  return { height: decoded.height, pixels: new Uint8Array(decoded.data), width: decoded.width };
}

async function fixtureScreenPixels(page: Page): Promise<{
  halfWhite: { x: number; y: number };
  opaqueWhite: { x: number; y: number };
  outside: { x: number; y: number };
  transparentA: { x: number; y: number };
  transparentB: { x: number; y: number };
}> {
  return page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    const state = editor.useEditorStore.getState();
    const zoom = 24;
    const panX = 100;
    const panY = 100;
    state.setViewport({ panX, panY, zoom });
    const screenPoint = (x: number, y: number) => ({
      x: Math.round(panX + (x + 0.5) * zoom),
      y: Math.round(panY + (y + 0.5) * zoom),
    });

    return {
      transparentA: screenPoint(1, 1),
      // Offset by one checker tile while staying inside the same transparent source pixel.
      transparentB: { x: panX + 44, y: panY + 36 },
      halfWhite: screenPoint(5, 1),
      opaqueWhite: screenPoint(9, 1),
      // Avoid the ruler overlay (top/left) and the lower canvas HUD while staying outside the document.
      outside: {
        x: Math.round(state.canvasSize.width * 0.7),
        y: Math.round(state.canvasSize.height * 0.55),
      },
    };
  });
}

async function openCanvasFixture(page: Page): Promise<void> {
  await openFreshEditor(page);
  await page.evaluate(async () => {
    const canvas = document.createElement('canvas');
    canvas.width = 12;
    canvas.height = 4;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Cannot create the PNG fixture canvas.');

    const pixels = new Uint8ClampedArray(canvas.width * canvas.height * 4);
    for (let y = 0; y < canvas.height; y += 1) {
      for (let x = 0; x < canvas.width; x += 1) {
        const offset = (y * canvas.width + x) * 4;
        // Three adjacent samples: transparent checker, 50% alpha white, then opaque white.
        const alpha = x < 4 ? 0 : x < 8 ? 128 : 255;
        pixels.set([255, 255, 255, alpha], offset);
      }
    }
    context.putImageData(new ImageData(pixels, canvas.width, canvas.height), 0, 0);
    const api = (window as Window & {
      gimpshopAutomation?: { openImageDataUrl: (payload: { dataUrl: string; name: string }) => Promise<unknown> };
    }).gimpshopAutomation;
    if (!api) throw new Error('The editor automation bridge is unavailable.');
    await api.openImageDataUrl({ dataUrl: canvas.toDataURL('image/png'), name: 'theme-pixel-fixture.png' });

    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setHubOpen(false);
  });
  await expect(page.locator('.app-chrome')).toHaveAttribute('data-hub-open', 'false');
  await expect.poll(async () => page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    return editor.useEditorStore.getState().document?.name ?? null;
  })).toBe('theme-pixel-fixture');
  await settleRender(page);
}

test('mounted canvas keeps checker inside the document, composites in linear light, and tracks its theme surround', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openCanvasFixture(page);
  const points = await fixtureScreenPixels(page);
  await settleRender(page);

  const dark = await stableCanvasRaster(page);
  // The canvas is an exact crop, so these coordinates are canvas-local CSS px at DPR 1.
  expectRgb(rgbAt(dark, points.outside.x, points.outside.y), [0x12, 0x12, 0x12]);
  const darkChecker = [
    rgbAt(dark, points.transparentA.x, points.transparentA.y),
    rgbAt(dark, points.transparentB.x, points.transparentB.y),
  ];
  expect(darkChecker).toEqual(expect.arrayContaining([[0x2e, 0x2e, 0x2e], [0x3a, 0x3a, 0x3a]]));
  // A 50% white source over the dark checker must mix in linear light (~191), not gamma-space #808080.
  expectRgb(rgbAt(dark, points.halfWhite.x, points.halfWhite.y), [0xbf, 0xbf, 0xbf], 3);
  const opaqueDark = rgbAt(dark, points.opaqueWhite.x, points.opaqueWhite.y);
  expectRgb(opaqueDark, [255, 255, 255]);

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setAppearanceTheme('light');
  });
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await settleRender(page);
  const light = await stableCanvasRaster(page);

  // Outside the document is the theme's solid compositor backdrop, never checkerboard.
  expectRgb(rgbAt(light, points.outside.x, points.outside.y), [0xae, 0xb2, 0xb9]);
  const lightChecker = [
    rgbAt(light, points.transparentA.x, points.transparentA.y),
    rgbAt(light, points.transparentB.x, points.transparentB.y),
  ];
  expect(lightChecker).toEqual(expect.arrayContaining([[0x2e, 0x2e, 0x2e], [0x3a, 0x3a, 0x3a]]));
  expectRgb(rgbAt(light, points.halfWhite.x, points.halfWhite.y), [0xbf, 0xbf, 0xbf], 3);
  expectRgb(rgbAt(light, points.opaqueWhite.x, points.opaqueWhite.y), opaqueDark);
  browserErrors.assertClean();
});

test('personal accent changes leave stable action and control-border roles unchanged', async ({ page }) => {
  const browserErrors = collectBrowserErrors(page);
  await openFreshEditor(page);
  const before = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      accent: style.getPropertyValue('--accent').trim(),
      action: style.getPropertyValue('--action').trim(),
      borderControl: style.getPropertyValue('--border-control').trim(),
    };
  });

  await page.evaluate(async () => {
    const editor = await import('/src/state/editorStore.ts');
    editor.useEditorStore.getState().setAppearanceAccent('#f59e0b');
  });
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim()))
    .toBe('#f59e0b');
  const after = await page.evaluate(() => {
    const style = getComputedStyle(document.documentElement);
    return {
      accent: style.getPropertyValue('--accent').trim(),
      action: style.getPropertyValue('--action').trim(),
      borderControl: style.getPropertyValue('--border-control').trim(),
    };
  });

  expect(after.accent).not.toBe(before.accent);
  expect(after.action).toBe(before.action);
  expect(after.borderControl).toBe(before.borderControl);
  browserErrors.assertClean();
});

test('Graphite floating material has a solid reduced-transparency fallback', async ({ page }) => {
  await openFreshEditor(page);
  await page.locator('#project-hub').getByRole('button', { name: 'Start', exact: true }).click();
  await page.getByRole('button', { name: 'Open the layered sample document' }).click();
  await expect(page.locator('#project-hub')).toHaveCount(0);
  await page.getByRole('button', { name: 'File', exact: true }).first().click();
  const menu = page.getByRole('menu').first();
  await expect(menu).toBeVisible();
  const material = await menu.evaluate((element) => {
    const style = getComputedStyle(element);
    return { background: style.backgroundColor, blur: style.backdropFilter, radius: style.borderRadius };
  });
  expect(material.background).toContain('/ 0.85)');
  expect(material.blur).toBe('blur(20px)');
  expect(material.radius).toBe('10px');

  const cdp = await page.context().newCDPSession(page);
  try {
    await cdp.send('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-transparency', value: 'reduce' }],
    });
    await expect.poll(() => menu.evaluate((element) => {
      const style = getComputedStyle(element);
      return { background: style.backgroundColor, blur: style.backdropFilter };
    })).toEqual({ background: 'rgb(58, 58, 60)', blur: 'none' });
  } finally {
    await cdp.detach();
  }
});
