/**
 * Test-only Node child-process security-probe entry for `project-capability-v1`.
 *
 * Never imported by production code (`capabilityCompiler.policy.test.ts` guards every non-test
 * file under `src/` and `scripts/` against importing this module or referencing its option names).
 * Spawns the exact production `--permission` child arguments from `capabilityNodeSandbox.ts` while
 * allowing adversarial tests to inject raw uninstrumented code or disable the inner JS kill-list.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { performance } from 'node:perf_hooks';
import type { Readable, Writable } from 'node:stream';

import type { CapabilityExecutionMetrics } from '@/lib/automation/generalImage/capability/capabilityBrowserSandbox';
import {
  CAPABILITY_HARD_CEILINGS,
  effectiveCapabilityMemoryBytes,
  validateCapabilityOutput,
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
  type CapabilityOutputKind,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import {
  buildCapabilityWorkerSourceForSecurityTest,
  type CapabilitySecurityTestOptions,
} from '@/lib/automation/generalImage/capability/capabilitySandboxTestOnly';
import {
  buildCapabilityChildNodeArgs,
  type CapabilityNodeSession,
} from './capabilityNodeSandbox';

export interface CapabilityNodeSecurityTestOptions extends CapabilitySecurityTestOptions {
  readonly nodeExecPath?: string;
}

const MAX_HEADER_BYTES = 4_096;
const MAX_FRAME_PAYLOAD_BYTES = CAPABILITY_HARD_CEILINGS.maxInputPixels * 4 + CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes;
const MAX_PARENT_READ_BUFFER_BYTES = 8 + MAX_HEADER_BYTES + MAX_FRAME_PAYLOAD_BYTES;

type PipedChild = ChildProcessByStdio<Writable, Readable, Readable>;

interface TestChildState {
  readonly proc: PipedChild;
  readonly tempDir: string;
  awaitingReply: boolean;
  onReply: ((headerRaw: string, payload: Buffer) => void) | null;
  onCrash: ((reason: string) => void) | null;
}

function writeRequestFrame(
  stdin: Writable,
  header: Record<string, unknown>,
  rgbaBytes: Uint8Array,
  summaryBytes?: Uint8Array,
): void {
  const headerBuf = Buffer.from(JSON.stringify(header), 'utf8');
  const sLen = summaryBytes ? summaryBytes.byteLength : 0;
  const prefix = Buffer.allocUnsafe(12);
  prefix.writeUInt32BE(headerBuf.byteLength >>> 0, 0);
  prefix.writeUInt32BE(rgbaBytes.byteLength >>> 0, 4);
  prefix.writeUInt32BE(sLen >>> 0, 8);
  stdin.write(prefix);
  stdin.write(headerBuf);
  if (rgbaBytes.byteLength > 0) {
    stdin.write(Buffer.from(rgbaBytes.buffer, rgbaBytes.byteOffset, rgbaBytes.byteLength));
  }
  if (summaryBytes && sLen > 0) {
    stdin.write(Buffer.from(summaryBytes.buffer, summaryBytes.byteOffset, sLen));
  }
}

export function openNodeCapabilitySandboxForSecurityTest(
  def: CapabilityDefinition,
  options?: CapabilityNodeSecurityTestOptions,
): CapabilityNodeSession {
  const vmScriptSource = buildCapabilityWorkerSourceForSecurityTest(def, 'node', options);
  const vmScriptBytes = new TextEncoder().encode(vmScriptSource);
  const execPath = options?.nodeExecPath ?? process.execPath;
  const spawnArgs = buildCapabilityChildNodeArgs(def.limits.maxMemoryBytes);
  const freshWorkerPerRun = options?.freshWorkerPerRun ?? false;

  let activeChild: TestChildState | null = null;
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const hardKillChild = async (): Promise<void> => {
    if (!activeChild) return;
    const target = activeChild;
    activeChild = null;
    target.awaitingReply = false;
    target.onReply = null;
    target.onCrash = null;
    if (target.proc.exitCode === null && target.proc.signalCode === null) {
      await new Promise<void>((resolveKill) => {
        target.proc.once('close', () => resolveKill());
        try { target.proc.stdin.destroy(); } catch {}
        try { target.proc.kill('SIGKILL'); } catch { resolveKill(); }
      });
    }
    try { rmSync(target.tempDir, { recursive: true, force: true }); } catch {}
  };

  const spawnAndInitChild = async (): Promise<TestChildState> => {
    if (closed) throw new Error('capability-session-closed');
    if (activeChild && activeChild.proc.exitCode === null && activeChild.proc.signalCode === null) {
      return activeChild;
    }

    const tempDir = mkdtempSync(join(tmpdir(), 'gimpshop-cap-test-'));
    const proc = spawn(execPath, spawnArgs, {
      cwd: tempDir,
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const state: TestChildState = {
      proc,
      tempDir,
      awaitingReply: false,
      onReply: null,
      onCrash: null,
    };

    let outChunks: Buffer[] = [];
    let outBuffered = 0;
    let stderrTail = '';

    proc.stderr.on('data', (chunk: Buffer) => {
      if (stderrTail.length < 512) {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(0, 512);
      }
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      if (!state.awaitingReply) {
        outChunks = [];
        outBuffered = 0;
        state.onCrash?.('capability-stray-stdout');
        void hardKillChild();
        return;
      }
      outBuffered += chunk.length;
      if (outBuffered > MAX_PARENT_READ_BUFFER_BYTES) {
        outChunks = [];
        outBuffered = 0;
        state.onCrash?.('capability-reply-buffer-exceeded');
        return;
      }
      outChunks.push(chunk);
      if (outBuffered < 8) return;
      const head = outChunks[0]!.length >= 8 ? outChunks[0]! : Buffer.concat(outChunks, outBuffered);
      if (outChunks[0] !== head) {
        outChunks = [head];
      }
      const hLen = head.readUInt32BE(0);
      const pLen = head.readUInt32BE(4);
      if (hLen === 0 || hLen > MAX_HEADER_BYTES || pLen > MAX_FRAME_PAYLOAD_BYTES) {
        outChunks = [];
        outBuffered = 0;
        state.onCrash?.('capability-invalid-worker-message');
        return;
      }
      const total = 8 + hLen + pLen;
      if (outBuffered < total) return;
      if (outBuffered > total) {
        outChunks = [];
        outBuffered = 0;
        state.onCrash?.('capability-stray-stdout');
        return;
      }
      const merged = outChunks.length === 1 ? outChunks[0]! : Buffer.concat(outChunks, outBuffered);
      const headerRaw = merged.subarray(8, 8 + hLen).toString('utf8');
      const payload = merged.subarray(8 + hLen, total);
      outChunks = [];
      outBuffered = 0;
      state.awaitingReply = false;
      state.onReply?.(headerRaw, payload);
    });

    proc.on('error', (err) => state.onCrash?.(err.message || 'capability-worker-crashed'));
    proc.on('exit', (code, signal) => {
      const detail = stderrTail.trim()
        ? stderrTail.trim()
        : `capability-worker-exited:${code ?? signal ?? 'unknown'}`;
      state.onCrash?.(detail);
    });

    activeChild = state;

    const initId = randomInt(1, 281_474_976_710_655);
    await new Promise<void>((resolveInit, rejectInit) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        void hardKillChild().finally(() => rejectInit(new Error('capability-deadline-exceeded')));
      }, Math.max(2_000, def.limits.maxMilliseconds * 4));

      state.awaitingReply = true;
      state.onReply = (headerRaw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        state.onReply = null;
        state.onCrash = null;
        try {
          const parsed = JSON.parse(headerRaw) as { id?: number; ok?: boolean; error?: string };
          if (parsed && parsed.id === initId && parsed.ok === true) {
            resolveInit();
            return;
          }
          const errMsg = parsed && typeof parsed.error === 'string' ? parsed.error : 'capability-vm-init-failed';
          void hardKillChild().finally(() => rejectInit(new Error(errMsg)));
        } catch {
          void hardKillChild().finally(() => rejectInit(new Error('capability-invalid-worker-message')));
        }
      };

      state.onCrash = (reason) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        state.onReply = null;
        state.onCrash = null;
        void hardKillChild().finally(() => rejectInit(new Error(reason)));
      };

      writeRequestFrame(proc.stdin, { id: initId, op: 'init' }, vmScriptBytes);
    });

    return state;
  };

  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.then(() => undefined, () => undefined);
    return run;
  };

  const dispatchOnce = (
    header: Record<string, unknown>,
    rgbaBytes: Uint8Array,
    summaryBytes: Uint8Array | undefined,
    expectedKind: CapabilityOutputKind | 'set-summary',
    inputByteLength: number,
    timeoutMs: number,
  ): Promise<{ readonly buffer: ArrayBuffer } & CapabilityExecutionMetrics> =>
    enqueue(async () => {
      const child = await spawnAndInitChild();
      const id = randomInt(1, 281_474_976_710_655);
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(def.limits.maxMemoryBytes, inputByteLength);
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;
        const finishFailure = (message: string): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          child.awaitingReply = false;
          child.onReply = null;
          child.onCrash = null;
          void hardKillChild().finally(() => reject(new Error(message)));
        };
        const timer = setTimeout(() => finishFailure('capability-deadline-exceeded'), timeoutMs);

        child.awaitingReply = true;
        child.onReply = (headerRaw, payload) => {
          if (settled) return;
          let parsedHeader: Record<string, unknown>;
          try {
            parsedHeader = JSON.parse(headerRaw) as Record<string, unknown>;
          } catch {
            finishFailure('capability-invalid-worker-message');
            return;
          }
          let envelopeCandidate: Record<string, unknown> = parsedHeader;
          if (parsedHeader && parsedHeader.ok === true) {
            const detachedBuffer = new ArrayBuffer(payload.byteLength);
            new Uint8Array(detachedBuffer).set(payload);
            envelopeCandidate = { ...parsedHeader, buffer: detachedBuffer };
          }
          const env = validateWorkerReplyEnvelope(envelopeCandidate, id, expectedKind, maxAllowedMemoryBytes);
          if (!env.valid || !env.ok) {
            finishFailure(env.error);
            return;
          }
          settled = true;
          clearTimeout(timer);
          child.onReply = null;
          child.onCrash = null;
          const elapsedMs = performance.now() - t0;
          if (freshWorkerPerRun) {
            void hardKillChild().finally(() => resolve({ buffer: env.buffer, elapsedMs, usedBytes: env.usedBytes, fuelRemaining: env.fuelRemaining }));
            return;
          }
          resolve({ buffer: env.buffer, elapsedMs, usedBytes: env.usedBytes, fuelRemaining: env.fuelRemaining });
        };

        child.onCrash = (reason) => finishFailure(reason);
        writeRequestFrame(child.proc.stdin, { ...header, id }, rgbaBytes, summaryBytes);
      });
    });

  return {
    async reduceSet(rasters) {
      const res = await dispatchOnce(
        { op: 'reduceSet', count: rasters.count, width: rasters.width, height: rasters.height },
        rasters.rgba,
        undefined,
        'set-summary',
        rasters.rgba.byteLength,
        Math.min(4_000, Math.max(1_000, def.limits.maxMilliseconds * 4)),
      );
      return { summary: new Uint8Array(res.buffer), elapsedMs: res.elapsedMs, usedBytes: res.usedBytes, fuelRemaining: res.fuelRemaining };
    },
    async executePhoto(photo, summary) {
      const inputBytes = photo.rgba.byteLength + (summary ? summary.byteLength : 0);
      const res = await dispatchOnce(
        { op: 'run', width: photo.width, height: photo.height, count: 1 },
        photo.rgba,
        summary,
        def.outputKind,
        inputBytes,
        def.limits.maxMilliseconds,
      );
      const checked = validateCapabilityOutput(def, res.buffer, photo.width, photo.height);
      if (!checked.ok) {
        await hardKillChild();
        throw new Error(checked.reason);
      }
      return { result: checked.value, elapsedMs: res.elapsedMs, usedBytes: res.usedBytes, fuelRemaining: res.fuelRemaining };
    },
    async runPhoto(photo, summary) {
      const { result, elapsedMs, usedBytes, fuelRemaining } = await this.executePhoto(photo, summary);
      if (result.kind !== 'exclusion-mask' && result.kind !== 'subject-mask') {
        throw new Error(`Capability '${def.capabilityId}' produces '${result.kind}', not a mask.`);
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
      await hardKillChild();
    },
  };
}
