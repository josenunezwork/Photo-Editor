import { fork } from 'node:child_process';
import { availableParallelism, freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { INTERNAL_METHOD_ERROR, type LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import { buildLocalMethodMarkEvidence, downscaleForBrandMarkLearning, type BrandMarkRaster, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { downsampleCapabilitySetTile, openMethodCapabilitySessions } from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { LocalMethodCandidate, LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import { validateLocalMethodMarkEvidence } from '@/lib/automation/generalImage/methodLocalSubject';
import { sha256Bytes } from '@/lib/automation/core/digest';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { CataloguePlacedMarkMeasurement } from '@/lib/automation/generalImage/catalogueSetSummary';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { openCatalogueSubjectSupport, prepareCatalogueMethod, reportMethodExecutionError, type CatalogueSubjectSupport } from './localMethod';
import { assertMethodSubjectAdmission, methodSubjectAdmission, MethodSubjectAdmissionError, type MethodSubjectAdmission } from './methodSubjectAdmission';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';
import { measureCaptionPhoto, type CaptionPhoto, type CaptionPhotoMeasure } from './methodRecurringCaptions';

interface MethodWorkContext {
  readonly catalogueRelease?: boolean;
  readonly method: unknown;
  readonly captionMethod?: unknown;
  readonly roleProgram?: RoleProgram;
  readonly captureProgram?: boolean;
  readonly parameters: LocalMethodParameters;
  readonly baseline?: number;
  readonly allowSmaller?: boolean;
  readonly matteDirectory?: string;
  readonly markSet?: BrandMarkSet;
  readonly capabilitySetSummaries?: Readonly<Record<string, Uint8Array>>;
}
export interface MethodPhoto {
  readonly bytes: Uint8Array;
  readonly subjectOverride?: string;
}
export interface MethodWork extends MethodWorkContext, MethodPhoto {}

export interface CatalogueLogoReceipt {
  readonly status: 'kept-unsafe' | 'kept-no-mark' | 'kept-not-native' | 'retry-held';
  readonly refusal: string;
  readonly removalCornerResidual?: number;
  readonly scale?: number;
  readonly sameCornerAndInset?: boolean;
  readonly inkMismatches?: number;
}

async function catalogueLogoReceipt(candidate: LocalMethodCandidate, markSet: BrandMarkSet | undefined,
  refusal: string): Promise<CatalogueLogoReceipt> {
  const { source, logo, preview } = candidate;
  const digest = await sha256Bytes(source.rgba);
  const evidence = await buildLocalMethodMarkEvidence(source, markSet, digest);
  const validated = validateLocalMethodMarkEvidence(source, digest, evidence);
  const mark = validated.ok ? validated.mark : null;
  if (!mark) return { status: 'kept-no-mark', refusal };
  const scale = logo ? logo.width / mark.box.width : 0;
  const expectedX = mark.corner.endsWith('right') ? candidate.width - source.width + mark.box.x : mark.box.x;
  const expectedY = mark.corner.startsWith('bottom') ? candidate.height - source.height + mark.box.y : mark.box.y;
  const sameCornerAndInset = !!logo && logo.box.x === expectedX && logo.box.y === expectedY;
  let inkMismatches = 0;
  for (let y = 0; y < mark.box.height; y++) for (let x = 0; x < mark.box.width; x++) {
    if (!mark.ink[y * mark.box.width + x]) continue;
    const sx = mark.box.x + x, sy = mark.box.y + y;
    const dx = expectedX + x, dy = expectedY + y;
    if (dx < 0 || dy < 0 || dx >= preview.width || dy >= preview.height) { inkMismatches++; continue; }
    const before = (sy * source.width + sx) * 4, after = (dy * preview.width + dx) * 4;
    if ([0, 1, 2, 3].some(c => source.rgba[before + c] !== preview.rgba[after + c])) inkMismatches++;
  }
  const native = !!logo && scale === 1 && logo.height === mark.box.height && sameCornerAndInset && inkMismatches === 0;
  return { status: native ? 'kept-unsafe' : 'kept-not-native', refusal, scale, sameCornerAndInset, inkMismatches };
}

async function executeMethodWorkInner(work: MethodWork, colorDecoder?: () => Promise<BrowserColorDecoder>,
  subjectSupport?: () => Promise<CatalogueSubjectSupport>,
  capabilitySessions?: () => Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | undefined>,
  logoRetry?: { readonly refusal: string; readonly removalCornerResidual?: number }) {
  const { matteDirectory: _matteDirectory, ...input } = work;
  const subject = subjectSupport ? await subjectSupport() : undefined;
  const sessions = capabilitySessions ? await capabilitySessions() : undefined;
  let capturedProgram = null as { program: LayerProgram; placement?: CataloguePlacedMarkMeasurement } | null;
  const result = await prepareCatalogueMethod({
    ...input,
    colorDecoder,
    ...(logoRetry ? { releaseRetryOfRemoveLook: true } : {}),
    ...(work.captureProgram ? { onProgramRendered: (program: LayerProgram, placement?: CataloguePlacedMarkMeasurement) => { capturedProgram = { program, placement }; } } : {}),
    ...(subject ? { subject } : {}),
    ...(sessions ? { capabilitySessions: sessions } : {}),
  });
  const candidate = result.status === 'checks-passed' ? result.candidate : 'draft' in result ? result.draft : undefined;
  const catalogueLogo: CatalogueLogoReceipt | undefined = logoRetry
    ? { ...logoRetry, ...(candidate && result.status === 'checks-passed'
      ? await catalogueLogoReceipt(candidate, work.markSet, logoRetry.refusal) : { status: 'retry-held' as const }) }
    : undefined;
  const heldLogo = catalogueLogo?.status === 'kept-not-native';
  const receipt = { ...result.receipt, ...(catalogueLogo ? { catalogueLogo } : {}),
    ...(heldLogo ? { failures: ['logo-kept-not-native'] } : {}) };
  const { framingFallback } = result;
  const method = framingFallback?.method ?? work.method as Parameters<typeof encodeLocalMethodOutputs>[1];
  const keptOwnSize = !!candidate && 'derived' in result.receipt && result.receipt.derived?.marginAdjusted === true;
  const box = candidate?.transform.placedBox;
  const outputFill = (keptOwnSize || framingFallback?.kind === 'keep-size') && candidate && box
    ? Math.max((box.right - box.left) / candidate.width, (box.bottom - box.top) / candidate.height)
    : undefined;
  return { status: heldLogo ? 'needs-check' as const : result.status, receipt,
    ...(result.holdReason ? { holdReason: result.holdReason } : {}),
    outputs: candidate && 'methodDigest' in receipt ? await encodeLocalMethodOutputs(candidate, method, receipt) : [],
    ...(work.captureProgram && candidate && capturedProgram ? { captured: { ...capturedProgram, source: candidate.source, subjectMask: candidate.mask,
      raster: { width: candidate.preview.width, height: candidate.preview.height, data: candidate.preview.rgba },
      scale: candidate.transform.scale } } : {}),
    ...(framingFallback && candidate ? { fallback: framingFallback.kind, outputWidth: candidate.width, outputHeight: candidate.height } : {}),
    ...(outputFill !== undefined ? { outputFill } : {}),
    ...(keptOwnSize ? { keptOwnSize: true as const } : {}) };
}
export async function executeMethodWork(work: MethodWork, colorDecoder?: () => Promise<BrowserColorDecoder>,
  subjectSupport?: () => Promise<CatalogueSubjectSupport>,
  capabilitySessions?: () => Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | undefined>) {
  let result = await executeMethodWorkInner(work, colorDecoder, subjectSupport, capabilitySessions);
  const requested = parseStoredGeneralImageMethodDefinition(work.method);
  const releaseEnabled = work.catalogueRelease && requested?.schema === 'general-image-method-v6'
    && requested.artifact.logos?.policy === 'remove';
  let effectiveWork = work;
  if (work.captionMethod && result.status === 'needs-check' && result.receipt.failures.length === 1
    && result.receipt.failures[0] === 'margin-text') {
    const { captionMethod, roleProgram: _roleProgram, ...original } = work;
    // Recompile the caption Look so the exported editable method and its pixel operations agree.
    const retry = await executeMethodWorkInner({ ...original, method: captionMethod }, colorDecoder, subjectSupport, capabilitySessions);
    if (retry.status === 'checks-passed' && 'derived' in retry.receipt && retry.receipt.derived?.marginTextLeftOut) return retry;
    // Once the caption Look clears the margin text, its own hold is the photo's real reason. Returning the first
    // pass would report margin-text and hide it (for example a source needing more enlargement than the Look allows).
    if (retry.status === 'needs-check' && retry.receipt.failures.length > 0 && !retry.receipt.failures.includes('margin-text')) {
      effectiveWork = { ...original, method: captionMethod };
      result = retry;
    }
  }
  const method = parseStoredGeneralImageMethodDefinition(effectiveWork.method);
  const refusal = result.receipt.failures.length === 1 ? result.receipt.failures[0]! : '';
  if (releaseEnabled && result.status === 'needs-check' && LOGO_RELEASE_REFUSALS.has(refusal)
    && method?.schema === 'general-image-method-v6' && method.artifact.logos?.policy === 'remove') {
    // Recompile from original bytes; a failed removal or caption attempt is never an input image.
    const { roleProgram: _roleProgram, ...original } = effectiveWork;
    return executeMethodWorkInner({ ...original, method: { ...method,
      artifact: { ...method.artifact, logos: { policy: 'keep' } } } }, colorDecoder, subjectSupport, capabilitySessions,
    { refusal, ...('logoRemoval' in result.receipt && result.receipt.logoRemoval
      ? { removalCornerResidual: result.receipt.logoRemoval.cornerResidual } : {}) });
  }
  return result;
}
const LOGO_RELEASE_REFUSALS = new Set(['mark-overlap', 'mark-not-on-plain-background', 'logo-uncertain', 'logo-residual']);
export type MethodWorkResult = Awaited<ReturnType<typeof executeMethodWork>>;

export interface MethodSetPhoto {
  readonly bytes: Uint8Array;
  readonly brandMarks: boolean;
  readonly capabilityTiles: boolean;
}
export interface PreparedMethodSetPhoto {
  readonly markRaster?: BrandMarkRaster;
  readonly tile?: Uint8Array;
}

export async function prepareMethodSetPhoto(
  photo: MethodSetPhoto,
  colorDecoder: () => Promise<BrowserColorDecoder>,
): Promise<PreparedMethodSetPhoto | null> {
  const decoded = await decodeSourceSrgb(photo.bytes, colorDecoder).catch(() => null);
  if (!decoded?.ok) return null;
  const { width, height, rgba } = decoded.source;
  return {
    ...(photo.brandMarks ? { markRaster: downscaleForBrandMarkLearning({ width, height, rgba }) } : {}),
    ...(photo.capabilityTiles ? { tile: downsampleCapabilitySetTile(width, height, rgba) } : {}),
  };
}

const GIB = 1024 ** 3;
const MAX_JOBS = 32;
/**
 * What one worker holds apart from the photo in flight: the vite-node runtime and module graph, its decoder, and
 * the optional local model session.
 */
const WORKER_BASE_BYTES = 1.5 * GIB;
/**
 * Working memory per source pixel for the one photo a worker holds: the decoded RGBA8 source and its cleaned copies
 * (12), two linear-light float rasters for the source and the framed result (32), the RGBA8 preview (4), masks and
 * distance fields (8), and the encoded PNG and project archive being verified (8).
 */
const WORKER_BYTES_PER_PIXEL = 64;
/** A worker is never budgeted below the base plus an 8-megapixel photo, so tiny sources cannot oversubscribe memory. */
const WORKER_MIN_BYTES = 2 * GIB;
/** The estimate reaches this at about 58 megapixels, just under the decoder's 64-megapixel ceiling. */
const WORKER_MAX_BYTES = 5 * GIB;

/** Memory to set aside for one worker; an unknown largest source takes the most. */
export function methodWorkerMemoryEstimate(largestSourcePixels?: number) {
  if (largestSourcePixels === undefined || !Number.isFinite(largestSourcePixels) || largestSourcePixels <= 0) return WORKER_MAX_BYTES;
  return Math.min(WORKER_MAX_BYTES, Math.max(WORKER_MIN_BYTES, WORKER_BASE_BYTES + largestSourcePixels * WORKER_BYTES_PER_PIXEL));
}

/**
 * An explicit request is the person's decision and is returned as given. Otherwise the count fits the cores and the
 * memory left after 1 GiB of headroom, at one estimate per worker for the largest source in the set.
 */
export function methodWorkerCount(
  requested: number | undefined,
  available = process.availableMemory?.() ?? freemem(),
  cores = availableParallelism(),
  largestSourcePixels?: number,
) {
  if (requested !== undefined) {
    if (!Number.isSafeInteger(requested) || requested < 1 || requested > MAX_JOBS) throw new Error('Jobs must be an integer from 1 to 32.');
    return requested;
  }
  return Math.max(1, Math.min(MAX_JOBS, cores, Math.floor((available - GIB) / methodWorkerMemoryEstimate(largestSourcePixels))));
}

interface WorkerContext {
  readonly run: MethodWorkContext;
  readonly subjectAdmission: MethodSubjectAdmission;
}
type Request =
  | { readonly type: 'prepare'; readonly photo: MethodSetPhoto }
  | { readonly type: 'caption'; readonly photo: CaptionPhoto }
  | { readonly type: 'execute'; readonly photo: MethodPhoto; readonly context?: WorkerContext };
type Reply =
  | { readonly type: 'prepared'; readonly photo: PreparedMethodSetPhoto | null }
  | { readonly type: 'captioned'; readonly photo: CaptionPhotoMeasure }
  | { readonly type: 'executed'; readonly result: MethodWorkResult }
  | { readonly type: 'admission-error'; readonly changes: readonly string[] }
  | { readonly type: 'error'; readonly reason: string };

function launchMethodWorker() {
  const child = fork(fileURLToPath(new URL('../../node_modules/vite-node/vite-node.mjs', import.meta.url)),
    [fileURLToPath(import.meta.url), '--method-worker'], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] });
  const exited = new Promise<void>(resolve => {
    // Explicitly disconnecting this IPC-only child can leave Node without a close event.
    child.once('exit', () => resolve());
    if (child.pid === undefined) child.once('error', () => resolve());
  });
  return {
    get connected() { return child.connected; },
    request(request: Request): Promise<Reply> {
      return new Promise((resolve, reject) => {
        const cleanup = () => { child.off('message', message); child.off('disconnect', disconnect); child.off('error', error); };
        const message = (reply: Reply) => { cleanup(); resolve(reply); };
        const disconnect = () => { cleanup(); reject(new Error('method-worker-exited')); };
        const error = (cause: Error) => { cleanup(); reject(cause); };
        child.once('message', message); child.once('disconnect', disconnect); child.once('error', error);
        child.send(request, cause => { if (cause) error(cause); });
      });
    },
    async close() { if (child.connected) child.disconnect(); await exited; },
  };
}

export function createMethodWorker() {
  let child: ReturnType<typeof launchMethodWorker> | undefined;
  let configured = false;
  const request = async (makeRequest: () => Request) => {
    if (!child?.connected) {
      await child?.close();
      child = launchMethodWorker();
      configured = false;
    }
    const reply = await child.request(makeRequest());
    if (reply.type === 'admission-error') throw new MethodSubjectAdmissionError(reply.changes);
    if (reply.type === 'error') throw new Error(reply.reason);
    return reply;
  };
  return {
    async prepare(photo: MethodSetPhoto) {
      const reply = await request(() => ({ type: 'prepare', photo }));
      if (reply.type !== 'prepared') throw new Error('Unexpected method worker reply.');
      return reply.photo;
    },
    async caption(photo: CaptionPhoto) {
      const reply = await request(() => ({ type: 'caption', photo }));
      if (reply.type !== 'captioned') throw new Error('Unexpected method worker reply.');
      return reply.photo;
    },
    async execute(photo: MethodPhoto, context: WorkerContext) {
      const reply = await request(() => ({ type: 'execute', photo, ...(configured ? {} : { context }) }));
      if (reply.type !== 'executed') throw new Error('Unexpected method worker reply.');
      configured = true;
      return reply.result;
    },
    async close() { await child?.close(); },
  };
}

if (process.argv.includes('--method-worker')) {
  let decoder: Promise<BrowserColorDecoder> | undefined;
  const getDecoder = () => decoder ??= startBrowserColorDecoder();
  let context: WorkerContext | undefined;
  let subject: ReturnType<typeof openCatalogueSubjectSupport> | undefined;
  let capabilityHandles: ReturnType<typeof openMethodCapabilitySessions> | undefined;
  let closing = false;
  const close = async () => {
    if (closing) return;
    closing = true;
    await Promise.allSettled([
      capabilityHandles?.then(handles => handles.close()),
      subject?.then(opened => opened.close()),
      decoder?.then(opened => opened.close()),
    ]);
    process.exit();
  };
  process.once('disconnect', () => { void close(); });
  process.once('SIGTERM', () => { void close(); });
  process.once('SIGINT', () => { void close(); });

  async function respond(request: Request): Promise<Reply> {
    if (request.type === 'prepare') {
      return { type: 'prepared', photo: await prepareMethodSetPhoto(request.photo, getDecoder) };
    }
    if (request.type === 'caption') {
      return { type: 'captioned', photo: await measureCaptionPhoto(request.photo, getDecoder) };
    }
    context ??= request.context;
    if (!context) throw new Error('Method worker context is missing.');
    const { run, subjectAdmission } = context;
    const result = await executeMethodWork({ ...run, ...request.photo }, getDecoder,
      async () => {
        const { support } = await (subject ??= openCatalogueSubjectSupport({ method: run.method,
          ...(run.matteDirectory ? { matteDirectory: run.matteDirectory } : {}) }));
        assertMethodSubjectAdmission(subjectAdmission, methodSubjectAdmission(support));
        return support;
      },
      async () => {
        if (!capabilityHandles) {
          const parsed = parseStoredGeneralImageMethodDefinition(run.method);
          const bindings = parsed?.schema === 'general-image-method-v6' ? (parsed.artifact.capabilities ?? []) : [];
          if (bindings.length === 0) return undefined;
          capabilityHandles = openMethodCapabilitySessions(bindings, {
            openSandbox: def => openNodeCapabilitySandbox(def),
            precomputedSummaries: run.capabilitySetSummaries,
          });
        }
        return (await capabilityHandles).sessions;
      });
    return { type: 'executed', result };
  }

  const send = (reply: Reply) => {
    if (process.connected) process.send?.(reply, error => {
      if (error && process.connected) process.disconnect?.();
    });
  };
  process.on('message', (request: Request) => {
    void respond(request).then(send, (error: unknown) => {
      if (error instanceof MethodSubjectAdmissionError) {
        send({ type: 'admission-error', changes: error.changes });
      } else {
        reportMethodExecutionError(error);
        send({ type: 'error', reason: INTERNAL_METHOD_ERROR });
      }
    });
  });
}
