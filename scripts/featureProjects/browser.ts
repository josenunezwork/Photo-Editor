import { chromium, type Page } from 'playwright';
import { mkdtemp, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Layer } from '@/model/Layer';
import type { renderTextToPixels } from '@/lib/text/text';
import type { renderVectorToPixels } from '@/lib/vector/vector';
import { demand } from '../productFeatures/contract';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';

export const EDITOR_SHA = 'e5c23fea3afbaca3077632a70ce76536dc58b2fe';
export const EDITOR_STORE_SHA256 = '146c87e5939a952ae2cc1199bf48326b08f72822d7e0a03f558a65e835413a8c';
export type Backend = 'metal' | 'swiftshader';
export async function editorIdentity(page: Page) {
  const source = await page.evaluate(async () => {
    const path = '/src/state/editorStore.ts?raw&nativeCheck=' + crypto.randomUUID();
    const value = await (new Function('path', 'return import(path)'))(path) as { default: string };
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value.default)))].map(b => b.toString(16).padStart(2, '0')).join('');
  });
  demand(source === EDITOR_STORE_SHA256, 'reviewed native vector editor source mismatch');
  return { revision: EDITOR_SHA, editorStoreSha256: source };
}
export async function openEditor(url: string, backend: Backend = 'metal') {
  const profile = await mkdtemp(join(await realpath(tmpdir()), 'feature-project-browser-'));
  const args = ['--enable-webgl', '--ignore-gpu-blocklist', '--disable-background-networking', '--disable-component-update', '--disable-default-apps'];
  const context = await chromium.launchPersistentContext(profile, { ...headlessLaunchOptions({ channel: 'chromium', args, env: backend === 'swiftshader' ? { GIMPSHOP_BROWSER_GPU: '0' } : process.env }),
    serviceWorkers: 'block', viewport: { width: 1600, height: 1100 }, deviceScaleFactor: 1, acceptDownloads: true });
  const close = async () => { await context.close(); await rm(profile, { recursive: true, force: true }); };
  try {
    const blocked: string[] = [], errors: string[] = [];
    await context.route('**/*', route => {
      const origin = new URL(route.request().url()).origin;
      if (origin === url) return route.continue();
      blocked.push(origin); return route.abort();
    });
    const page = context.pages()[0]!;
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 30_000 });
    await page.locator('input[type="file"][accept*=".gimpshop"]').waitFor({ state: 'attached', timeout: 60_000 });
    const source = await editorIdentity(page);
    const cdp = await context.browser()!.newBrowserCDPSession();
    const gpu = await cdp.send('SystemInfo.getInfo');
    const version = await cdp.send('Browser.getVersion');
    const renderer = String(gpu.gpu.auxAttributes?.glRenderer ?? '');
    demand(renderer.includes(backend === 'metal' ? 'Metal' : 'SwiftShader'), `actual CDP renderer does not match ${backend}: ${renderer}`);
    demand(!errors.length, `reviewed editor boot failed: ${errors.join('; ')}`);
    return { browser: { close }, context, page, blocked, errors,
      environment: { ...source, backend, renderer, version: version.product, args, deviceScaleFactor: 1 } };
  } catch (error) { await close(); throw error; }
}

/** Local installed-face proof precedes loading the private comparison face. */
export async function calibrate(page: Page, font: Buffer, strings: Array<{ text: string; size: number }>) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('DOM.enable'); await cdp.send('CSS.enable');
  const results = [];
  for (const { text, size } of strings) {
    await page.evaluate(async ({ text, size }) => {
      await document.fonts.load(`700 ${size}px Arial`, text);
      const node = document.createElement('span'); node.id = 'feature-project-font-calibration';
      node.textContent = text;
      Object.assign(node.style, { font: `700 ${size}px Arial`, whiteSpace: 'pre', position: 'fixed', left: '-10000px' });
      document.body.append(node); node.getBoundingClientRect();
    }, { text, size });
    const { root } = await cdp.send('DOM.getDocument');
    const { nodeId } = await cdp.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#feature-project-font-calibration' });
    const { fonts } = await cdp.send('CSS.getPlatformFontsForNode', { nodeId });
    await page.locator('#feature-project-font-calibration').evaluate(node => node.remove());
    demand(fonts.length === 1 && !fonts[0]!.isCustomFont && fonts[0]!.postScriptName === 'Arial-BoldMT', 'installed Arial Bold is absent or substituted; install the licensed matching face before edit/replay');
    results.push({ text, size, fonts });
  }
  const pixels = await page.evaluate(async ({ base64, strings }) => {
    const bytes = Uint8Array.from(atob(base64), ch => ch.charCodeAt(0));
    const face = new FontFace('FeatureProjectCalibration', bytes.buffer, { weight: '400' });
    await face.load(); document.fonts.add(face);
    try {
      return strings.map(({ text, size }) => {
        const draw = (font: string) => {
          const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 180;
          const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
          ctx.font = font; ctx.fontKerning = 'normal'; ctx.textBaseline = 'alphabetic'; ctx.fillText(text, 16, 120);
          return { data: ctx.getImageData(0, 0, 1600, 180).data, advance: ctx.measureText(text).width };
        };
        const actual = draw(`700 ${size}px Arial`), expected = draw(`${size}px FeatureProjectCalibration`);
        let changedAlpha = 0, maxAlpha = 0, ink = 0;
        for (let p = 3; p < actual.data.length; p += 4) {
          if (actual.data[p]) ink++;
          const d = Math.abs(actual.data[p]! - expected.data[p]!); if (d) changedAlpha++; maxAlpha = Math.max(maxAlpha, d);
        }
        return { text, size, changedAlpha, maxAlpha, ink, actualAdvance: actual.advance, suppliedAdvance: expected.advance };
      });
    } finally { document.fonts.delete(face); }
  }, { base64: font.toString('base64'), strings });
  demand(pixels.every(p => p.changedAlpha === 0 && p.ink > 0 && p.actualAdvance < 1568 && p.actualAdvance === p.suppliedAdvance), 'installed Arial Bold pixels differ from the approved supplied face; no editable archive released');
  return { platform: results, pixels };
}

export async function topFromBaseline(page: Page, text: string, size: number, baseline: number) {
  return page.evaluate(({ text, size, baseline }) => {
    const ctx = document.createElement('canvas').getContext('2d')!;
    ctx.font = `700 ${size}px Arial`; ctx.textBaseline = 'alphabetic';
    const a = ctx.measureText(text).actualBoundingBoxAscent;
    ctx.textBaseline = 'top'; const b = ctx.measureText(text).actualBoundingBoxAscent;
    return baseline - (a - b);
  }, { text, size, baseline });
}

export async function nativePixels(page: Page, layer: Layer): Promise<Buffer> {
  const base64 = await page.evaluate(async ({ layer }) => {
    const textPath = '/src/lib/text/text.ts', vectorPath = '/src/lib/vector/vector.ts';
    const pixels = layer.text
      ? ((await (new Function('path', 'return import(path)'))(textPath)) as { renderTextToPixels: typeof renderTextToPixels }).renderTextToPixels(layer.text, layer.size.w, layer.size.h)
      : ((await (new Function('path', 'return import(path)'))(vectorPath)) as { renderVectorToPixels: typeof renderVectorToPixels }).renderVectorToPixels(layer.vector!, layer.size.w, layer.size.h);
    let binary = '';
    for (let p = 0; p < pixels.length; p += 32768) binary += String.fromCharCode(...pixels.subarray(p, p + 32768));
    return btoa(binary);
  }, { layer });
  return Buffer.from(base64, 'base64');
}

/** Compare supplied and installed faces in the editor's actual rasterizer and backend. */
export async function nativeTextCalibration(page: Page, font: Buffer, layer: Layer) {
  const result = await page.evaluate(async ({ layer, base64 }) => {
    const path = '/src/lib/text/text.ts';
    const { renderTextToPixels } = await (new Function('path', 'return import(path)'))(path) as { renderTextToPixels: typeof import('@/lib/text/text').renderTextToPixels };
    const face = new FontFace('FeatureProjectNativeCalibration', Uint8Array.from(atob(base64), c => c.charCodeAt(0)).buffer, { weight: '700' });
    await face.load(); document.fonts.add(face);
    try {
      const actual = renderTextToPixels(layer.text!, layer.size.w, layer.size.h);
      const supplied = renderTextToPixels({ ...layer.text!, fontFamily: 'FeatureProjectNativeCalibration' }, layer.size.w, layer.size.h);
      let changedAlpha = 0, changedRgb = 0;
      for (let i = 0; i < actual.length; i++) if (actual[i] !== supplied[i]) { if (i % 4 === 3) changedAlpha++; else changedRgb++; }
      return { changedAlpha, changedRgb };
    } finally { document.fonts.delete(face); }
  }, { layer, base64: font.toString('base64') });
  demand(result.changedAlpha === 0 && result.changedRgb === 0, 'actual editor installed/supplied native glyph mismatch');
  return result;
}
