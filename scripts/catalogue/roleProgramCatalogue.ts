import { fork, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { constants as fsConstants, readFileSync } from 'node:fs';
import { lstat, mkdir, open, readdir, realpath, rm, writeFile } from 'node:fs/promises';
import { availableParallelism, freemem } from 'node:os';
import { basename, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseImageMetadataDimensionsFromPrefix } from '@/lib/image/fastHeaderProbe';
import {
  buildCatalogueFramingRoleProgram,
  compileMethodV6ToRoleProgram,
  digestRoleProgram,
  parseRoleProgram,
} from '@/lib/automation/generalImage/roleProgram';
import {
  createFallbackCataloguePorts,
  InMemoryLayerRenderCache,
  renderRoleProgramCataloguePhoto,
  summarizeRoleProgramCatalogue,
  type CataloguePhotoInput,
  type RoleProgramCatalogueContext,
  type RunRoleProgramCatalogueResult,
} from '@/lib/automation/generalImage/catalogueLayerRunner';
import {
  createBrandMarkLearner,
  downscaleForBrandMarkLearning,
  type BrandMarkRaster,
  type BrandMarkSet,
} from '@/lib/automation/generalImage/methodBrandMarks';
import {
  measureSourceExposureLog2,
  summarizeCatalogueSet,
} from '@/lib/automation/generalImage/catalogueSetSummary';
import { GENERAL_IMAGE_LIMITS } from '@/lib/automation/generalImage/generalImageLimits';
import { releaseGeneralImagePixelStringCache } from '@/lib/automation/generalImage/pixelStringCache';
import type { Raster } from '@/lib/automation/generalImage/layerProgramTypes';
import type {
  CataloguePhotoRunResult,
  CatalogueSetSummary,
  LayerProgramCataloguePorts,
  RoleProgram,
  RoleProgramParameters,
  RoleProgramRuntimeTier,
} from '@/lib/automation/generalImage/roleProgramTypes';
import { encodePngBytes } from '../engine-eval/imageIo';
import { decodeSource, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { firstSameFile } from './nameOnDisk';
import { publishNewFile } from './publishNewFile';
import { readRegularMethodFile } from './methodFileIO';
import { decodeSourceSrgbCached, decodedSourceCacheForkEnv, resolveCatalogueSubject } from './localMethod';
import { runOrderedMethodBatch } from './methodBatch';
import { methodWorkerCount } from './methodWorker';
import { loadPngWasmEncoder, PNG_WASM_RESULT, type PngWasmEncoder } from './pngWasmEncoder';
import { inside } from './storage';

const ROLE_AUTO_MAX_WORKERS = 12;
const ROLE_HEADER_PROBE_BYTES = 512 * 1024;
const CATALOGUE_WORKING_ATLAS_EDGE = 1024;

let wasmEncodeFailureLogged = false;

/**
 * Encodes a role-program output raster to PNG using the pinned `png-wasm` encoder by default,
 * falling back to pure-JS `encodePngBytes` when `GIMPSHOP_PNG_ENCODER=js`, when the wasm binary
 * cannot load, or on a wasm encode failure. Decoded RGBA8 pixels are bit-identical either way.
 */
export function encodeRoleProgramPng(
  raster: Raster,
  options?: { readonly encoder?: PngWasmEncoder | null },
): Uint8Array {
  const encoder = options && 'encoder' in options
    ? options.encoder
    : (process.env.GIMPSHOP_PNG_ENCODER === 'js' ? null : loadPngWasmEncoder());
  if (encoder) {
    const encoded = encoder.encodeRgba8(raster, PNG_WASM_RESULT);
    if (encoded) return encoded;
    if (!wasmEncodeFailureLogged) {
      console.error('png-wasm: result failed to encode; saving this photo with the JS PNG encoder');
      wasmEncodeFailureLogged = true;
    }
  }
  return encodePngBytes(raster);
}

/**
 * Sizes a role-program worker pool from an explicit request or the machine's cores and available
 * memory, capped to the number of photos so small batches never start idle workers.
 */
export function roleBatchWorkerCount(
  requested: number | undefined,
  photoCount: number,
  options: {
    readonly available?: number;
    readonly cores?: number;
    readonly largestSourcePixels?: number;
  } = {},
): number {
  const autoCores = Math.min(ROLE_AUTO_MAX_WORKERS, Math.max(1, (options.cores ?? availableParallelism()) - 1));
  const raw = methodWorkerCount(
    requested,
    options.available ?? (process.availableMemory?.() ?? freemem()),
    autoCores,
    options.largestSourcePixels,
  );
  return Math.max(1, Math.min(raw, Math.max(1, photoCount)));
}

/** Pixel count of the largest photo from file headers alone; undefined if any photo cannot be probed. */
export async function probeLargestRoleSourcePixels(paths: readonly string[]): Promise<number | undefined> {
  const prefix = new Uint8Array(ROLE_HEADER_PROBE_BYTES);
  let largest = 0;
  for (const filePath of paths) {
    try {
      const handle = await open(filePath, fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK);
      try {
        const info = await handle.stat();
        if (!info.isFile()) continue;
        const { bytesRead } = await handle.read(prefix, 0, prefix.byteLength, 0);
        const size = parseImageMetadataDimensionsFromPrefix(prefix.subarray(0, bytesRead), info.size);
        if (!size) return undefined;
        largest = Math.max(largest, size.width * size.height);
      } finally {
        await handle.close();
      }
    } catch {
      return undefined;
    }
  }
  return largest || undefined;
}

export interface RunRoleProgramFilesInput {
  /** Either a parsed `RoleProgram` or a `general-image-method-v6` definition object. */
  readonly programOrMethod: unknown;
  readonly photoPaths: readonly string[];
  readonly outDir?: string;
  readonly tier?: RoleProgramRuntimeTier;
  readonly ports?: LayerProgramCataloguePorts;
  readonly parameters?: RoleProgramParameters;
  readonly perPhotoCapMicros?: number | null;
  readonly learnBrandMarks?: boolean;
  readonly matteMethod?: unknown;
  readonly matteDirectory?: string;
  readonly writeOutputs?: boolean;
  readonly concurrency?: number;
  readonly jobs?: number;
  readonly signal?: AbortSignal;
}

export interface RunRoleProgramFilesResult extends RunRoleProgramCatalogueResult {
  readonly writtenFiles: readonly string[];
  readonly failedInputs: readonly { readonly photo: string; readonly reason: string }[];
}

export function resolveRoleProgramInput(programOrMethod: unknown, parameters?: RoleProgramParameters): RoleProgram {
  const direct = parseRoleProgram(programOrMethod);
  if (direct) return direct;
  return compileMethodV6ToRoleProgram(programOrMethod, { parameters });
}

type RoleCatalogueEvidence = Omit<CataloguePhotoRunResult, 'raster'>;

interface RoleCataloguePrepareRequest {
  readonly kind: 'prepare';
  readonly filePath: string;
  readonly learnBrandMarks: boolean;
  readonly needToneExposure: boolean;
  readonly tier: RoleProgramRuntimeTier;
  readonly matteMethod?: unknown;
  readonly matteDirectory?: string;
}

type RoleCataloguePrepareReply =
  | { readonly ok: true; readonly markRaster?: BrandMarkRaster; readonly exposureLog2?: number | null }
  | { readonly ok: false; readonly reason: string };

interface RoleCatalogueRenderRequest {
  readonly kind: 'render';
  readonly filePath: string;
  readonly template: RoleProgram;
  readonly context: RoleProgramCatalogueContext;
  readonly tier: RoleProgramRuntimeTier;
  readonly parameters?: RoleProgramParameters;
  readonly matteMethod?: unknown;
  readonly matteDirectory?: string;
  readonly stagedPath?: string;
}

type RoleCatalogueRenderReply =
  | {
      readonly ok: true;
      readonly evidence: RoleCatalogueEvidence;
      readonly width: number;
      readonly height: number;
      readonly pngSha256?: string;
      readonly raster?: Raster;
    }
  | { readonly ok: false; readonly reason: string };

type WorkerRequest = RoleCataloguePrepareRequest | RoleCatalogueRenderRequest;
type WorkerReply =
  | { readonly kind: 'prepare'; readonly reply: RoleCataloguePrepareReply }
  | { readonly kind: 'render'; readonly reply: RoleCatalogueRenderReply }
  | { readonly kind: 'error'; readonly reason: string };
type ToWorker = { readonly id: number; readonly request: WorkerRequest };
type FromWorker = { readonly id: number; readonly reply: WorkerReply };

function summarizePreExposures(templateDigest: string, preExposures: readonly number[]): CatalogueSetSummary | undefined {
  if (preExposures.length < 3) return undefined;
  return summarizeCatalogueSet({
    templateDigest,
    photos: preExposures.map((exposureLog2, index) => ({
      measurement: {
        photoId: `pre-${index}`,
        sourceSha256: '0'.repeat(64),
        width: 1,
        height: 1,
        outputWidth: 1,
        outputHeight: 1,
        subjectFound: true,
        subjectReliable: true,
        touchesBorder: false,
        personDetected: false,
        fill: null,
        center: null,
        margins: null,
        backgroundRgb: [255, 255, 255],
        backgroundResidualRms: 0,
        exposureLog2,
        whiteBalanceLog2: null,
        enlargementScale: null,
        outsideMatteMaxDelta: 0,
        cornerMarkResidual: 0,
        cornerMarksDetected: 0,
      },
      verdict: { state: 'clean', doubts: [] },
    })),
  });
}

async function decodeRoleCataloguePhotoFile(
  filePath: string,
  matteMethod: unknown,
  matteDirectory: string | undefined,
  getDecoder: () => Promise<BrowserColorDecoder>,
  cacheUse: 'share' | 'consume',
): Promise<{ readonly ok: true; readonly photo: CataloguePhotoInput } | { readonly ok: false; readonly reason: string }> {
  const photoId = basename(filePath);
  try {
    const rawBytes = await readRegularMethodFile(filePath, 128 * 1024 ** 2);
    const sourceSha256 = createHash('sha256').update(rawBytes).digest('hex');
    const decoded = await decodeSourceSrgbCached(rawBytes, getDecoder, cacheUse);
    if (!decoded.ok) return { ok: false, reason: decoded.reason };
    const { width, height, rgba } = decoded.source;
    const subject = matteDirectory && matteMethod
      ? await resolveCatalogueSubject(matteMethod, { width, height, rgba }, sourceSha256, { matteDirectory })
      : null;
    if (subject?.evidence.refusalReason) return { ok: false, reason: subject.evidence.refusalReason };
    return {
      ok: true,
      photo: {
        photoId,
        source: { width, height, data: rgba },
        sourceSha256,
        ...(subject?.evidence.alpha ? { subjectMask: subject.evidence.alpha } : {}),
      },
    };
  } catch {
    return { ok: false, reason: 'source-could-not-be-decoded' };
  }
}

async function prepareRoleCataloguePhotoFile(
  request: RoleCataloguePrepareRequest,
  ports: LayerProgramCataloguePorts,
  getDecoder: () => Promise<BrowserColorDecoder>,
): Promise<RoleCataloguePrepareReply> {
  const decoded = await decodeRoleCataloguePhotoFile(
    request.filePath,
    request.matteMethod,
    request.matteDirectory,
    getDecoder,
    'share',
  );
  if (!decoded.ok) return decoded;
  const { photo } = decoded;
  const markRaster = request.learnBrandMarks
    ? downscaleForBrandMarkLearning({
        width: photo.source.width,
        height: photo.source.height,
        rgba: photo.source.data,
      })
    : undefined;
  let exposureLog2: number | null | undefined;
  if (request.needToneExposure) {
    const workingEdge = photo.source.width * photo.source.height > GENERAL_IMAGE_LIMITS.maxPixels
      ? { workingEdge: CATALOGUE_WORKING_ATLAS_EDGE }
      : {};
    const atlas = await ports.buildAtlas(photo.source, photo.sourceSha256!, {
      subjectMask: photo.subjectMask,
      capabilityMasks: photo.capabilityMasks,
      personMask: photo.personMask,
      ...workingEdge,
    });
    exposureLog2 = measureSourceExposureLog2(photo.source, atlas.getMask({ part: 'subject' }, 'working'));
  }
  return {
    ok: true,
    ...(markRaster ? { markRaster } : {}),
    ...(request.needToneExposure ? { exposureLog2: exposureLog2 ?? null } : {}),
  };
}

async function renderRoleCataloguePhotoFile(
  request: RoleCatalogueRenderRequest,
  ports: LayerProgramCataloguePorts,
  cache: InMemoryLayerRenderCache,
  getDecoder: () => Promise<BrowserColorDecoder>,
): Promise<RoleCatalogueRenderReply> {
  const decoded = await decodeRoleCataloguePhotoFile(
    request.filePath,
    request.matteMethod,
    request.matteDirectory,
    getDecoder,
    'consume',
  );
  if (!decoded.ok) return decoded;
  const rendered = await renderRoleProgramCataloguePhoto(
    { template: request.template, parameters: request.parameters },
    request.context,
    decoded.photo,
    ports,
    cache,
  );
  const { raster, ...evidence } = rendered;
  if (request.stagedPath) {
    const png = encodeRoleProgramPng(raster);
    await writeFile(request.stagedPath, png, { flag: 'wx' });
    const pngSha256 = createHash('sha256').update(png).digest('hex');
    return { ok: true, evidence, width: raster.width, height: raster.height, pngSha256 };
  }
  return { ok: true, evidence, width: raster.width, height: raster.height, raster };
}

interface RoleCatalogueWorkerClient {
  prepare(request: RoleCataloguePrepareRequest): Promise<RoleCataloguePrepareReply>;
  render(request: RoleCatalogueRenderRequest): Promise<RoleCatalogueRenderReply>;
  abort(): void;
  close(): Promise<void>;
}

function createRoleCatalogueWorker(): RoleCatalogueWorkerClient {
  let child: ChildProcess | undefined;
  let gone = false;
  let nextId = 0;
  let exited: Promise<void> = Promise.resolve();
  const pending = new Map<number, { resolve(reply: WorkerReply): void; reject(error: Error): void }>();

  const leave = (cause: Error) => {
    if (gone) return;
    gone = true;
    for (const waiter of pending.values()) waiter.reject(cause);
    pending.clear();
  };

  const ensureChild = (): ChildProcess => {
    if (child && !gone && child.connected) return child;
    gone = false;
    const spawned = fork(
      fileURLToPath(new URL('../../node_modules/vite-node/vite-node.mjs', import.meta.url)),
      [fileURLToPath(import.meta.url), '--role-catalogue-worker'],
      {
        serialization: 'advanced',
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
        execArgv: [],
        env: { ...process.env, ...decodedSourceCacheForkEnv() },
      },
    );
    child = spawned;
    exited = new Promise<void>(resolveExit => {
      spawned.once('exit', () => { leave(new Error('role-catalogue-worker-exited')); resolveExit(); });
      if (spawned.pid === undefined) spawned.once('error', () => resolveExit());
    });
    spawned.once('disconnect', () => leave(new Error('role-catalogue-worker-exited')));
    spawned.once('error', error => leave(error));
    spawned.on('message', (message: FromWorker) => {
      const waiter = pending.get(message.id);
      pending.delete(message.id);
      waiter?.resolve(message.reply);
    });
    return spawned;
  };

  const sendRequest = (request: WorkerRequest): Promise<WorkerReply> =>
    new Promise((resolveReply, rejectReply) => {
      const target = ensureChild();
      if (gone || !target.connected) {
        rejectReply(new Error('role-catalogue-worker-exited'));
        return;
      }
      const id = ++nextId;
      pending.set(id, { resolve: resolveReply, reject: rejectReply });
      const msg: ToWorker = { id, request };
      target.send(msg, error => { if (error) leave(error); });
    });

  return {
    async prepare(request) {
      const reply = await sendRequest(request);
      if (reply.kind === 'error') throw new Error(reply.reason);
      if (reply.kind !== 'prepare') throw new Error('Unexpected role catalogue worker reply.');
      return reply.reply;
    },
    async render(request) {
      const reply = await sendRequest(request);
      if (reply.kind === 'error') throw new Error(reply.reason);
      if (reply.kind !== 'render') throw new Error('Unexpected role catalogue worker reply.');
      return reply.reply;
    },
    abort() {
      leave(new Error('role-catalogue-worker-aborted'));
      if (child && child.exitCode === null && child.signalCode === null) {
        try { child.kill('SIGKILL'); } catch { /* already gone */ }
      }
    },
    async close() {
      const target = child;
      if (!target) return;
      if (target.connected) target.disconnect();
      await exited;
      child = undefined;
    },
  };
}

function serveRoleCatalogueWorker(parent: NodeJS.Process) {
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const getDecoder = () => decoder ??= startBrowserColorDecoder();
  const portsByTier = new Map<RoleProgramRuntimeTier, LayerProgramCataloguePorts>();
  const getPorts = (tier: RoleProgramRuntimeTier) => {
    let ports = portsByTier.get(tier);
    if (!ports) portsByTier.set(tier, ports = createFallbackCataloguePorts(tier));
    return ports;
  };
  const cache = new InMemoryLayerRenderCache(4);
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await (await decoder?.catch(() => undefined))?.close();
    releaseGeneralImagePixelStringCache();
    process.exit(0);
  };
  parent.once('disconnect', () => { void close(); });
  const send = (message: FromWorker) => {
    if (parent.connected) parent.send?.(message, error => {
      if (error && parent.connected) parent.disconnect?.();
    });
  };
  parent.on('message', (message: ToWorker) => {
    const { id, request } = message;
    void (async (): Promise<WorkerReply> => {
      if (request.kind === 'prepare') {
        return { kind: 'prepare', reply: await prepareRoleCataloguePhotoFile(request, getPorts(request.tier), getDecoder) };
      }
      return { kind: 'render', reply: await renderRoleCataloguePhotoFile(request, getPorts(request.tier), cache, getDecoder) };
    })().then(
      reply => send({ id, reply }),
      (error: unknown) => send({ id, reply: { kind: 'error', reason: error instanceof Error ? error.message : String(error) } }),
    );
  });
  return { close };
}

function lazyDiskRaster(targetPath: string, width: number, height: number, expectedSha256: string): Raster {
  return {
    width,
    height,
    get data() {
      const bytes = readFileSync(targetPath);
      if (createHash('sha256').update(bytes).digest('hex') !== expectedSha256) {
        throw new Error('Role program output changed after rendering');
      }
      const decoded = decodeSource(bytes);
      if (!decoded.ok) throw new Error(decoded.reason);
      return decoded.source.rgba;
    },
  };
}

/**
 * Runs a role-bound `LayerProgram` (or compiled saved v6 method) across image files on disk
 * at 0 LLM tokens per photo, computing set summary and measurement-driven outlier escalation.
 */
export async function runRoleProgramCatalogueFiles(
  input: RunRoleProgramFilesInput,
): Promise<RunRoleProgramFilesResult> {
  const template = resolveRoleProgramInput(input.programOrMethod, input.parameters);
  const names = input.photoPaths.map(path => basename(path).replace(/\.[^.]+$/, ''));
  const same = firstSameFile(names);
  if (same) throw new Error(`Catalogue output names would collide: ${basename(input.photoPaths[same[0]]!)} and ${basename(input.photoPaths[same[1]]!)}.`);
  input.signal?.throwIfAborted();

  const absPaths = input.photoPaths.map(filePath => resolve(filePath));
  const photoIds = absPaths.map(abs => basename(abs));
  const tier: RoleProgramRuntimeTier = input.tier ?? 'browser-only';
  const requestedConcurrency = input.concurrency ?? input.jobs;
  const largestPixels = input.ports === undefined && absPaths.length > 1
    ? await probeLargestRoleSourcePixels(absPaths)
    : undefined;
  const workerCount = roleBatchWorkerCount(requestedConcurrency, absPaths.length, { largestSourcePixels: largestPixels });
  const useWorkers = input.ports === undefined && workerCount > 1 && absPaths.length > 1;

  const shouldLearnMarks = input.learnBrandMarks !== false
    && (template.policies.logos === 'remove' || template.policies.logos === 'replace')
    && absPaths.length >= 3;
  const needsToneSync = template.policies.toneSync === 'set-median' && absPaths.length >= 3;
  const needsPass1 = shouldLearnMarks || needsToneSync;
  const willWrite = Boolean(input.outDir && input.writeOutputs !== false);
  const outDir = willWrite ? resolve(input.outDir!) : undefined;
  const stagingDir = outDir ? join(outDir, '.role-staging') : undefined;

  const workers: RoleCatalogueWorkerClient[] = useWorkers
    ? Array.from({ length: workerCount }, () => createRoleCatalogueWorker())
    : [];
  const slots: readonly (RoleCatalogueWorkerClient | null)[] = useWorkers ? workers : [null];
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const getDecoder = () => decoder ??= startBrowserColorDecoder();
  const inProcessPorts = useWorkers ? null : (input.ports ?? createFallbackCataloguePorts(tier));
  const inProcessCache = useWorkers ? null : new InMemoryLayerRenderCache(4);

  const onAbort = () => {
    for (const worker of workers) worker.abort();
  };
  input.signal?.addEventListener('abort', onAbort, { once: true });

  const failedByIndex = new Map<number, { readonly photo: string; readonly reason: string }>();
  const failedInputs: { readonly photo: string; readonly reason: string }[] = [];
  interface RenderedEntry {
    readonly evidence: RoleCatalogueEvidence;
    readonly width: number;
    readonly height: number;
    readonly stagedPath?: string;
    readonly pngSha256?: string;
    readonly raster?: Raster;
  }
  const renderedEntries: RenderedEntry[] = [];

  try {
    if (willWrite && outDir && stagingDir) {
      input.signal?.throwIfAborted();
      await mkdir(outDir);
      await mkdir(stagingDir);
    }

    const templateDigest = await digestRoleProgram(template);
    let markSet: BrandMarkSet | null = null;
    let preSetSummary: CatalogueSetSummary | undefined;

    if (needsPass1) {
      const learner = shouldLearnMarks ? createBrandMarkLearner({ maxEdge: null }) : null;
      let learnedPhotos = 0;
      const preExposures: number[] = [];
      await runOrderedMethodBatch(
        absPaths,
        slots,
        async (abs, worker) => {
          input.signal?.throwIfAborted();
          const req: RoleCataloguePrepareRequest = {
            kind: 'prepare',
            filePath: abs,
            learnBrandMarks: shouldLearnMarks,
            needToneExposure: needsToneSync,
            tier,
            ...(input.matteMethod !== undefined ? { matteMethod: input.matteMethod } : {}),
            ...(input.matteDirectory !== undefined ? { matteDirectory: input.matteDirectory } : {}),
          };
          return worker
            ? worker.prepare(req)
            : prepareRoleCataloguePhotoFile(req, inProcessPorts!, getDecoder);
        },
        (prepared, _abs, index) => {
          input.signal?.throwIfAborted();
          if (!prepared.ok) {
            failedByIndex.set(index, { photo: photoIds[index]!, reason: prepared.reason });
            return;
          }
          if (learner && prepared.markRaster) {
            learnedPhotos++;
            learner.add(prepared.markRaster);
          }
          if (needsToneSync && typeof prepared.exposureLog2 === 'number') {
            preExposures.push(prepared.exposureLog2);
          }
        },
      );
      if (learner && learnedPhotos >= 3) markSet = learner.finish();
      if (needsToneSync) preSetSummary = summarizePreExposures(templateDigest, preExposures);
    }

    const context: RoleProgramCatalogueContext = { templateDigest, markSet, preSetSummary };

    await runOrderedMethodBatch(
      absPaths,
      slots,
      async (abs, worker, index): Promise<
        | { readonly kind: 'already-failed'; readonly entry: { readonly photo: string; readonly reason: string } }
        | { readonly kind: 'rendered'; readonly reply: RoleCatalogueRenderReply; readonly stagedPath?: string }
      > => {
        input.signal?.throwIfAborted();
        const priorFailure = failedByIndex.get(index);
        if (priorFailure) return { kind: 'already-failed', entry: priorFailure };
        const stagedPath = stagingDir ? join(stagingDir, `${index}.png`) : undefined;
        const req: RoleCatalogueRenderRequest = {
          kind: 'render',
          filePath: abs,
          template,
          context,
          tier,
          ...(input.parameters !== undefined ? { parameters: input.parameters } : {}),
          ...(input.matteMethod !== undefined ? { matteMethod: input.matteMethod } : {}),
          ...(input.matteDirectory !== undefined ? { matteDirectory: input.matteDirectory } : {}),
          ...(stagedPath ? { stagedPath } : {}),
        };
        const reply = worker
          ? await worker.render(req)
          : await renderRoleCataloguePhotoFile(req, inProcessPorts!, inProcessCache!, getDecoder);
        return { kind: 'rendered', reply, stagedPath };
      },
      (outcome, _abs, index) => {
        input.signal?.throwIfAborted();
        if (outcome.kind === 'already-failed') {
          failedInputs.push(outcome.entry);
          return;
        }
        const { reply, stagedPath } = outcome;
        if (!reply.ok) {
          failedInputs.push({ photo: photoIds[index]!, reason: reply.reason });
          return;
        }
        renderedEntries.push({
          evidence: reply.evidence,
          width: reply.width,
          height: reply.height,
          ...(stagedPath ? { stagedPath } : {}),
          ...(reply.pngSha256 ? { pngSha256: reply.pngSha256 } : {}),
          ...(reply.raster ? { raster: reply.raster } : {}),
        });
      },
    );

    const summarized = summarizeRoleProgramCatalogue(
      { template, perPhotoCapMicros: input.perPhotoCapMicros },
      context,
      renderedEntries.map(entry => entry.evidence),
    );

    const writtenFiles: string[] = [];
    let finalPhotos: CataloguePhotoRunResult[];
    if (willWrite && outDir) {
      let needsCheckCreated = false;
      finalPhotos = [];
      for (let i = 0; i < summarized.photos.length; i++) {
        input.signal?.throwIfAborted();
        const row = summarized.photos[i]!;
        const entry = renderedEntries[i]!;
        const targetName = `${row.photoId.replace(/\.[^.]+$/, '')}-result.png`;
        // Only clean, non-outlier photos are published in the output root; held drafts go under needs-check/.
        const held = row.verdict.state !== 'clean' || row.outlier !== null;
        if (held && !needsCheckCreated) {
          await mkdir(join(outDir, 'needs-check'), { recursive: true });
          needsCheckCreated = true;
        }
        const targetPath = join(outDir, held ? 'needs-check' : '', targetName);
        await publishNewFile(entry.stagedPath!, targetPath);
        writtenFiles.push(targetPath);
        finalPhotos.push({
          ...row,
          raster: lazyDiskRaster(targetPath, entry.width, entry.height, entry.pngSha256!),
        });
      }
      await rm(stagingDir!, { recursive: true, force: true });
      const summaryPath = join(outDir, 'set-summary.json');
      await writeFile(
        summaryPath,
        JSON.stringify({
          templateDigest: summarized.templateDigest,
          summary: summarized.summary,
          outliers: summarized.outliers,
          escalationPlan: summarized.escalationPlan,
          failedInputs,
          tokensUsed: summarized.tokensUsed,
          providerCalls: summarized.providerCalls,
          spendMicros: summarized.spendMicros,
        }, null, 2) + '\n',
        { encoding: 'utf8', flag: 'wx' },
      );
      writtenFiles.push(summaryPath);
    } else {
      finalPhotos = summarized.photos.map((row, i) => ({ ...row, raster: renderedEntries[i]!.raster! }));
    }

    return { ...summarized, photos: finalPhotos, writtenFiles, failedInputs };
  } catch (error) {
    if (input.signal?.aborted) input.signal.throwIfAborted();
    throw error;
  } finally {
    input.signal?.removeEventListener('abort', onAbort);
    await Promise.allSettled(workers.map(worker => worker.close()));
    // Failed decoder startup is already reflected in the affected inputs.
    await (await decoder?.catch(() => undefined))?.close();
    if (stagingDir) await rm(stagingDir, { recursive: true, force: true }).catch(() => undefined);
    releaseGeneralImagePixelStringCache();
  }
}

export async function runRoleProgramCatalogueDirectory(input: {
  readonly programOrMethod: unknown;
  readonly input: string;
  readonly outDir: string;
  readonly photoNames?: readonly string[];
  readonly parameters?: RoleProgramParameters;
  readonly learnBrandMarks?: boolean;
  readonly matteMethod?: unknown;
  readonly matteDirectory?: string;
  readonly concurrency?: number;
  readonly jobs?: number;
  readonly signal?: AbortSignal;
  readonly dryRun?: boolean;
  readonly log?: (line: string) => void;
}): Promise<RunRoleProgramFilesResult | null> {
  const template = resolveRoleProgramInput(input.programOrMethod, input.parameters);
  const root = await realpath(input.input);
  const outDir = resolve(input.outDir);
  if (inside(root, outDir) || inside(outDir, root)) throw new Error('Input and output must be separate.');
  const supported = (name: string) => ['.jpeg', '.jpg', '.png', '.webp'].includes(extname(name).toLowerCase());
  const photos = input.photoNames?.length ? [...input.photoNames] :
    (await readdir(root, { withFileTypes: true })).filter(entry => entry.isFile() && supported(entry.name)).map(entry => entry.name).sort();
  if (!photos.length || new Set(photos).size !== photos.length || photos.some(name => basename(name) !== name || !supported(name))) {
    throw new Error('Provide a nonempty set of distinct photo filenames from the input directory.');
  }
  const photoPaths = photos.map(name => join(root, name));
  for (const path of photoPaths) {
    if (!(await lstat(path)).isFile() || await realpath(path) !== path) throw new Error('Catalogue input must be a regular photo file.');
  }
  if (input.dryRun) {
    input.log?.(JSON.stringify({ type: 'dry-run', photos, providerCalls: 0, spendMicros: 0 }));
    return null;
  }
  return runRoleProgramCatalogueFiles({
    programOrMethod: template,
    photoPaths,
    outDir,
    parameters: input.parameters,
    learnBrandMarks: input.learnBrandMarks,
    matteMethod: input.matteMethod,
    matteDirectory: input.matteDirectory,
    ...(input.concurrency !== undefined ? { concurrency: input.concurrency } : {}),
    ...(input.jobs !== undefined ? { jobs: input.jobs } : {}),
    signal: input.signal,
  });
}

/**
 * Convenience builder matching the standard 1000 x 1000 white catalogue framing prompt
 * at 0 LLM tokens (no model authoring call required).
 */
export function catalogueFramingRoleProgramFromPrompt(prompt: string): RoleProgram {
  const size = /\b(\d+)\s*[×x]\s*(\d+)\s*px\b/i.exec(prompt);
  const padding = /\b(\d+)\s*px (?:of padding|on each end)/i.exec(prompt);
  if (!size || !padding) {
    throw new Error('Catalogue framing prompt requires explicit dimensions and pixel padding.');
  }
  const width = Number(size[1]);
  const height = Number(size[2]);
  const margin = Number(padding[1]) / Math.max(width, height);
  const removeCornerMarks = /(?:^|[.!?]\s+)remove (?:the|any|a|an) (?:[a-z-]+ ){0,3}corner (?:brand )?(?:badge|logo)\b/i.test(prompt);
  return buildCatalogueFramingRoleProgram({
    name: 'Catalogue framing',
    width,
    height,
    margin,
    background: [255, 255, 255],
    removeCornerMarks,
    shadow: 'remove',
  });
}

if (process.argv.includes('--role-catalogue-worker')) {
  const served = serveRoleCatalogueWorker(process);
  process.once('SIGTERM', () => { void served.close(); });
  process.once('SIGINT', () => { void served.close(); });
}
