import { fork } from 'node:child_process';
import { availableParallelism, freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { INTERNAL_METHOD_ERROR, type LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import { downscaleForBrandMarkLearning, type BrandMarkRaster, type BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { downsampleCapabilitySetTile, openMethodCapabilitySessions } from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import type { RoleProgram } from '@/lib/automation/generalImage/roleProgramTypes';
import type { CataloguePlacedMarkMeasurement } from '@/lib/automation/generalImage/catalogueSetSummary';
import type { LayerProgram } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { openCatalogueSubjectSupport, prepareCatalogueMethod, reportMethodExecutionError, type CatalogueSubjectSupport } from './localMethod';
import { assertMethodSubjectAdmission, methodSubjectAdmission, MethodSubjectAdmissionError, type MethodSubjectAdmission } from './methodSubjectAdmission';
import { decodeSourceSrgb, startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';

interface MethodWorkContext {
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

async function executeMethodWorkInner(work: MethodWork, colorDecoder?: () => Promise<BrowserColorDecoder>,
  subjectSupport?: () => Promise<CatalogueSubjectSupport>,
  capabilitySessions?: () => Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | undefined>) {
  const { matteDirectory: _matteDirectory, ...input } = work;
  const subject = subjectSupport ? await subjectSupport() : undefined;
  const sessions = capabilitySessions ? await capabilitySessions() : undefined;
  let capturedProgram = null as { program: LayerProgram; placement?: CataloguePlacedMarkMeasurement } | null;
  const result = await prepareCatalogueMethod({
    ...input,
    colorDecoder,
    ...(work.captureProgram ? { onProgramRendered: (program: LayerProgram, placement?: CataloguePlacedMarkMeasurement) => { capturedProgram = { program, placement }; } } : {}),
    ...(subject ? { subject } : {}),
    ...(sessions ? { capabilitySessions: sessions } : {}),
  });
  const candidate = result.status === 'checks-passed' ? result.candidate : 'draft' in result ? result.draft : undefined;
  const { framingFallback } = result;
  const method = framingFallback?.method ?? work.method as Parameters<typeof encodeLocalMethodOutputs>[1];
  const keptOwnSize = !!candidate && 'derived' in result.receipt && result.receipt.derived?.marginAdjusted === true;
  const box = candidate?.transform.placedBox;
  const outputFill = (keptOwnSize || framingFallback?.kind === 'keep-size') && candidate && box
    ? Math.max((box.right - box.left) / candidate.width, (box.bottom - box.top) / candidate.height)
    : undefined;
  return { status: result.status, receipt: result.receipt,
    ...(result.holdReason ? { holdReason: result.holdReason } : {}),
    outputs: candidate && 'methodDigest' in result.receipt ? await encodeLocalMethodOutputs(candidate, method, result.receipt) : [],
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
  const result = await executeMethodWorkInner(work, colorDecoder, subjectSupport, capabilitySessions);
  if (work.captionMethod && result.status === 'needs-check' && result.receipt.failures.length === 1
    && result.receipt.failures[0] === 'margin-text') {
    const { captionMethod, roleProgram: _roleProgram, ...original } = work;
    // Recompile the caption Look so the exported editable method and its pixel operations agree.
    const retry = await executeMethodWorkInner({ ...original, method: captionMethod }, colorDecoder, subjectSupport, capabilitySessions);
    if (retry.status === 'checks-passed' && 'derived' in retry.receipt && retry.receipt.derived?.marginTextLeftOut) return retry;
  }
  return result;
}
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
/** Budget decoded rasters, encoded results and each worker's optional local model and decoder. */
export function methodWorkerCount(
  requested: number | undefined,
  available = process.availableMemory?.() ?? freemem(),
  cores = availableParallelism(),
) {
  if (requested !== undefined && (!Number.isSafeInteger(requested) || requested < 1 || requested > MAX_JOBS)) {
    throw new Error('Jobs must be an integer from 1 to 32.');
  }
  return Math.max(1, Math.min(requested ?? MAX_JOBS, cores, Math.floor((available - GIB) / (5 * GIB))));
}

interface WorkerContext {
  readonly run: MethodWorkContext;
  readonly subjectAdmission: MethodSubjectAdmission;
}
type Request =
  | { readonly type: 'prepare'; readonly photo: MethodSetPhoto }
  | { readonly type: 'execute'; readonly photo: MethodPhoto; readonly context?: WorkerContext };
type Reply =
  | { readonly type: 'prepared'; readonly photo: PreparedMethodSetPhoto | null }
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
