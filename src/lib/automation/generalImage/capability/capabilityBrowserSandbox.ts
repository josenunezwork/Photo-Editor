/**
 * Browser `Blob` Worker sandbox coordinator for `project-capability-v1`.
 *
 * Untrusted capability code runs off the main thread inside a dedicated `Blob` Worker whose ambient
 * globals and prototypes are locked down at startup. Inputs cross `postMessage` only as copied,
 * transferred `ArrayBuffer`s; an external wall-clock timer calls `worker.terminate()` on deadline;
 * any error, timeout, or malformed Worker reply terminates and replaces the Worker; and every
 * returned buffer passes `validateCapabilityOutput` before callers can read it.
 *
 * Fail direction: invalid definitions, bad raster dimensions, Worker crashes, timeouts, unapproved
 * reply shapes, or out-of-range outputs reject fail-closed and tear down the Worker.
 *
 * Pointer: `scripts/catalogue/capabilityNodeSandbox.ts` mirrors these exact limits on the CLI.
 */
import {
  CAPABILITY_HARD_CEILINGS,
  effectiveCapabilityMemoryBytes,
  parseCapabilityDefinition,
  validateCapabilityOutput,
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
  type CapabilityOutputKind,
  type CapabilityValidatedResult,
} from './capabilityProtocol';
import {
  buildCapabilityWorkerSource,
  type CapabilityWorkerInternalTestOptions,
} from './capabilityWorkerSource';

export interface CapabilityPhotoInput {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface CapabilitySetRastersInput {
  readonly count: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface CapabilityExecutionMetrics {
  readonly elapsedMs: number;
  readonly usedBytes: number;
  readonly fuelRemaining: number;
}

export interface CapabilityMaskRunOutput extends CapabilityExecutionMetrics {
  readonly mask: Uint8Array;
  readonly nonZeroPixels: number;
  readonly changedFraction: number;
}

export interface CapabilityBrowserSandboxOptions extends CapabilityWorkerInternalTestOptions {
  readonly freshWorkerPerRun?: boolean;
}

export interface CapabilityBrowserSession {
  reduceSet(rasters: CapabilitySetRastersInput): Promise<{
    readonly summary: Uint8Array;
    readonly elapsedMs: number;
    readonly usedBytes: number;
    readonly fuelRemaining: number;
  }>;
  executePhoto(
    photo: CapabilityPhotoInput,
    summary?: Uint8Array,
  ): Promise<{ readonly result: CapabilityValidatedResult } & CapabilityExecutionMetrics>;
  runPhoto(photo: CapabilityPhotoInput, summary?: Uint8Array): Promise<CapabilityMaskRunOutput>;
  close(): void;
}

function assertValidPhotoInput(photo: CapabilityPhotoInput, summary?: Uint8Array): void {
  if (
    !Number.isSafeInteger(photo.width)
    || !Number.isSafeInteger(photo.height)
    || photo.width < 1
    || photo.height < 1
    || photo.width > CAPABILITY_HARD_CEILINGS.maxInputDimension
    || photo.height > CAPABILITY_HARD_CEILINGS.maxInputDimension
    || photo.width * photo.height > CAPABILITY_HARD_CEILINGS.maxInputPixels
  ) {
    throw new Error('capability-invalid-photo-dimensions');
  }
  if (!(photo.rgba instanceof Uint8Array) || photo.rgba.byteLength !== photo.width * photo.height * 4) {
    throw new Error('capability-invalid-photo-rgba');
  }
  if (summary !== undefined) {
    if (!(summary instanceof Uint8Array) || summary.byteLength > CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes) {
      throw new Error('capability-invalid-set-summary');
    }
  }
}

function assertValidSetRastersInput(def: CapabilityDefinition, rasters: CapabilitySetRastersInput): void {
  if (def.inputKind !== 'photo-and-set-summary' || !def.setReducerSource) {
    throw new Error('capability-no-set-reducer');
  }
  if (
    !Number.isSafeInteger(rasters.count)
    || rasters.count < 1
    || rasters.count > 2_048
    || !Number.isSafeInteger(rasters.width)
    || !Number.isSafeInteger(rasters.height)
    || rasters.width < 1
    || rasters.height < 1
    || rasters.width > 256
    || rasters.height > 256
    || rasters.count * rasters.width * rasters.height > CAPABILITY_HARD_CEILINGS.maxInputPixels
  ) {
    throw new Error('capability-invalid-set-dimensions');
  }
  if (
    !(rasters.rgba instanceof Uint8Array)
    || rasters.rgba.byteLength !== rasters.count * rasters.width * rasters.height * 4
  ) {
    throw new Error('capability-invalid-set-rgba');
  }
}

export function openBrowserCapabilitySandbox(
  def: CapabilityDefinition,
  options?: CapabilityBrowserSandboxOptions,
): CapabilityBrowserSession {
  const bypass = options?.rawUninstrumentedBypassForAttackTest;
  const validated = bypass ? def : parseCapabilityDefinition(def);
  if (!validated) {
    throw new Error('Invalid capability definition.');
  }

  const script = buildCapabilityWorkerSource(validated, 'browser', options);
  const blob = new Blob([script], { type: 'text/javascript' });
  const blobUrl = URL.createObjectURL(blob);

  let worker: Worker | null = null;
  let closed = false;
  let nextId = 1;
  let queue: Promise<void> = Promise.resolve();

  const killWorker = (): void => {
    if (worker) {
      const dead = worker;
      worker = null;
      dead.terminate();
    }
  };

  const ensureWorker = (): Worker => {
    if (closed) throw new Error('capability-session-closed');
    if (!worker) {
      worker = new Worker(blobUrl);
    }
    return worker;
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  const dispatchOnce = (
    payload: Record<string, unknown>,
    transfer: Transferable[],
    expectedKind: CapabilityOutputKind | 'set-summary',
    inputByteLength: number,
    timeoutMs: number,
  ): Promise<{ readonly buffer: ArrayBuffer } & CapabilityExecutionMetrics> =>
    enqueue(() => {
      const w = ensureWorker();
      const id = nextId++;
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(
        validated.limits.maxMemoryBytes,
        inputByteLength,
      );
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = (): void => {
          w.removeEventListener('message', onMessage);
          w.removeEventListener('error', onError);
          w.removeEventListener('messageerror', onMessageError);
        };
        const finishError = (message: string): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          killWorker();
          reject(new Error(message));
        };
        const timer = setTimeout(() => {
          finishError('capability-deadline-exceeded');
        }, timeoutMs);

        const onMessage = (ev: MessageEvent<unknown>): void => {
          if (settled) return;
          const env = validateWorkerReplyEnvelope(ev.data, id, expectedKind, maxAllowedMemoryBytes);
          if (!env.valid) {
            finishError(env.error);
            return;
          }
          if (!env.ok) {
            finishError(env.error);
            return;
          }
          settled = true;
          clearTimeout(timer);
          cleanup();
          if (options?.freshWorkerPerRun) {
            killWorker();
          }
          const elapsedMs = performance.now() - t0;
          resolve({
            buffer: env.buffer,
            elapsedMs,
            usedBytes: env.usedBytes,
            fuelRemaining: env.fuelRemaining,
          });
        };

        const onError = (ev: ErrorEvent): void => {
          ev.preventDefault();
          finishError(ev.message || 'capability-worker-crashed');
        };

        const onMessageError = (): void => {
          finishError('capability-worker-message-error');
        };

        w.addEventListener('message', onMessage);
        w.addEventListener('error', onError);
        w.addEventListener('messageerror', onMessageError);
        w.postMessage({ ...payload, id }, transfer);
      });
    });

  return {
    async reduceSet(rasters) {
      assertValidSetRastersInput(validated, rasters);
      const copy = new Uint8Array(rasters.rgba.length);
      copy.set(rasters.rgba);
      const res = await dispatchOnce(
        {
          op: 'reduceSet',
          count: rasters.count,
          width: rasters.width,
          height: rasters.height,
          rgbaBuffer: copy.buffer,
        },
        [copy.buffer],
        'set-summary',
        copy.byteLength,
        Math.min(4_000, Math.max(1_000, validated.limits.maxMilliseconds * 4)),
      );
      if (res.buffer.byteLength > CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes) {
        throw new Error('invalid-set-summary');
      }
      return {
        summary: new Uint8Array(res.buffer),
        elapsedMs: res.elapsedMs,
        usedBytes: res.usedBytes,
        fuelRemaining: res.fuelRemaining,
      };
    },

    async executePhoto(photo, summary) {
      assertValidPhotoInput(photo, summary);
      const rgbaCopy = new Uint8Array(photo.rgba.length);
      rgbaCopy.set(photo.rgba);
      const transfers: Transferable[] = [rgbaCopy.buffer];
      let summaryBuffer: ArrayBuffer | undefined;
      let inputBytes = rgbaCopy.byteLength;
      if (summary && summary.length > 0) {
        const sCopy = new Uint8Array(summary.length);
        sCopy.set(summary);
        summaryBuffer = sCopy.buffer;
        transfers.push(summaryBuffer);
        inputBytes += sCopy.byteLength;
      }
      const res = await dispatchOnce(
        { op: 'run', width: photo.width, height: photo.height, rgbaBuffer: rgbaCopy.buffer, summaryBuffer },
        transfers,
        validated.outputKind,
        inputBytes,
        validated.limits.maxMilliseconds,
      );
      const checked = validateCapabilityOutput(validated, res.buffer, photo.width, photo.height);
      if (!checked.ok) {
        killWorker();
        throw new Error(checked.reason);
      }
      return {
        result: checked.value,
        elapsedMs: res.elapsedMs,
        usedBytes: res.usedBytes,
        fuelRemaining: res.fuelRemaining,
      };
    },

    async runPhoto(photo, summary) {
      const { result, elapsedMs, usedBytes, fuelRemaining } = await this.executePhoto(photo, summary);
      if (result.kind !== 'exclusion-mask' && result.kind !== 'subject-mask') {
        throw new Error(`Capability '${validated.capabilityId}' produces '${result.kind}', not a mask.`);
      }
      return {
        mask: result.mask,
        nonZeroPixels: result.nonZeroPixels,
        changedFraction: result.changedFraction,
        elapsedMs,
        usedBytes,
        fuelRemaining,
      };
    },

    close() {
      if (closed) return;
      closed = true;
      killWorker();
      URL.revokeObjectURL(blobUrl);
    },
  };
}

export async function runBrowserCapabilityOnce(
  def: CapabilityDefinition,
  photo: CapabilityPhotoInput,
  summary?: Uint8Array,
): Promise<{ readonly result: CapabilityValidatedResult } & CapabilityExecutionMetrics> {
  const session = openBrowserCapabilitySandbox(def, { freshWorkerPerRun: true });
  try {
    return await session.executePhoto(photo, summary);
  } finally {
    session.close();
  }
}

export async function runCapabilitySelfTestsInBrowser(def: CapabilityDefinition): Promise<void> {
  const session = openBrowserCapabilitySandbox(def);
  try {
    for (let i = 0; i < def.selfTests.length; i += 1) {
      const test = def.selfTests[i]!;
      const rgba = new Uint8Array(test.rgba);
      const summary = test.setSummary ? new Uint8Array(test.setSummary) : undefined;
      const { result } = await session.executePhoto({ width: test.width, height: test.height, rgba }, summary);

      if ('expectNonZeroMin' in test) {
        if (result.kind !== 'exclusion-mask' && result.kind !== 'subject-mask') {
          throw new Error(`Self-test '${test.name}' expected mask output.`);
        }
        if (result.nonZeroPixels < test.expectNonZeroMin || result.nonZeroPixels > test.expectNonZeroMax) {
          throw new Error(
            `Self-test '${test.name}' failed nonZero bounds: got ${result.nonZeroPixels}, expected [${test.expectNonZeroMin}..${test.expectNonZeroMax}].`,
          );
        }
        for (const idx of test.mustStayZeroIndices ?? []) {
          if (result.mask[idx] !== 0) {
            throw new Error(`Self-test '${test.name}' masked protected pixel ${idx}.`);
          }
        }
        for (const idx of test.mustMaskIndices ?? []) {
          if (result.mask[idx] === 0) {
            throw new Error(`Self-test '${test.name}' missed mark pixel ${idx}.`);
          }
        }
      } else if ('expectMin' in test) {
        if (result.kind !== 'measurement') {
          throw new Error(`Self-test '${test.name}' expected measurement output.`);
        }
        for (let k = 0; k < test.expectMin.length; k += 1) {
          const val = result.values[k]!;
          if (val < test.expectMin[k]! || val > test.expectMax[k]!) {
            throw new Error(`Self-test '${test.name}' measurement[${k}]=${val} outside expected bounds.`);
          }
        }
      } else {
        if (result.kind !== 'verdict') {
          throw new Error(`Self-test '${test.name}' expected verdict output.`);
        }
        if ((result.pass ? 1 : 0) !== test.expectPass) {
          throw new Error(`Self-test '${test.name}' verdict pass=${result.pass} did not match ${test.expectPass}.`);
        }
        if (test.expectReasonCode !== undefined && result.reasonCode !== test.expectReasonCode) {
          throw new Error(
            `Self-test '${test.name}' verdict reasonCode=${result.reasonCode} did not match ${test.expectReasonCode}.`,
          );
        }
      }
    }
  } finally {
    session.close();
  }
}
