import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, rm, stat } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import type { IncomingMessage, ServerResponse } from 'node:http';
import type { ContactShadowPolicy } from '@/lib/selection/subjectBackgroundFill';
import type {
  AnalyzeSourceResponse,
  RenderCandidateRequest,
  RenderCandidateResponse,
  RenderCandidateSizeResult,
} from './editorRuntime';
import { ANALYSIS_CACHE_ENV_VAR } from './analysisCache';
import type { ImageToneAdjustment } from './toneMatch';
import type { PresentationMarkBinding } from './presentationFrameProgram';

export interface RenderedSizePayload extends RenderCandidateSizeResult {
  readonly rgba: Uint8Array;
  readonly canvasAlpha: Float32Array;
  readonly shadowFootprint: Uint8Array;
}

export interface RenderedCandidatePayload extends Omit<RenderCandidateResponse, 'renderedSizes' | 'transferMs'> {
  readonly sizes: readonly RenderedSizePayload[];
}

import { PersistentPhotoWorker, type WorkerLosses } from './batchSupervisor';
import { headlessLaunchOptions } from '../headlessBrowser/launchOptions.mjs';
import { builtEditorPage } from '../batchBuild/built';
import { EDITOR_PAGE_MODULE, editorPageSettings } from '../batchBuild/editorPage.mjs';
import { SOURCE_INSTEAD } from '../batchBuild/manifest.mjs';
import { serveBuiltPage, type PageServer } from '../batchBuild/pageServer';
import { loopbackOnlyProxy, startEgressSink, type EgressSink } from '../cli/loopbackEgress';

export interface CatalogueEditorSession {
  readonly startupMs: number;
  analyzeSource(input: {
    readonly bytes: Uint8Array;
    readonly fileName: string;
    readonly cacheKey: string;
    readonly hardwareTone?: true;
  }): Promise<AnalyzeSourceResponse>;
  renderCandidate(input: {
    readonly bytes: Uint8Array;
    readonly fileName: string;
    readonly cacheKey: string;
    readonly backgroundHex: string;
    readonly shadow: ContactShadowPolicy;
    readonly margin: number;
    readonly sizes: readonly Omit<RenderCandidateRequest['sizes'][number], 'outputPutUrl'>[];
    readonly baseline?: number;
    readonly toneAdjustment: ImageToneAdjustment | null;
    readonly markBinding: PresentationMarkBinding | null;
    readonly approvedCropAnchor?: RenderCandidateRequest['approvedCropAnchor'];
    readonly markSize?: RenderCandidateRequest['markSize'];
  }): Promise<RenderedCandidatePayload>;
  /** Names the photo the next calls are for, in worker-loss messages. */
  beginPhoto?(name: string): void;
  /** How many times this session sent a photo again after losing its worker. */
  workerRetries?(): number;
  close(): Promise<void>;
}

export type EditorWork =
  | { kind: 'start' }
  | { kind: 'analyze'; input: Parameters<CatalogueEditorSession['analyzeSource']>[0] }
  | { kind: 'render'; input: Parameters<CatalogueEditorSession['renderCandidate']>[0] };

export async function startSupervisedCatalogueEditorSession(losses?: WorkerLosses): Promise<CatalogueEditorSession> {
  const worker = new PersistentPhotoWorker<EditorWork, { startupMs: number } | AnalyzeSourceResponse | RenderedCandidatePayload>(
    'editor', undefined, undefined, losses);
  let photo = 'Editor start-up';
  try {
    const startup = await worker.request({ kind: 'start' }, photo);
    if (!('startupMs' in startup)) throw new Error('Editor worker did not start');
    return {
      startupMs: startup.startupMs,
      async analyzeSource(input) {
        const response = await worker.request({ kind: 'analyze', input }, photo);
        if (!('toneSample' in response)) throw new Error('Invalid editor analysis response');
        return response;
      },
      async renderCandidate(input) {
        const response = await worker.request({ kind: 'render', input }, photo);
        if (!('sizes' in response)) throw new Error('Invalid editor render response');
        return response;
      },
      beginPhoto: name => { photo = name; },
      workerRetries: () => worker.retryCount,
      close: () => worker.close(),
    };
  } catch (error) {
    await worker.close();
    throw error;
  }
}

function mimeForFileName(fileName: string): string {
  const ext = extname(fileName).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.png') return 'image/png';
  if (ext === '.webp') return 'image/webp';
  return 'application/octet-stream';
}

/** Header the page sends with each rendered size: the byte lengths of rgba, alpha and footprint (editorRuntime.ts). */
const OUTPUT_PART_LENGTHS_HEADER = 'x-catalogue-part-lengths';

/** Splits a rendered size's body into its three parts, or null when the declared lengths do not add up. */
function splitRenderedOutput(body: Buffer, header: string | string[] | undefined): [Uint8Array, Uint8Array, Uint8Array] | null {
  if (typeof header !== 'string' || !/^\d+,\d+,\d+$/u.test(header)) return null;
  const [rgbaLength, alphaLength, footprintLength] = header.split(',').map(Number) as [number, number, number];
  if (rgbaLength + alphaLength + footprintLength !== body.byteLength) return null;
  const part = (start: number, length: number) => new Uint8Array(body.buffer, body.byteOffset + start, length);
  return [part(0, rgbaLength), part(rgbaLength, alphaLength), part(rgbaLength + alphaLength, footprintLength)];
}

const transferStats = { renderedSizePosts: 0, transferMs: [] as number[] };

/** Rendered sizes received in this process, and the in-page transfer time of each render (tests read this). */
export function editorOutputTransferStats(): { readonly renderedSizePosts: number; readonly transferMs: readonly number[] } {
  return { renderedSizePosts: transferStats.renderedSizePosts, transferMs: [...transferStats.transferMs] };
}

export async function verifyHeadlessEditorAvailable(): Promise<void> {
  const executable = chromium.executablePath();
  await stat(executable);
}

/** The editor page straight from the source, translated by Vite as the browser asks for it. */
async function serveSourcePage(cacheDir: string, handle: (req: IncomingMessage, res: ServerResponse) => boolean): Promise<PageServer> {
  const { createServer } = await import('vite');
  const server = await createServer({
    ...editorPageSettings(process.cwd()),
    cacheDir,
    logLevel: 'silent',
    // No file watcher: Vite reloads the page when any tsconfig.json below the project changes, and the photo in hand is lost.
    server: { host: '127.0.0.1', port: 0, watch: null },
    plugins: [{
      name: 'catalogue-editor-loopback',
      configureServer(vite) {
        vite.middlewares.use((req, res, next) => { if (!handle(req, res)) next(); });
      },
    }],
  });
  try {
    await server.listen();
    const origin = server.resolvedUrls?.local[0];
    if (!origin) throw new Error('Local Vite loopback server unavailable.');
    return { origin, close: () => server.close() };
  } catch (error) {
    await server.close();
    throw error;
  }
}

export async function startCatalogueEditorSession(): Promise<CatalogueEditorSession> {
  const tStart = performance.now();
  const cacheRoot = resolve('node_modules/.cache/catalogue-editor');
  await mkdir(cacheRoot, { recursive: true });
  const cacheDir = await mkdtemp(resolve(cacheRoot, 'run-'));

  const sourceBlobs = new Map<string, { bytes: Uint8Array; mimeType: string }>();
  const outputBlobs = new Map<string, readonly [Uint8Array, Uint8Array, Uint8Array]>();

  /** The empty page and the photo and pixel transfers; false for anything else. */
  const handle = (req: IncomingMessage, res: ServerResponse): boolean => {
    const url = req.url ?? '';
    if (url === '/catalogue-editor.html') {
      res.setHeader('Content-Type', 'text/html');
      res.end('<!doctype html><title>Catalogue editor</title>');
      return true;
    }
    if (url.startsWith('/__catalogue/blob/')) {
      const key = url.slice('/__catalogue/blob/'.length);
      if (req.method === 'GET') {
        const entry = sourceBlobs.get(key);
        if (!entry) {
          res.statusCode = 404;
          res.end('missing');
          return true;
        }
        res.statusCode = 200;
        res.setHeader('Content-Type', entry.mimeType);
        res.setHeader('Content-Length', String(entry.bytes.byteLength));
        res.end(Buffer.from(entry.bytes.buffer, entry.bytes.byteOffset, entry.bytes.byteLength));
        return true;
      }
      if (req.method === 'POST') {
        const chunks: Buffer[] = [];
        req.on('data', (chunk: Buffer) => chunks.push(chunk));
        req.on('end', () => {
          const parts = splitRenderedOutput(Buffer.concat(chunks), req.headers[OUTPUT_PART_LENGTHS_HEADER]);
          if (!parts) {
            res.statusCode = 400;
            res.end('bad parts');
            return;
          }
          transferStats.renderedSizePosts += 1;
          outputBlobs.set(key, parts);
          res.statusCode = 200;
          res.end('ok');
        });
        req.on('error', () => {
          res.statusCode = 500;
          res.end('err');
        });
        return true;
      }
    }
    return false;
  };

  const built = builtEditorPage();
  const server = (built && await serveBuiltPage({ page: built, publicFolder: resolve('public'), moduleAddress: `/${EDITOR_PAGE_MODULE}`, handle }).catch((error: unknown) => {
    console.error(`The built editor page could not be served (${error instanceof Error ? error.message : String(error)}). ${SOURCE_INSTEAD}`);
    return null;
  })) || await serveSourcePage(cacheDir, handle);

  let browser: Browser | undefined;
  let egressSink: EgressSink | undefined;
  let page: Page;
  let origin = '';

  try {
    origin = server.origin;

    // Only this origin is reachable: everything else goes to a proxy that drops it. No request
    // interception, so the rendered-pixel POSTs are not copied through CDP as base64 (scripts/cli/loopbackEgress.ts).
    egressSink = await startEgressSink();
    browser = await chromium.launch({
      ...headlessLaunchOptions({
        channel: 'chromium',
        args: [
          '--enable-webgl',
          '--ignore-gpu-blocklist',
          '--force-color-profile=srgb',
          '--disable-background-networking',
          '--disable-component-update',
        ],
      }),
      proxy: loopbackOnlyProxy(origin, egressSink.port),
    });
    const context = await browser.newContext();
    page = await context.newPage();
    await page.goto(new URL('/catalogue-editor.html', origin).href);
    await page.evaluate(async cacheMb => {
      const mod = await (0, eval)('import("/scripts/catalogue/editorRuntime.ts")') as typeof import('./editorRuntime');
      await mod.warmCatalogueEditor(cacheMb);
    }, process.env[ANALYSIS_CACHE_ENV_VAR]);
  } catch (error) {
    await browser?.close();
    await egressSink?.close();
    await server.close();
    await rm(cacheDir, { recursive: true, force: true });
    throw error;
  }

  const startupMs = performance.now() - tStart;
  let closed = false;

  return {
    startupMs,
    async analyzeSource(input) {
      const token = randomUUID();
      sourceBlobs.set(token, { bytes: input.bytes, mimeType: mimeForFileName(input.fileName) });
      try {
        const blobUrl = new URL(`/__catalogue/blob/${token}`, origin).href;
        return await page.evaluate(async req => {
          const mod = await (0, eval)('import("/scripts/catalogue/editorRuntime.ts")') as typeof import('./editorRuntime');
          return mod.analyzeSourceInBrowser(req);
        }, { blobUrl, fileName: input.fileName, cacheKey: input.cacheKey, hardwareTone: input.hardwareTone });
      } finally {
        sourceBlobs.delete(token);
      }
    },

    async renderCandidate(input) {
      const inToken = randomUUID();
      sourceBlobs.set(inToken, { bytes: input.bytes, mimeType: mimeForFileName(input.fileName) });
      const sizeTokens = input.sizes.map(size => {
        const base = `${inToken}-${size.name}`;
        return {
          name: size.name,
          width: size.width,
          height: size.height,
          ...(size.markBox !== undefined ? { markBox: size.markBox } : {}),
          outputKey: `${base}-output`,
          outputPutUrl: new URL(`/__catalogue/blob/${base}-output`, origin).href,
        };
      });

      try {
        const blobUrl = new URL(`/__catalogue/blob/${inToken}`, origin).href;
        const response = await page.evaluate(async req => {
          const mod = await (0, eval)('import("/scripts/catalogue/editorRuntime.ts")') as typeof import('./editorRuntime');
          return mod.renderCandidateInBrowser(req);
        }, {
          blobUrl,
          fileName: input.fileName,
          cacheKey: input.cacheKey,
          backgroundHex: input.backgroundHex,
          shadow: input.shadow,
          margin: input.margin,
          ...(input.baseline !== undefined ? { baseline: input.baseline } : {}),
          sizes: sizeTokens.map(s => ({
            name: s.name,
            width: s.width,
            height: s.height,
            ...(s.markBox !== undefined ? { markBox: s.markBox } : {}),
            outputPutUrl: s.outputPutUrl,
          })),
          toneAdjustment: input.toneAdjustment,
          markBinding: input.markBinding,
          approvedCropAnchor: input.approvedCropAnchor,
          markSize: input.markSize,
        });

        transferStats.transferMs.push(response.transferMs);
        const sizes: RenderedSizePayload[] = response.renderedSizes.map((resSize, idx) => {
          const parts = outputBlobs.get(sizeTokens[idx]!.outputKey);
          if (!parts) throw new Error(`Missing rendered binary payload for size ${resSize.name}`);
          const [rgba, alphaBytes, shadowFootprint] = parts;
          const alignedAlpha = alphaBytes.byteOffset % 4 === 0
            ? new Float32Array(alphaBytes.buffer, alphaBytes.byteOffset, alphaBytes.byteLength / 4)
            : new Float32Array(alphaBytes.slice().buffer);
          return {
            ...resSize,
            rgba,
            canvasAlpha: alignedAlpha,
            shadowFootprint,
          };
        });

        return {
          width: response.width,
          height: response.height,
          colorProfile: response.colorProfile,
          segmentationStatus: response.segmentationStatus,
          segmentationReason: response.segmentationReason,
          ...(response.holdReason ? { holdReason: response.holdReason } : {}),
          cutoutMethod: response.cutoutMethod,
          sourceBorderContact: response.sourceBorderContact,
          sourceCutoutCoverage: response.sourceCutoutCoverage,
          sourceCutoutNormBbox: response.sourceCutoutNormBbox,
          sourceEnvelope: response.sourceEnvelope,
          timingsMs: response.timingsMs,
          sizes,
        };
      } finally {
        sourceBlobs.delete(inToken);
        for (const s of sizeTokens) outputBlobs.delete(s.outputKey);
      }
    },

    async close() {
      if (closed) return;
      closed = true;
      sourceBlobs.clear();
      outputBlobs.clear();
      try {
        await page.evaluate(async () => {
          const mod = await (0, eval)('import("/scripts/catalogue/editorRuntime.ts")') as typeof import('./editorRuntime');
          mod.disposeCatalogueEditor();
        }).catch(() => undefined);
      } finally {
        try {
          await browser?.close();
        } finally {
          await egressSink?.close();
          await server.close();
          await rm(cacheDir, { recursive: true, force: true });
        }
      }
    },
  };
}
