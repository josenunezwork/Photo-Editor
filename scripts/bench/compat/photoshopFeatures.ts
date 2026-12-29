/**
 * What becomes of each thing a Photoshop file can hold. Makes one small file per feature (`photoshopCases.ts`), draws it from
 * its layers with the editor's own reader and renderer in headless Chromium, writes it back and reads it again, and compares
 * with the flattened picture in the file. With psd-tools installed it is drawn by that too, as an independent judge.
 *
 *   npx vite-node scripts/bench/compat/photoshopFeatures.ts [-- --python <python with psd-tools>] [--dir <folder of own .psd files>]
 *
 * Numbers are the mean difference per channel in steps of 255, on what lies on black. Output: `.tmp/bench/photoshop/`.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, parse, resolve } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

import { headlessLaunchOptions } from '../../headlessBrowser/launchOptions.mjs';
import { refuseHeldOutPath } from './manifest';
import { photoshopCases } from './photoshopCases';

const ROOT = resolve(import.meta.dirname, '../../..');
const OUT = join(ROOT, '.tmp/bench/photoshop');
const PAGE = '/photoshop-features.html';

export interface Drawn {
  readonly error?: string;
  readonly width?: number;
  readonly height?: number;
  readonly drawn?: string;
  readonly inFile?: string | null;
  readonly again?: string;
  readonly againError?: string;
  readonly layers?: readonly string[];
  readonly told?: readonly string[];
  readonly toldOnSave?: readonly string[];
}

/** Runs in the page, so it must not use anything from outside. */
async function drawInPage(b64: string): Promise<Drawn> {
  const load = <T>(path: string) => (0, eval)(`import(${JSON.stringify(path)})`) as Promise<T>;
  const { loadPhotoshop } = await load<typeof import('@/lib/project/photoshopLoader')>('/src/lib/project/photoshopLoader.ts');
  const { Compositor } = await load<typeof import('@/engine/Compositor')>('/src/engine/Compositor.ts');
  const toB64 = (bytes: Uint8Array | Uint8ClampedArray): string => {
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
    return btoa(text);
  };
  const photoshop = await loadPhotoshop();
  const draw = (bytes: Uint8Array) => {
    const parsed = photoshop.parsePhotoshopBuffer(bytes);
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 64;
    canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false });
    const compositor = new Compositor(canvas);
    for (const layer of parsed.document.layers) {
      const asset = parsed.layerAssets[layer.id], mask = parsed.maskAssets[layer.id];
      if (layer.type === 'raster') { if (asset) compositor.uploadPixelsToLayer(layer.id, asset.width, asset.height, asset.data); }
      else if (mask) compositor.resources.ensureLayerSourceTexture(layer);
      if (mask) compositor.resources.uploadMaskDataTopDown(layer.id, mask.width, mask.height, mask.data);
    }
    return { parsed, compositor, picture: compositor.readCompositePixelsSrgb(parsed.document) };
  };
  try {
    const first = draw(Uint8Array.from(atob(b64), (character) => character.charCodeAt(0)));
    const { parsed, compositor, picture } = first;
    const result = {
      width: picture.width, height: picture.height, drawn: toB64(picture.data), inFile: parsed.compositeAsset ? toB64(parsed.compositeAsset.data) : null,
      layers: parsed.document.layers.map((layer) => `${layer.type}:${layer.name}`),
      told: parsed.warnings.map(({ code, loses }) => (loses ? `${code} (${loses})` : code)),
    };
    try {
      const saved = photoshop.createPhotoshopDocument({ document: parsed.document, readLayerPixels: (layer) => compositor.readLayerPixelsSrgb(layer), readMaskPixels: (layer) => compositor.readMaskPixelsSrgb(layer), readMergedPixels: () => picture });
      const second = draw(saved.data);
      const again = toB64(second.picture.data);
      second.compositor.dispose();
      return { ...result, again, toldOnSave: saved.warnings.map(({ code }) => code) };
    } catch (error) {
      return { ...result, againError: String(error) };
    } finally { compositor.dispose(); }
  } catch (error) {
    return { error: String(error) };
  }
}

function difference(a: Uint8Array | null, b: Uint8Array | null): number | null {
  if (!a || !b || a.length !== b.length) return null;
  let sum = 0;
  for (let at = 0; at < a.length; at += 4) for (let c = 0; c < 3; c += 1) sum += Math.abs(a[at + c]! * a[at + 3]! - b[at + c]! * b[at + 3]!) / 255;
  return Math.round(sum / (a.length * 0.75) * 10) / 10;
}

const argument = (name: string): string | undefined => {
  const at = process.argv.indexOf(name);
  return at < 0 ? undefined : process.argv[at + 1];
};
const fromB64 = (text: string | null | undefined): Uint8Array | null => (text ? new Uint8Array(Buffer.from(text, 'base64')) : null);

async function main(): Promise<void> {
  const python = argument('--python'), own = argument('--dir');
  const known = new Set<string>();
  const areas = new Map<string, string>();
  let folder = OUT;
  if (own) {
    refuseHeldOutPath(own);
    folder = resolve(own);
  } else {
    rmSync(OUT, { recursive: true, force: true });
    mkdirSync(OUT, { recursive: true });
    for (const made of photoshopCases()) {
      writeFileSync(join(OUT, `${made.name}.psd`), made.bytes);
      areas.set(made.name, made.area);
      if (made.picture) known.add(made.name);
    }
  }
  const files = readdirSync(folder).filter((name) => /\.ps[db]$/i.test(name)).sort();
  if (python) execFileSync(python, [join(import.meta.dirname, 'photoshopJudge.py'), folder], { stdio: 'inherit' });
  const judged = python ? JSON.parse(readFileSync(join(folder, 'judge.json'), 'utf8')) as Record<string, { error?: string }> : {};

  const server = await createServer({
    configFile: join(ROOT, 'vite.config.ts'), root: ROOT, cacheDir: join(ROOT, '.tmp/bench/photoshop-vite'), logLevel: 'error',
    server: { host: '127.0.0.1', port: Number(argument('--port') ?? 8596), strictPort: true, watch: null },
    plugins: [{
      name: 'photoshop-features-page',
      configureServer(vite) {
        vite.middlewares.use((request, response, next) => {
          if (request.url === PAGE) { response.setHeader('Content-Type', 'text/html'); response.end('<!doctype html><title>Photoshop features</title>'); return; }
          next();
        });
      },
    }],
  });
  const rows: Record<string, unknown>[] = [];
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch(headlessLaunchOptions({ channel: 'chromium', args: ['--enable-webgl', '--ignore-gpu-blocklist', '--force-color-profile=srgb'] }));
    const page = await browser.newPage();
    await page.addInitScript(() => { (globalThis as { __name?: unknown }).__name = (f: unknown) => f; });
    await page.goto(server.resolvedUrls!.local[0]!.replace(/\/$/, '') + PAGE);
    for (const file of files) {
      const { name } = parse(file);
      let result: Drawn = { error: 'not run' };
      // The first imports may make Vite optimize dependencies and load the page anew.
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try { result = await page.evaluate(drawInPage, readFileSync(join(folder, file)).toString('base64')); break; }
        catch (error) { result = { error: String(error).split('\n')[0]! }; await page.waitForTimeout(1500); }
      }
      const ours = fromB64(result.drawn), hasPicture = own !== undefined || known.has(name);
      const inFile = hasPicture ? fromB64(result.inFile) : null;
      let judge: Uint8Array | null = null;
      try { judge = python && !judged[name]?.error ? new Uint8Array(readFileSync(join(folder, `${name}.judge.rgba`))) : null; } catch { /* It drew nothing. */ }
      if (ours) writeFileSync(join(folder, `${name}.ours.rgba`), ours);
      rows.push({
        name, area: areas.get(name) ?? '', oursToFile: difference(ours, inFile), judgeToFile: difference(judge, inFile), oursToJudge: difference(ours, judge),
        savedAndReadAgain: difference(ours, fromB64(result.again)), layers: result.layers, told: result.told, toldOnSave: result.toldOnSave,
        error: result.error ?? result.againError, judgeError: judged[name]?.error, width: result.width, height: result.height,
      });
    }
  } finally {
    await browser?.close();
    await server.close();
  }
  writeFileSync(join(folder, 'features.json'), JSON.stringify(rows, null, 1) + '\n');
  const cell = (value: unknown): string => (value === null || value === undefined ? '–' : String(value));
  console.log('| file | ours to file | judge to file | ours to judge | saved again | told |\n| --- | --- | --- | --- | --- | --- |');
  for (const row of rows) console.log(`| ${[row.name, row.oursToFile, row.judgeToFile, row.oursToJudge, row.savedAndReadAgain, row.error ?? ((row.told as string[] | undefined) ?? []).join(', ')].map(cell).join(' | ')} |`);
}

await main();
