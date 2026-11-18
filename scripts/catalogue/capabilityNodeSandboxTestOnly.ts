/**
 * Test-only Node child-process security-probe entry for `project-capability-v1`.
 *
 * Never imported by production code (`capabilityCompiler.policy.test.ts` guards every non-test
 * file under `src/` and `scripts/` against importing this module or referencing its option names).
 * Spawns the exact production `--permission` child arguments and stdout frame reader from
 * `capabilityNodeSandbox.ts` while allowing adversarial tests to inject raw uninstrumented code,
 * disable the inner JS kill-list, or simulate compromised-child framing attacks.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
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
  createParentStdoutFrameReader,
  nextRandomCapabilityRunId,
  type CapabilityNodeSession,
  type ParentStdoutFrameReader,
} from './capabilityNodeSandbox';

export interface CapabilityNodeSecurityTestOptions extends CapabilitySecurityTestOptions {
  readonly nodeExecPath?: string;
}

type PipedChild = ChildProcessByStdio<Writable, Readable, Readable>;

interface TestChildState {
  readonly proc: PipedChild;
  readonly tempDir: string;
  readonly reader: ParentStdoutFrameReader;
  hadStrayStderr: boolean;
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
    target.reader.cancel();
    target.onReply = null;
    target.onCrash = null;
    if (target.proc.exitCode === null && target.proc.signalCode === null) {
      await new Promise<void>((resolveKill) => {
        target.proc.once('close', () => resolveKill());
        try { target.proc.stdin.destroy(); } catch { /* teardown is best-effort: the target may already be gone */ }
        try { target.proc.kill('SIGKILL'); } catch { resolveKill(); }
      });
    }
    try { rmSync(target.tempDir, { recursive: true, force: true }); } catch { /* teardown is best-effort: the target may already be gone */ }
  };

  const spawnAndInitChild = async (): Promise<TestChildState> => {
    if (closed) throw new Error('capability-session-closed');
    if (
      activeChild
      && !activeChild.hadStrayStderr
      && activeChild.proc.exitCode === null
      && activeChild.proc.signalCode === null
    ) {
      return activeChild;
    }
    await hardKillChild();

    const tempDir = mkdtempSync(join(tmpdir(), 'gimpshop-cap-test-'));
    const proc = spawn(execPath, spawnArgs, {
      cwd: tempDir,
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stderrTail = '';

    const state: TestChildState = {
      proc,
      tempDir,
      hadStrayStderr: false,
      onReply: null,
      onCrash: null,
      reader: createParentStdoutFrameReader({
        onFrame: (headerRaw, payload) => {
          state.onReply?.(headerRaw, payload);
        },
        onFatal: (reason) => {
          if (state.onCrash) {
            state.onCrash(reason);
          } else {
            void hardKillChild();
          }
        },
      }),
    };

    proc.stderr.on('data', (chunk: Buffer) => {
      if (chunk.length === 0) return;
      state.hadStrayStderr = true;
      if (stderrTail.length < 512) {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(0, 512);
      }
      if (!state.reader.isAwaitingReply()) {
        void hardKillChild();
      }
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      state.reader.push(chunk);
    });

    proc.on('error', (err) => state.onCrash?.(err.message || 'capability-worker-crashed'));
    proc.on('exit', (code, signal) => {
      const detail = stderrTail.trim()
        ? stderrTail.trim()
        : `capability-worker-exited:${code ?? signal ?? 'unknown'}`;
      if (state.onCrash) {
        state.onCrash(detail);
      } else {
        try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* teardown is best-effort: the target may already be gone */ }
      }
    });

    activeChild = state;

    const initId = nextRandomCapabilityRunId();
    await new Promise<void>((resolveInit, rejectInit) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        state.reader.cancel();
        void hardKillChild().finally(() => rejectInit(new Error('capability-deadline-exceeded')));
      }, Math.max(2_000, def.limits.maxMilliseconds * 4));

      state.reader.beginReply(0);
      state.onReply = (headerRaw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        state.onReply = null;
        state.onCrash = null;
        if (state.hadStrayStderr) {
          void hardKillChild().finally(() => rejectInit(new Error('capability-stray-stderr')));
          return;
        }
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
        state.reader.cancel();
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
    maxExpectedReplyBytes: number,
    timeoutMs: number,
  ): Promise<{ readonly buffer: ArrayBuffer } & CapabilityExecutionMetrics> =>
    enqueue(async () => {
      const child = await spawnAndInitChild();
      const id = nextRandomCapabilityRunId();
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(def.limits.maxMemoryBytes, inputByteLength);
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;
        const finishFailure = (message: string): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          child.reader.cancel();
          child.onReply = null;
          child.onCrash = null;
          void hardKillChild().finally(() => reject(new Error(message)));
        };
        const timer = setTimeout(() => finishFailure('capability-deadline-exceeded'), timeoutMs);

        child.reader.beginReply(maxExpectedReplyBytes);
        child.onReply = (headerRaw, payload) => {
          if (settled) return;
          if (child.hadStrayStderr) {
            finishFailure('capability-stray-stderr');
            return;
          }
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
        writeRequestFrame(child.proc.stdin, { ...header, id, timeoutMs }, rgbaBytes, summaryBytes);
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
        CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes,
        Math.min(4_000, Math.max(1_000, def.limits.maxMilliseconds * 4)),
      );
      return { summary: new Uint8Array(res.buffer), elapsedMs: res.elapsedMs, usedBytes: res.usedBytes, fuelRemaining: res.fuelRemaining };
    },
    async executePhoto(photo, summary) {
      const inputBytes = photo.rgba.byteLength + (summary ? summary.byteLength : 0);
      const maxExpectedReplyBytes = effectiveCapabilityMemoryBytes(def.limits.maxMemoryBytes, inputBytes);
      const res = await dispatchOnce(
        { op: 'run', width: photo.width, height: photo.height, count: 1 },
        photo.rgba,
        summary,
        def.outputKind,
        inputBytes,
        maxExpectedReplyBytes,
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

function encodeTestReplyFrame(headerObj: Record<string, unknown>, payload?: Uint8Array): Buffer {
  const headerBuf = Buffer.from(JSON.stringify(headerObj), 'utf8');
  const payloadLen = payload ? payload.byteLength : 0;
  const prefix = Buffer.allocUnsafe(8);
  prefix.writeUInt32BE(headerBuf.byteLength >>> 0, 0);
  prefix.writeUInt32BE(payloadLen >>> 0, 4);
  return payloadLen > 0
    ? Buffer.concat([prefix, headerBuf, Buffer.from(payload!.buffer, payload!.byteOffset, payload!.byteLength)])
    : Buffer.concat([prefix, headerBuf]);
}

export interface NodeChildEnvironmentProbeReport {
  readonly childCwd: string;
  readonly envKeys: readonly string[];
  readonly initIdWasRandom: boolean;
  readonly runIdsWereRandomAndDistinct: boolean;
  readonly forgedNextRunReplyRejected: boolean;
  readonly sequentialIdReplyRejected: boolean;
  readonly strayIdleStdoutKilledChild: boolean;
  readonly oversizedReplyBufferRejected: boolean;
}

/**
 * Security-test probe that spawns real children with the production child flags/temp cwd/frame reader
 * to prove neutral cwd, empty env, random reply ids, buffer cap, and rejection of forged/stray replies.
 */
export async function probeNodeChildEnvironmentForSecurityTest(
  def: CapabilityDefinition,
): Promise<NodeChildEnvironmentProbeReport> {
  // 1. Verify temp cwd, empty env after bootstrap scrubbing, and random ids
  const tempDir = mkdtempSync(join(tmpdir(), 'gimpshop-cap-envprobe-'));
  let childCwd = '';
  let envKeys: string[] = [];
  try {
    const baseArgs = buildCapabilityChildNodeArgs(def.limits.maxMemoryBytes);
    const bootstrap = baseArgs[baseArgs.length - 1]!;
    const suffix = `;(() => { process.stderr.write('ENV_CWD=' + JSON.stringify({ cwd: process.cwd(), env: Object.keys(process.env) }) + '\\n'); process.exit(0); })();`;
    const proc = spawn(process.execPath, [...baseArgs.slice(0, -1), bootstrap + suffix], {
      cwd: tempDir,
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });
    const stderr = await new Promise<string>((resolveOut, rejectOut) => {
      let buf = '';
      proc.stderr.on('data', (c: Buffer) => { buf += c.toString('utf8'); });
      proc.on('error', rejectOut);
      proc.on('exit', () => resolveOut(buf));
    });
    const line = stderr.split('\n').find((l) => l.startsWith('ENV_CWD='));
    if (!line) throw new Error(`Missing ENV_CWD line: ${stderr}`);
    const parsed = JSON.parse(line.slice('ENV_CWD='.length)) as { cwd: string; env: string[] };
    childCwd = parsed.cwd;
    envKeys = parsed.env;
  } finally {
    try { rmSync(tempDir, { recursive: true, force: true }); } catch { /* teardown is best-effort: the target may already be gone */ }
  }

  const initId = nextRandomCapabilityRunId();
  const runId1 = nextRandomCapabilityRunId();
  const runId2 = nextRandomCapabilityRunId();
  const initIdWasRandom = initId > 1_000;
  const runIdsWereRandomAndDistinct =
    runId1 !== initId && runId2 !== runId1 && runId2 !== runId1 + 1 && runId1 > 1_000 && runId2 > 1_000;

  // 2. Forged next-run reply appended right after a valid reply frame -> must be fatal ('capability-stray-stdout')
  let forgedNextRunReplyRejected = false;
  {
    let fatalReason = '';
    const reader = createParentStdoutFrameReader({
      onFrame: () => {},
      onFatal: (reason) => { fatalReason = reason; },
    });
    reader.beginReply(1024);
    const validFrame = encodeTestReplyFrame(
      { id: runId1, ok: true, kind: def.outputKind, usedBytes: 16, fuelRemaining: 100 },
      new Uint8Array(16),
    );
    const forgedNextFrame = encodeTestReplyFrame(
      { id: runId1 + 1, ok: true, kind: def.outputKind, usedBytes: 16, fuelRemaining: 100 },
      new Uint8Array(16),
    );
    reader.push(Buffer.concat([validFrame, forgedNextFrame]));
    forgedNextRunReplyRejected = fatalReason === 'capability-stray-stdout';
  }

  // 3. Forged reply with guessed sequential id (1 or runId1 + 1) instead of random runId2 -> rejected by envelope check
  let sequentialIdReplyRejected = false;
  {
    const guessedPayload = new Uint8Array(16);
    const envCheck = validateWorkerReplyEnvelope(
      {
        id: runId1 + 1,
        ok: true,
        kind: def.outputKind,
        buffer: guessedPayload.buffer,
        usedBytes: 16,
        fuelRemaining: 100,
      },
      runId2,
      def.outputKind,
      1024 * 1024,
    );
    sequentialIdReplyRejected = !envCheck.valid;
  }

  // 4. Stray bytes arriving on stdout while child is idle between runs -> fatal ('capability-stray-stdout')
  let strayIdleStdoutKilledChild = false;
  {
    let fatalReason = '';
    const reader = createParentStdoutFrameReader({
      onFrame: () => {},
      onFatal: (reason) => { fatalReason = reason; },
    });
    // Idle (beginReply not called)
    reader.push(Buffer.from('stray-forged-bytes'));
    strayIdleStdoutKilledChild = fatalReason === 'capability-stray-stdout';
  }

  // 5. Oversized reply stream exceeding parent read buffer cap -> fatal ('capability-reply-buffer-exceeded')
  let oversizedReplyBufferRejected = false;
  {
    let fatalReason = '';
    const reader = createParentStdoutFrameReader({
      onFrame: () => {},
      onFatal: (reason) => { fatalReason = reason; },
    });
    reader.beginReply(256); // max buffer = 8 + 4096 + 256 = 4360 bytes
    reader.push(Buffer.alloc(5000));
    oversizedReplyBufferRejected = fatalReason === 'capability-reply-buffer-exceeded';
  }

  return {
    childCwd,
    envKeys,
    initIdWasRandom,
    runIdsWereRandomAndDistinct,
    forgedNextRunReplyRejected,
    sequentialIdReplyRejected,
    strayIdleStdoutKilledChild,
    oversizedReplyBufferRejected,
  };
}
