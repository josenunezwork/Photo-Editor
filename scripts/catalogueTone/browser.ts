import { randomUUID } from 'node:crypto';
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

/** Loopback routes on the renderer's own Vite origin: the page GETs source pixels and masks and POSTs the result. */
const TONE_IN_PATH = '/__tone/in/';
const TONE_OUT_PATH = '/__tone/out/';

const transferStats = { blobUploads: 0 };

/**
 * Rendered results received as one Blob body in this process (tests read this). Chromium uploads a Blob to the
 * loopback origin several times faster than an ArrayBuffer body, and both beat base64 through page.evaluate.
 */
export function toneTransferStats(): { readonly blobUploads: number } {
  return { blobUploads: transferStats.blobUploads };
}

export async function startRenderer(): Promise<ToneRenderer> {
  const cacheRoot = resolve('node_modules/.cache/catalogue-tone');
  await mkdir(cacheRoot, { recursive: true });
  const cacheDir = await mkdtemp(resolve(cacheRoot, 'run-'));
  // Per render: input buffers by token, and the one expected result (token -> byte length, then the bytes).
  const inputs = new Map<string, Uint8Array>();
  const outputs = new Map<string, { readonly length: number; bytes: Uint8Array | null }>();
  const server = await createServer({ configFile: false, root: process.cwd(), cacheDir, logLevel: 'silent', resolve: { alias: { '@': resolve('src') } },
    // No file watcher: Vite reloads the page when any tsconfig.json below the project changes, and the photo in hand is lost.
    server: { host: '127.0.0.1', port: 0, watch: null }, plugins: [{ name: 'tone-document', configureServer(vite) {
      vite.middlewares.use((req, res, next) => { if (req.url !== '/tone.html') return next(); res.setHeader('Content-Type', 'text/html'); res.end('<!doctype html><title>Catalogue tone</title>'); });
      vite.middlewares.use((req, res, next) => {
        const url = req.url ?? '';
        if (req.method === 'GET' && url.startsWith(TONE_IN_PATH)) {
          const bytes = inputs.get(url.slice(TONE_IN_PATH.length));
          if (!bytes) { res.statusCode = 404; res.end(); return; }
          res.setHeader('Content-Type', 'application/octet-stream');
          res.end(bytes);
          return;
        }
        if (req.method === 'POST' && url.startsWith(TONE_OUT_PATH)) {
          const target = outputs.get(url.slice(TONE_OUT_PATH.length));
          if (!target || target.bytes) { res.statusCode = 404; res.end(); return; }
          const chunks: Buffer[] = [];
          let total = 0;
          req.on('data', (chunk: Buffer) => { total += chunk.byteLength; if (total <= target.length) chunks.push(chunk); });
          req.on('end', () => {
            if (total !== target.length) { res.statusCode = 413; res.end(); return; }
            const merged = Buffer.concat(chunks);
            target.bytes = new Uint8Array(merged.buffer, merged.byteOffset, merged.byteLength);
            transferStats.blobUploads += 1;
            res.statusCode = 200;
            res.end('ok');
          });
          return;
        }
        next();
      });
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
      const token = randomUUID();
      const maskTokens = (masked ?? []).map((_, index) => `${token}-mask-${index.toString()}`);
      inputs.set(token, source.rgba);
      masked?.forEach((item, index) => inputs.set(maskTokens[index]!, item.mask));
      if (output) outputs.set(token, { length: source.width * source.height * 4, bytes: null });
      try {
        const result = await page.evaluate(async args => {
          const module = await (0, eval)('import("/scripts/catalogueTone/renderer.ts")') as typeof import('./renderer');
          const bytes = async (url: string) => {
            const response = await fetch(url);
            if (!response.ok) throw new Error(`Tone input unavailable (${response.status.toString()})`);
            return new Uint8Array(await response.arrayBuffer());
          };
          const rgba = await bytes(args.inUrl + args.token);
          const masked = await Promise.all(args.masked.map(async item => ({ ...item, mask: await bytes(args.inUrl + item.maskToken) })));
          const rendered = module.render({ width: args.width, height: args.height, rgba, operations: args.operations, output: args.output, region: args.region, masked: args.masked.length ? masked : undefined });
          if (rendered.rgba) {
            // One Blob body: the Blob takes its own copy, and Chromium sends it far faster than an ArrayBuffer body.
            const post = await fetch(args.outUrl + args.token, { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: new Blob([rendered.rgba as Uint8Array<ArrayBuffer>]) });
            if (!post.ok) throw new Error(`Tone result upload failed (${post.status.toString()})`);
          }
          return { statistics: rendered.statistics, backdropStatistics: rendered.backdropStatistics, posted: rendered.rgba !== null };
        }, { width: source.width, height: source.height, token, inUrl: TONE_IN_PATH, outUrl: TONE_OUT_PATH, operations: [...operations], output, region,
          masked: (masked ?? []).map(({ mask: _mask, ...item }, index) => ({ ...item, maskToken: maskTokens[index]! })) });
        const posted = result.posted ? outputs.get(token)?.bytes : null;
        if (result.posted && !posted) throw new Error('Tone result upload missing');
        return { statistics: result.statistics, backdropStatistics: result.backdropStatistics, rgba: posted ?? (output ? source.rgba : null) };
      } finally {
        inputs.delete(token);
        for (const maskToken of maskTokens) inputs.delete(maskToken);
        outputs.delete(token);
      }
    },
    async close() { try { await browser!.close(); } finally { await egressSink!.close(); await server.close(); await rm(cacheDir, { recursive: true, force: true }); } },
  };
}
