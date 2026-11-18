/**
 * Command-line OS child-process sandbox coordinator for `project-capability-v1`.
 *
 * Spawns an isolated Node child process under `--permission` (no filesystem, child-process,
 * worker-thread, native-addon, inspector, WASI, or network grants), `--disallow-code-generation-from-strings`,
 * `--max-old-space-size`, `env: {}`, clean `execArgv`, and raw `stdio` byte pipes only. Every request
 * and reply crosses the pipe as length-prefixed binary frames (never structured-cloned parent objects).
 * Inside the child, outer networking and module loaders are poisoned at boot, each run executes in a
 * brand-new `node:vm` context with string/WASM code generation disabled and zero outer-realm objects
 * passed in, and external deadlines reap the child with `SIGKILL`.
 *
 * Fail direction: invalid definitions, bad raster dimensions, child exits, timeouts, malformed binary
 * frames, or out-of-range outputs reject fail-closed and `SIGKILL` the child process.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts` is the paired
 * opaque-origin browser coordinator.
 */
import { spawn, type ChildProcessByStdio } from 'node:child_process';
import { performance } from 'node:perf_hooks';
import type { Readable, Writable } from 'node:stream';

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
  /** Optional explicit Node binary path (for testing Node 24.20 vs active `process.execPath`). */
  readonly nodeExecPath?: string;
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

const MAX_HEADER_BYTES = 4_096;
const MAX_FRAME_PAYLOAD_BYTES = CAPABILITY_HARD_CEILINGS.maxInputPixels * 4 + CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes;

const CHILD_HOST_BOOTSTRAP = `'use strict';
(() => {
  const _vm = require('node:vm');
  const _createContext = _vm.createContext;
  let _ScriptCtor = _vm.Script;
  const _Buffer = Buffer;
  const _BufferAlloc = Buffer.allocUnsafe;
  const _BufferFrom = Buffer.from;
  const _BufferConcat = Buffer.concat;
  const _stdin = process.stdin;
  const _stdout = process.stdout;
  const _jsonParse = JSON.parse;
  const _jsonStringify = JSON.stringify;

  // Scrub any OS/dyld-injected key (such as macOS __CF_USER_TEXT_ENCODING) so process.env is completely empty.
  for (const envKey of Object.keys(process.env)) {
    try { delete process.env[envKey]; } catch {}
  }

  // Defence in depth on Node 24.20 (where --permission does not yet include --allow-net):
  // poison outer socket/DNS/HTTP/module APIs before any untrusted code or VM script is loaded.
  const _denyNet = () => {
    const err = new Error('capability-child-network-denied');
    err.code = 'ERR_ACCESS_DENIED';
    throw err;
  };
  for (const modName of ['node:net', 'node:dgram', 'node:tls', 'node:dns', 'node:http', 'node:https', 'node:http2']) {
    try {
      const m = require(modName);
      if (m && m.Socket && m.Socket.prototype) {
        for (const fn of ['connect', 'bind', 'send']) {
          if (typeof m.Socket.prototype[fn] === 'function') {
            Object.defineProperty(m.Socket.prototype, fn, { value: _denyNet, writable: false, configurable: false });
          }
        }
        Object.freeze(m.Socket.prototype);
      }
      for (const k of Object.keys(m)) {
        if (typeof m[k] === 'function' && k !== 'Socket') {
          try { Object.defineProperty(m, k, { value: _denyNet, writable: false, configurable: false }); } catch {}
        }
      }
    } catch {}
  }
  try {
    const Mod = require('node:module');
    Object.defineProperty(Mod, '_load', {
      value: () => { throw new Error('capability-child-module-load-denied'); },
      writable: false,
      configurable: false,
    });
  } catch {}
  for (const gKey of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) {
    try { delete globalThis[gKey]; } catch {}
    try {
      Object.defineProperty(globalThis, gKey, {
        get: _denyNet,
        configurable: false,
      });
    } catch {}
  }
  for (const pKey of ['getBuiltinModule', 'dlopen', 'binding', '_linkedBinding']) {
    try {
      Object.defineProperty(process, pKey, {
        value: () => {
          const err = new Error('capability-child-' + pKey + '-denied');
          err.code = 'ERR_ACCESS_DENIED';
          throw err;
        },
        writable: false,
        configurable: false,
      });
    } catch {}
  }

  let _compiledVmScript = null;

  const writeFrame = (headerObj, payloadBuf) => {
    const headerBuf = _BufferFrom(_jsonStringify(headerObj), 'utf8');
    const payloadLen = payloadBuf ? payloadBuf.length : 0;
    const prefix = _BufferAlloc(8);
    prefix.writeUInt32BE(headerBuf.length >>> 0, 0);
    prefix.writeUInt32BE(payloadLen >>> 0, 4);
    _stdout.write(prefix);
    _stdout.write(headerBuf);
    if (payloadLen > 0) {
      _stdout.write(payloadBuf);
    }
  };

  const handleFrame = (headerObj, rgbaSlice, summarySlice) => {
    const id = headerObj && typeof headerObj.id === 'number' ? headerObj.id : 0;
    if (headerObj && headerObj.op === 'init') {
      if (_compiledVmScript !== null || !_ScriptCtor) {
        writeFrame({ id, ok: false, error: 'capability-already-initialized' }, null);
        return;
      }
      try {
        const src = rgbaSlice.toString('utf8');
        _compiledVmScript = new _ScriptCtor(src);
        _ScriptCtor = null;
        writeFrame({ id, ok: true, kind: 'init', usedBytes: 0, fuelRemaining: 0 }, null);
      } catch (err) {
        _ScriptCtor = null;
        const msg = err && typeof err.message === 'string' ? err.message.slice(0, 512) : 'capability-vm-compile-failed';
        writeFrame({ id, ok: false, error: msg }, null);
      }
      return;
    }

    if (!_compiledVmScript) {
      writeFrame({ id, ok: false, error: 'capability-not-initialized' }, null);
      return;
    }

    try {
      const ctx = _createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false },
      });
      const runner = _compiledVmScript.runInContext(ctx);
      const innerBuffers = runner.alloc(rgbaSlice.length, summarySlice.length);
      if (rgbaSlice.length > 0) {
        _BufferFrom(innerBuffers[0]).set(rgbaSlice);
      }
      if (summarySlice.length > 0 && innerBuffers[1]) {
        _BufferFrom(innerBuffers[1]).set(summarySlice);
      }
      const opCode = headerObj && headerObj.op === 'reduceSet' ? 1 : 0;
      const out = runner.exec(
        opCode,
        headerObj ? (headerObj.width | 0) : 0,
        headerObj ? (headerObj.height | 0) : 0,
        headerObj ? (headerObj.count | 0) : 0,
      );
      if (out && out[0] === 1) {
        const outBytes = _BufferFrom(out[2]);
        writeFrame(
          { id, ok: true, kind: out[1], usedBytes: out[3], fuelRemaining: out[4] },
          outBytes,
        );
      } else {
        const errMsg = out && typeof out[1] === 'string' && out[1].length > 0
          ? out[1].slice(0, 512)
          : 'capability-execution-error';
        writeFrame({ id, ok: false, error: errMsg }, null);
      }
    } catch (err) {
      const errMsg = err && typeof err.message === 'string' && err.message.length > 0
        ? err.message.slice(0, 512)
        : 'capability-execution-error';
      writeFrame({ id, ok: false, error: errMsg }, null);
    }
  };

  let chunks = [];
  let buffered = 0;

  const pullBytes = (n) => {
    const merged = chunks.length === 1 ? chunks[0] : _BufferConcat(chunks, buffered);
    const taken = merged.subarray(0, n);
    const rest = merged.subarray(n);
    chunks = rest.length > 0 ? [rest] : [];
    buffered = rest.length;
    return taken;
  };

  _stdin.on('data', (chunk) => {
    chunks.push(chunk);
    buffered += chunk.length;
    while (buffered >= 12) {
      const headChunk = chunks[0].length >= 12 ? chunks[0] : _BufferConcat(chunks, buffered);
      if (chunks[0] !== headChunk) {
        chunks = [headChunk];
      }
      const hLen = headChunk.readUInt32BE(0);
      const rLen = headChunk.readUInt32BE(4);
      const sLen = headChunk.readUInt32BE(8);
      if (hLen === 0 || hLen > ${MAX_HEADER_BYTES} || rLen + sLen > ${MAX_FRAME_PAYLOAD_BYTES}) {
        process.exit(2);
        return;
      }
      const total = 12 + hLen + rLen + sLen;
      if (buffered < total) break;
      const frame = pullBytes(total);
      let parsedHeader;
      try {
        parsedHeader = _jsonParse(frame.subarray(12, 12 + hLen).toString('utf8'));
      } catch {
        process.exit(2);
        return;
      }
      const rgbaSlice = frame.subarray(12 + hLen, 12 + hLen + rLen);
      const summarySlice = frame.subarray(12 + hLen + rLen, total);
      handleFrame(parsedHeader, rgbaSlice, summarySlice);
    }
  });
  _stdin.on('end', () => process.exit(0));
})();
`;

export function buildCapabilityChildNodeArgs(maxMemoryBytes: number): string[] {
  const maxOldSpaceMb = Math.max(48, Math.ceil(maxMemoryBytes / (1024 * 1024)) + 32);
  return [
    '--permission',
    '--disallow-code-generation-from-strings',
    '--no-warnings',
    `--max-old-space-size=${maxOldSpaceMb}`,
    '-e',
    CHILD_HOST_BOOTSTRAP,
  ];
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

type PipedChild = ChildProcessByStdio<Writable, Readable, Readable>;

interface ActiveChildState {
  readonly proc: PipedChild;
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

export function openNodeCapabilitySandbox(
  def: CapabilityDefinition,
  options?: CapabilityNodeSandboxOptions,
): CapabilityNodeSession {
  const bypass = options?.rawUninstrumentedBypassForAttackTest;
  const validated = bypass ? def : parseCapabilityDefinition(def);
  if (!validated) {
    throw new Error('Invalid capability definition.');
  }

  const vmScriptSource = buildCapabilityWorkerSource(validated, 'node', options);
  const vmScriptBytes = new TextEncoder().encode(vmScriptSource);
  const execPath = options?.nodeExecPath ?? process.execPath;
  const spawnArgs = buildCapabilityChildNodeArgs(validated.limits.maxMemoryBytes);

  let activeChild: ActiveChildState | null = null;
  let closed = false;
  let nextId = 1;
  let queue: Promise<void> = Promise.resolve();

  const hardKillChild = async (): Promise<void> => {
    if (!activeChild) return;
    const target = activeChild;
    activeChild = null;
    target.onReply = null;
    target.onCrash = null;
    if (target.proc.exitCode !== null || target.proc.signalCode !== null) {
      return;
    }
    await new Promise<void>((resolveKill) => {
      const done = () => resolveKill();
      target.proc.once('close', done);
      try {
        target.proc.stdin.destroy();
      } catch {}
      try {
        target.proc.kill('SIGKILL');
      } catch {
        resolveKill();
      }
    });
  };

  const spawnAndInitChild = async (): Promise<ActiveChildState> => {
    if (closed) throw new Error('capability-session-closed');
    if (activeChild && activeChild.proc.exitCode === null && activeChild.proc.signalCode === null) {
      return activeChild;
    }

    const proc = spawn(execPath, spawnArgs, {
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    const state: ActiveChildState = {
      proc,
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
      outChunks.push(chunk);
      outBuffered += chunk.length;
      while (outBuffered >= 8) {
        const head = outChunks[0]!.length >= 8 ? outChunks[0]! : Buffer.concat(outChunks, outBuffered);
        if (outChunks[0] !== head) {
          outChunks = [head];
        }
        const hLen = head.readUInt32BE(0);
        const pLen = head.readUInt32BE(4);
        if (hLen === 0 || hLen > MAX_HEADER_BYTES || pLen > MAX_FRAME_PAYLOAD_BYTES) {
          state.onCrash?.('capability-invalid-worker-message');
          return;
        }
        const total = 8 + hLen + pLen;
        if (outBuffered < total) break;
        const merged = outChunks.length === 1 ? outChunks[0]! : Buffer.concat(outChunks, outBuffered);
        const headerRaw = merged.subarray(8, 8 + hLen).toString('utf8');
        const payload = merged.subarray(8 + hLen, total);
        const rest = merged.subarray(total);
        outChunks = rest.length > 0 ? [rest] : [];
        outBuffered = rest.length;
        state.onReply?.(headerRaw, payload);
      }
    });

    proc.on('error', (err) => {
      state.onCrash?.(err.message || 'capability-worker-crashed');
    });

    proc.on('exit', (code, signal) => {
      const detail = stderrTail.trim()
        ? `${stderrTail.trim()}`
        : `capability-worker-exited:${code ?? signal ?? 'unknown'}`;
      state.onCrash?.(detail);
    });

    activeChild = state;

    // Frame #0: initialize and pre-compile the VM script once in the child process.
    await new Promise<void>((resolveInit, rejectInit) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        void hardKillChild().finally(() => rejectInit(new Error('capability-deadline-exceeded')));
      }, Math.max(2_000, validated.limits.maxMilliseconds * 4));

      state.onReply = (headerRaw) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        state.onReply = null;
        state.onCrash = null;
        try {
          const parsed = JSON.parse(headerRaw) as { ok?: boolean; error?: string };
          if (parsed && parsed.ok === true) {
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

      writeRequestFrame(proc.stdin, { id: 0, op: 'init' }, vmScriptBytes);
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
      const id = nextId++;
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(
        validated.limits.maxMemoryBytes,
        inputByteLength,
      );
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;

        const finishFailure = (message: string): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          child.onReply = null;
          child.onCrash = null;
          void hardKillChild().finally(() => reject(new Error(message)));
        };

        const timer = setTimeout(() => {
          finishFailure('capability-deadline-exceeded');
        }, timeoutMs);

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

          const env = validateWorkerReplyEnvelope(
            envelopeCandidate,
            id,
            expectedKind,
            maxAllowedMemoryBytes,
          );
          if (!env.valid) {
            finishFailure(env.error);
            return;
          }
          if (!env.ok) {
            finishFailure(env.error);
            return;
          }

          settled = true;
          clearTimeout(timer);
          child.onReply = null;
          child.onCrash = null;
          const elapsedMs = performance.now() - t0;

          if (options?.freshWorkerPerRun) {
            void hardKillChild().finally(() => {
              resolve({
                buffer: env.buffer,
                elapsedMs,
                usedBytes: env.usedBytes,
                fuelRemaining: env.fuelRemaining,
              });
            });
            return;
          }

          resolve({
            buffer: env.buffer,
            elapsedMs,
            usedBytes: env.usedBytes,
            fuelRemaining: env.fuelRemaining,
          });
        };

        child.onCrash = (reason) => {
          finishFailure(reason);
        };

        writeRequestFrame(child.proc.stdin, { ...header, id }, rgbaBytes, summaryBytes);
      });
    });

  return {
    async reduceSet(rasters) {
      assertValidSetRastersInput(validated, rasters);
      const res = await dispatchOnce(
        {
          op: 'reduceSet',
          count: rasters.count,
          width: rasters.width,
          height: rasters.height,
        },
        rasters.rgba,
        undefined,
        'set-summary',
        rasters.rgba.byteLength,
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
      const inputBytes = photo.rgba.byteLength + (summary ? summary.byteLength : 0);
      const res = await dispatchOnce(
        {
          op: 'run',
          width: photo.width,
          height: photo.height,
          count: 1,
        },
        photo.rgba,
        summary,
        validated.outputKind,
        inputBytes,
        validated.limits.maxMilliseconds,
      );
      const checked = validateCapabilityOutput(validated, res.buffer, photo.width, photo.height);
      if (!checked.ok) {
        await hardKillChild();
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
      await hardKillChild();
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
