import { chromium } from 'playwright';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { createRequire } from 'node:module';

const FLAGS = ['--disable-background-networking', '--disable-component-update', '--disable-default-apps', '--force-color-profile=srgb', '--disable-gpu'];
const require = createRequire(import.meta.url);
let completed = false, ownedBrowserPid = 0;
const stop = () => {
  if (ownedBrowserPid) try { process.kill(-ownedBrowserPid, 'SIGKILL'); } catch { /* The owned group may already have exited. */ }
  // Playwright's pinned exit hook also owns startup processes before CDP registration.
  process.exit(1);
};
const watchdog = setTimeout(stop, 40_000);
process.once('disconnect', () => { if (!completed) stop(); });
process.once('message', async message => {
  let browser;
  try {
    const { bytes, width, height } = message;
    if (!Buffer.isBuffer(bytes) || bytes.length > 32 * 1024 ** 2 || !Number.isInteger(width) || !Number.isInteger(height)
      || width < 1 || height < 1 || width > 8192 || height > 8192 || width * height > 16_000_000) throw new Error('worker-input');
    const executable = chromium.executablePath(), hash = createHash('sha256');
    for await (const chunk of createReadStream(executable)) hash.update(chunk);
    browser = await chromium.launch({ executablePath: executable, headless: true, timeout: 15_000, args: FLAGS });
    const control = await browser.newBrowserCDPSession();
    const { processInfo } = await control.send('SystemInfo.getProcessInfo');
    const browserProcess = processInfo.find(p => p.type === 'browser');
    if (!browserProcess || !Number.isSafeInteger(browserProcess.id) || browserProcess.id < 2) throw new Error('browser-process-identity');
    ownedBrowserPid = browserProcess.id;
    await new Promise((resolve, reject) => {
      process.once('message', ack => ack === 'owned' ? resolve() : reject(new Error('ownership-ack')));
      process.send({ kind: 'browser-ready', pid: browserProcess.id });
    });
    await control.detach();
    const renderer = { browser: 'pinned-chromium', version: browser.version(), executableSha256: hash.digest('hex'),
      playwright: require('playwright/package.json').version, platform: process.platform, arch: process.arch, flags: FLAGS };
    const context = await browser.newContext({ offline: true, serviceWorkers: 'block', acceptDownloads: false });
    let attempts = 0;
    await context.route('**/*', route => { attempts++; return route.abort(); });
    const page = await context.newPage();
    await page.setContent('<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src \'none\'; img-src blob:; connect-src \'none\';">');
    const rgba = await page.evaluate(async ({ encoded, width, height }) => {
      const binary = atob(encoded), data = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) data[i] = binary.charCodeAt(i);
      const bitmap = await createImageBitmap(new Blob([data], { type: 'image/jpeg' }), {
        imageOrientation: 'from-image', colorSpaceConversion: 'default', premultiplyAlpha: 'none',
      });
      let canvas;
      try {
        if (bitmap.width !== width || bitmap.height !== height) throw new Error('dimensions');
        canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
        const ctx = canvas.getContext('2d', { colorSpace: 'srgb', willReadFrequently: true });
        if (!ctx || ctx.getContextAttributes().colorSpace !== 'srgb') throw new Error('srgb-context');
        ctx.drawImage(bitmap, 0, 0);
        const pixels = ctx.getImageData(0, 0, width, height, { colorSpace: 'srgb' }).data;
        let text = '';
        for (let at = 0; at < pixels.length; at += 32768) text += String.fromCharCode(...pixels.subarray(at, at + 32768));
        return btoa(text);
      } finally { bitmap.close(); if (canvas) { canvas.width = 0; canvas.height = 0; } }
    }, { encoded: bytes.toString('base64'), width, height });
    if (attempts || rgba.length > Math.ceil(width * height * 4 / 3) * 4) throw new Error('worker-result');
    const pixels = Buffer.from(rgba, 'base64');
    if (pixels.length !== width * height * 4) throw new Error('pixel-size');
    for (let i = 3; i < pixels.length; i += 4) if (pixels[i] !== 255) throw new Error('opaque-only');
    await context.close(); await browser.close(); browser = undefined;
    process.send({ renderer, pixels, deniedNetworkAttempts: attempts }, error => {
      if (error) stop(); completed = true; clearTimeout(watchdog); process.disconnect();
    });
  } catch {
    stop();
  }
});
