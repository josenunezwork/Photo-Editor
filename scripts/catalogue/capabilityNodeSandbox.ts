/**
 * Command-line `node:worker_threads` sandbox coordinator for `project-capability-v1`.
 *
 * Executes compiled capabilities inside a dedicated `worker_threads.Worker` with V8 heap
 * `resourceLimits`, an inner `node:vm` context disabling string/WASM code generation, input-bound
 * memory ceilings, `ArrayBuffer` transferables only, external `worker.terminate()` wall-clock
 * deadlines, and `validateCapabilityOutput` checks identical to the browser `Blob` Worker path.
 *
 * Fail direction: invalid definitions, bad raster dimensions, Worker exits/errors, timeouts,
 * malformed messages, or invalid outputs reject fail-closed and terminate the Worker.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts` is the paired
 * browser coordinator.
 */
import { performance } from 'node:perf_hooks';
import { Worker } from 'node:worker_threads';

import type {
  CapabilityExecutionMetrics,
  CapabilityMaskRunOutput,
  CapabilityPhotoInput,
  CapabilitySetRastersInput,
} from '@/lib/automation/generalImage/capability/capabilityBrowserSandbox';
import {
  CAPABILITY_HARD_CEILINGS,
  effectiveCapabilityMemoryBytes,
  parseCapabilityDefinition,
  validateCapabilityOutput,
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
  type CapabilityOutputKind,
  type CapabilityValidatedResult,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  buildCapabilityWorkerSource,
  type CapabilityWorkerInternalTestOptions,
} from '@/lib/automation/generalImage/capability/capabilityWorkerSource';

export interface CapabilityNodeSandboxOptions extends CapabilityWorkerInternalTestOptions {
  readonly freshWorkerPerRun?: boolean;
}

export interface CapabilityNodeSession {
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
  close(): Promise<void>;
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

export function openNodeCapabilitySandbox(
  def: CapabilityDefinition,
  options?: CapabilityNodeSandboxOptions,
): CapabilityNodeSession {
  const bypass = options?.rawUninstrumentedBypassForAttackTest;
  const validated = bypass ? def : parseCapabilityDefinition(def);
  if (!validated) {
    throw new Error('Invalid capability definition.');
  }

  const script = buildCapabilityWorkerSource(validated, 'node', options);
  let worker: Worker | null = null;
  let closed = false;
  let nextId = 1;
  let queue: Promise<void> = Promise.resolve();

  const respawn = async (): Promise<void> => {
    if (worker) {
      const dead = worker;
      worker = null;
      await dead.terminate().catch(() => undefined);
    }
  };

  const ensureWorker = (): Worker => {
    if (closed) throw new Error('capability-session-closed');
    if (!worker) {
      worker = new Worker(script, {
        eval: true,
        resourceLimits: {
          maxOldGenerationSizeMb: Math.max(16, Math.ceil(validated.limits.maxMemoryBytes / (1024 * 1024)) + 16),
          maxYoungGenerationSizeMb: 16,
          stackSizeMb: 4,
        },
      });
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
    transfer: ArrayBuffer[],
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
          w.off('message', onMessage);
          w.off('error', onError);
          w.off('messageerror', onMessageError);
          w.off('exit', onExit);
        };
        const finishError = (message: string, shouldTerminate: boolean): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          if (shouldTerminate) {
            void respawn();
          } else {
            worker = null;
          }
          reject(new Error(message));
        };
        const timer = setTimeout(() => {
          finishError('capability-deadline-exceeded', true);
        }, timeoutMs);

        const onMessage = (reply: unknown): void => {
          if (settled) return;
          const env = validateWorkerReplyEnvelope(reply, id, expectedKind, maxAllowedMemoryBytes);
          if (!env.valid) {
            finishError(env.error, true);
            return;
          }
          if (!env.ok) {
            finishError(env.error, true);
            return;
          }
          settled = true;
          clearTimeout(timer);
          cleanup();
          if (options?.freshWorkerPerRun) {
            void respawn();
          }
          const elapsedMs = performance.now() - t0;
          resolve({
            buffer: env.buffer,
            elapsedMs,
            usedBytes: env.usedBytes,
            fuelRemaining: env.fuelRemaining,
          });
        };

        const onError = (err: Error): void => {
          finishError(err.message || 'capability-worker-crashed', true);
        };

        const onMessageError = (): void => {
          finishError('capability-worker-message-error', true);
        };

        const onExit = (code: number): void => {
          finishError(`capability-worker-exited:${code}`, false);
        };

        w.on('message', onMessage);
        w.on('error', onError);
        w.on('messageerror', onMessageError);
        w.on('exit', onExit);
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
      const transfers: ArrayBuffer[] = [rgbaCopy.buffer];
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
        await respawn();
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

    async close() {
      if (closed) return;
      closed = true;
      await respawn();
    },
  };
}

export async function runNodeCapabilityOnce(
  def: CapabilityDefinition,
  photo: CapabilityPhotoInput,
  summary?: Uint8Array,
): Promise<{ readonly result: CapabilityValidatedResult } & CapabilityExecutionMetrics> {
  const session = openNodeCapabilitySandbox(def, { freshWorkerPerRun: true });
  try {
    return await session.executePhoto(photo, summary);
  } finally {
    await session.close();
  }
}

export async function runCapabilitySelfTestsInNode(def: CapabilityDefinition): Promise<void> {
  const session = openNodeCapabilitySandbox(def);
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
    await session.close();
  }
}
