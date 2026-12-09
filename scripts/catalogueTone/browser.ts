import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { createServer } from 'vite';
import type { PhotoStatistics } from '@/lib/automation/agent/creativePartner/photoStatistics';
import type { CreativeAssignmentOperationValueV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import type { ToneRegion } from './toneDocument';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { loopbackOnlyProxy, startEgressSink, type EgressSink } from '../cli/loopbackEgress';

export interface MaskedToneRegion extends ToneRegion { readonly mask: Uint8Array }
export interface ToneRenderer {
  render(source: { width: number; height: number; rgba: Uint8Array }, operations: readonly CreativeAssignmentOperationValueV1[], output: boolean, region?: { x: number; y: number; width: number; height: number }, masked?: readonly MaskedToneRegion[]): Promise<{ statistics: PhotoStatistics; backdropStatistics: PhotoStatistics | null; rgba: Uint8Array | null }>;
  close(): Promise<void>;
}
export async function startRenderer(): Promise<ToneRenderer> {
  const cacheRoot = resolve('node_modules/.cache/catalogue-tone');
  await mkdir(cacheRoot, { recursive: true });
  const cacheDir = await mkdtemp(resolve(cacheRoot, 'run-'));
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir, logLevel: 'silent', resolve: { alias: { '@': resolve('src') } },
    server: { host: '127.0.0.1', port: 0 }, plugins: [{ name: 'tone-document', configureServer(vite) {
      vite.middlewares.use((req, res, next) => { if (req.url !== '/tone.html') return next(); res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Catalogue tone</title>'); });
    } }] });
  let browser: Browser | undefined; let egressSink: EgressSink | undefined; let page: Page;
  try {
    await server.listen();
    const origin = server.resolvedUrls?.local[0]; if (!origin) throw new Error('Local renderer unavailable');
    // Only the Vite origin is reachable; everything else goes to a proxy that drops it, with no request interception
    // pausing each module load over CDP (scripts/cli/loopbackEgress.ts).
    egressSink = await startEgressSink();
    browser = await chromium.launch({ ...headlessLaunchOptions({ channel: 'chromium', args: ['--enable-webgl', '--ignore-gpu-blocklist'] }), proxy: loopbackOnlyProxy(origin, egressSink.port) });
    page = await browser.newPage();
    await page.goto(new URL('/tone.html', origin).href);
  } catch (error) { await browser?.close(); await egressSink?.close(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); throw error; }
  return {
    async render(source, operations, output, region, masked) {
      const result = await page.evaluate(async args => {
        const module = await (0, eval)('import("/scripts/catalogueTone/renderer.ts")') as typeof import('./renderer');
        return module.render(args);
      }, { width: source.width, height: source.height, rgba: Buffer.from(source.rgba).toString('base64'), operations: [...operations], output, region,
        masked: masked?.map(item => ({ ...item, mask: Buffer.from(item.mask).toString('base64') })) });
      return { statistics: result.statistics, backdropStatistics: result.backdropStatistics, rgba: result.rgba ? new Uint8Array(Buffer.from(result.rgba, 'base64')) : output ? source.rgba : null };
    },
    async close() { try { await browser!.close(); } finally { await egressSink!.close(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); } },
  };
}
