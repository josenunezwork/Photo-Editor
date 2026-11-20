import { fork } from 'node:child_process';
import { freemem } from 'node:os';
import { fileURLToPath } from 'node:url';
import { INTERNAL_METHOD_ERROR, type LocalMethodParameters } from '@/lib/automation/generalImage/methodInvocation';
import type { BrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { openMethodCapabilitySessions } from '@/lib/automation/generalImage/methodCapabilitySessions';
import type { LocalMethodCapabilitySessionHandle } from '@/lib/automation/generalImage/methodLocalRunner';
import { encodeLocalMethodOutputs } from '@/lib/automation/generalImage/methodOutputs';
import { parseStoredGeneralImageMethodDefinition } from '@/lib/automation/generalImage/methodProtocol';
import { openNodeCapabilitySandbox } from './capabilityNodeSandbox';
import { openCatalogueSubjectSupport, prepareCatalogueMethod, reportMethodExecutionError, type CatalogueSubjectSupport } from './localMethod';
import { assertMethodSubjectAdmission, methodSubjectAdmission, MethodSubjectAdmissionError, type MethodSubjectAdmission } from './methodSubjectAdmission';
import { startBrowserColorDecoder, type BrowserColorDecoder } from '../marketplaceBatch/decode';

export interface MethodWork {
  readonly method: unknown; readonly parameters: LocalMethodParameters; readonly bytes: Uint8Array;
  /** Agent-supplied mattes named by the original file's sha256 (`--mattes`). */
  readonly matteDirectory?: string;
  readonly subjectOverride?: string;
  readonly markSet?: BrandMarkSet;
  /** Precomputed set-reducer summaries keyed by `capabilityId` for `photo-and-set-summary` capabilities. */
  readonly capabilitySetSummaries?: Readonly<Record<string, Uint8Array>>;
}
export async function executeMethodWork(work: MethodWork, colorDecoder?: () => Promise<BrowserColorDecoder>,
  subjectSupport?: () => Promise<CatalogueSubjectSupport>,
  capabilitySessions?: () => Promise<ReadonlyMap<string, LocalMethodCapabilitySessionHandle> | undefined>) {
  const { matteDirectory: _matteDirectory, ...input } = work;
  const subject = subjectSupport ? await subjectSupport() : undefined;
  const sessions = capabilitySessions ? await capabilitySessions() : undefined;
  const result = await prepareCatalogueMethod({
    ...input,
    colorDecoder,
    ...(subject ? { subject } : {}),
    ...(sessions ? { capabilitySessions: sessions } : {}),
  });
  const candidate = result.status === 'checks-passed' ? result.candidate : 'draft' in result ? result.draft : undefined;
  return { status: result.status, receipt: result.receipt,
    outputs: candidate && 'methodDigest' in result.receipt ? await encodeLocalMethodOutputs(candidate, work.method as Parameters<typeof encodeLocalMethodOutputs>[1], result.receipt) : [] };
}
export type MethodWorkResult = Awaited<ReturnType<typeof executeMethodWork>>;

/** Each process reserves 5 GiB; at most four coexist even on large machines. */
export function methodWorkerCount(requested = 2, available = freemem()) {
  if (!Number.isSafeInteger(requested) || requested < 1 || requested > 32) throw new Error('Jobs must be an integer from 1 to 32.');
  return Math.max(1, Math.min(requested, 4, Math.floor((available - 1024 ** 3) / (5 * 1024 ** 3))));
}
export function createMethodWorker(subjectAdmission: MethodSubjectAdmission) {
  const child = fork(fileURLToPath(new URL('../../node_modules/vite-node/vite-node.mjs', import.meta.url)),
    [fileURLToPath(import.meta.url), '--method-worker'], { serialization: 'advanced', stdio: ['ignore', 'ignore', 'inherit', 'ipc'], execArgv: [] });
  const exited = new Promise<void>(resolve => child.once('exit', () => resolve()));
  return {
    execute(work: MethodWork): Promise<MethodWorkResult> {
      return new Promise((resolve, reject) => {
        const cleanup = () => { child.off('message', message); child.off('exit', exit); child.off('error', error); };
        const message = (reply: { result?: MethodWorkResult; error?: string; admissionChanges?: readonly string[] }) => {
          cleanup();
          if (reply.result) resolve(reply.result);
          else if (reply.admissionChanges) reject(new MethodSubjectAdmissionError(reply.admissionChanges));
          else reject(new Error(reply.error ?? 'method-worker-failed'));
        };
        const exit = () => { cleanup(); reject(new Error('method-worker-exited')); };
        const error = (cause: Error) => { cleanup(); reject(cause); };
        child.once('message', message); child.once('exit', exit); child.once('error', error);
        child.send({ work, subjectAdmission }, cause => { if (cause) error(cause); });
      });
    },
    async close() { if (child.connected) child.disconnect(); await exited; },
  };
}

if (process.argv.includes('--method-worker')) {
  let decoder: Promise<BrowserColorDecoder> | undefined;
  // One subject support per worker process: the local SAM child starts on first use and is closed with the worker.
  let subject: ReturnType<typeof openCatalogueSubjectSupport> | undefined;
  // One OS child-process sandbox per capability per worker process; closed when the worker exits.
  let capabilityHandles: ReturnType<typeof openMethodCapabilitySessions> | undefined;
  const close = async () => {
    try {
      await (await capabilityHandles)?.close();
      await (await subject)?.close();
      await (await decoder)?.close();
    } finally { process.exit(); }
  };
  process.once('disconnect', () => { void close(); });
  process.once('SIGTERM', () => { void close(); });
  process.once('SIGINT', () => { void close(); });
  process.on('message', ({ work, subjectAdmission }: { work: MethodWork; subjectAdmission: MethodSubjectAdmission }) => {
    void executeMethodWork(work, () => decoder ??= startBrowserColorDecoder(),
      async () => {
        const { support } = await (subject ??= openCatalogueSubjectSupport({ method: work.method,
          ...(work.matteDirectory ? { matteDirectory: work.matteDirectory } : {}) }));
        assertMethodSubjectAdmission(subjectAdmission, methodSubjectAdmission(support));
        return support;
      },
      async () => {
        const parsed = parseStoredGeneralImageMethodDefinition(work.method);
        const bindings = parsed?.schema === 'general-image-method-v6' ? (parsed.artifact.capabilities ?? []) : [];
        if (bindings.length === 0) return undefined;
        const opened = await (capabilityHandles ??= openMethodCapabilitySessions(bindings, {
          openSandbox: def => openNodeCapabilitySandbox(def),
          precomputedSummaries: work.capabilitySetSummaries,
        }));
        return opened.sessions;
      }).then(
      result => { if (process.connected) process.send?.({ result }); },
      (error: unknown) => {
        if (error instanceof MethodSubjectAdmissionError) {
          if (process.connected) process.send?.({ admissionChanges: error.changes });
          return;
        }
        reportMethodExecutionError(error);
        if (process.connected) process.send?.({ error: INTERNAL_METHOD_ERROR });
      },
    );
  });
}
