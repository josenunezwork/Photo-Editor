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
import { spawn, spawnSync, type ChildProcessByStdio } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { lstatSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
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
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  effectiveCapabilityMemoryBytes,
  parseCapabilityDefinition,
  validateCapabilityOutput,
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
  type CapabilityOutputKind,
  type CapabilitySandboxErrorCode,
  type CapabilityValidatedResult,
} from '@/lib/automation/generalImage/capability/capabilityProtocol';
import { buildCapabilityWorkerSource } from '@/lib/automation/generalImage/capability/capabilityWorkerSource';

export interface CapabilityNodeNetworkSupport {
  readonly nodeExecPath: string;
  readonly nodeVersion: string;
  readonly enforcesNativeNetworkPermission: boolean;
  readonly notice: string | null;
}

export interface CapabilityNodeSandboxReceipt {
  readonly nodeExecPath: string;
  readonly nodeVersion: string;
  readonly enforcesNativeNetworkPermission: boolean;
  readonly handleLockdownActive: true;
  readonly networkRestrictionNote: string;
}

export interface CapabilityNodeSandboxOptions {
  readonly freshWorkerPerRun?: boolean;
  /** Optional explicit Node binary path (for testing Node 24.20 vs active `process.execPath`). */
  readonly nodeExecPath?: string;
  /** Optional callback receiving plain-English host capability notices (such as Node 24 native network limits). */
  readonly onNotice?: (message: string) => void;
  /**
   * Optional pre-existing empty real directory (not a symlink) to pin as the child process's
   * working directory. When supplied, the sandbox creates and deletes no temporary directories.
   */
  readonly workDir?: string;
}

export interface CapabilityNodeSession {
  readonly receipt: CapabilityNodeSandboxReceipt;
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

const networkSupportCache = new Map<string, CapabilityNodeNetworkSupport>();
const loggedUnsupportedNetworkNodes = new Set<string>();

/**
 * Detects whether the target Node binary enforces the network permission natively under
 * `--permission` (Node 26+ supports `--allow-net` / `--no-allow-net`; Node 24.20 does not).
 */
export function detectNodeNetworkPermissionSupport(
  nodeExecPath: string = process.execPath,
): CapabilityNodeNetworkSupport {
  const cached = networkSupportCache.get(nodeExecPath);
  if (cached) return cached;

  let nodeVersion = 'unknown';
  let enforcesNativeNetworkPermission = false;

  if (nodeExecPath === process.execPath) {
    nodeVersion = process.version;
    enforcesNativeNetworkPermission = process.allowedNodeEnvironmentFlags.has('--allow-net');
  } else {
    const probe = spawnSync(
      nodeExecPath,
      [
        '--permission',
        '--no-warnings',
        '-e',
        'process.stdout.write(JSON.stringify({ version: process.version, allowNet: process.allowedNodeEnvironmentFlags.has("--allow-net") }));',
      ],
      { env: {}, encoding: 'utf8', timeout: 5_000, windowsHide: true },
    );
    if (probe.status === 0 && probe.stdout) {
      try {
        const parsed = JSON.parse(probe.stdout.trim()) as { version?: unknown; allowNet?: unknown };
        if (typeof parsed.version === 'string') nodeVersion = parsed.version;
        enforcesNativeNetworkPermission = parsed.allowNet === true;
      } catch {
        enforcesNativeNetworkPermission = false;
      }
    }
  }

  const notice = enforcesNativeNetworkPermission
    ? null
    : `This Node version (${nodeVersion}) does not restrict the network natively under --permission; network and local-socket access are blocked in the child bootstrap before capability code loads.`;

  const result: CapabilityNodeNetworkSupport = Object.freeze({
    nodeExecPath,
    nodeVersion,
    enforcesNativeNetworkPermission,
    notice,
  });
  networkSupportCache.set(nodeExecPath, result);
  return result;
}

export const MAX_CAPABILITY_HEADER_BYTES = 4_096;
export const MAX_CAPABILITY_FRAME_PAYLOAD_BYTES =
  CAPABILITY_HARD_CEILINGS.maxInputPixels * 4 + CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes;
export const MAX_CAPABILITY_PARENT_READ_BUFFER_BYTES =
  8 + MAX_CAPABILITY_HEADER_BYTES + MAX_CAPABILITY_FRAME_PAYLOAD_BYTES;

const RANDOM_ID_MAX = 281_474_976_710_655; // 2^48 - 1 (Node crypto.randomInt ceiling)

export function nextRandomCapabilityRunId(): number {
  return randomInt(1, RANDOM_ID_MAX);
}

export interface ParentStdoutFrameReader {
  beginReply(maxPayloadBytes: number): void;
  cancel(): void;
  push(chunk: Buffer): void;
  isAwaitingReply(): boolean;
}

/**
 * Strict single-frame binary stdout reader for the Node capability child process.
 *
 * Caps buffered bytes to the active request's maximum frame size and treats any byte
 * outside the single expected reply frame (idle bytes, oversized buffers, malformed lengths,
 * or trailing/forged bytes after a complete frame) as fatal for that child process.
 */
export function createParentStdoutFrameReader(handlers: {
  readonly onFrame: (headerRaw: string, payload: Buffer) => void;
  readonly onFatal: (reason: string) => void;
}): ParentStdoutFrameReader {
  let awaitingReply = false;
  let activeMaxPayloadBytes = 0;
  let activeMaxBufferBytes = 0;
  let outChunks: Buffer[] = [];
  let outBuffered = 0;

  const resetBuffers = (): void => {
    outChunks = [];
    outBuffered = 0;
  };

  const fail = (reason: string): void => {
    awaitingReply = false;
    resetBuffers();
    handlers.onFatal(reason);
  };

  return {
    beginReply(maxPayloadBytes: number): void {
      resetBuffers();
      activeMaxPayloadBytes = Math.min(
        MAX_CAPABILITY_FRAME_PAYLOAD_BYTES,
        Math.max(0, Math.floor(maxPayloadBytes)),
      );
      activeMaxBufferBytes = Math.min(
        MAX_CAPABILITY_PARENT_READ_BUFFER_BYTES,
        8 + MAX_CAPABILITY_HEADER_BYTES + activeMaxPayloadBytes,
      );
      awaitingReply = true;
    },

    cancel(): void {
      awaitingReply = false;
      resetBuffers();
    },

    isAwaitingReply(): boolean {
      return awaitingReply;
    },

    push(chunk: Buffer): void {
      if (chunk.length === 0) return;
      if (!awaitingReply) {
        fail('capability-stray-stdout');
        return;
      }
      outBuffered += chunk.length;
      if (outBuffered > activeMaxBufferBytes) {
        fail('capability-reply-buffer-exceeded');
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
      if (hLen === 0 || hLen > MAX_CAPABILITY_HEADER_BYTES || pLen > activeMaxPayloadBytes) {
        fail('capability-invalid-worker-message');
        return;
      }
      const total = 8 + hLen + pLen;
      if (outBuffered < total) return;
      if (outBuffered > total) {
        // Any extra byte beyond the active frame (including a pre-emitted forged reply for the next run) is fatal.
        fail('capability-stray-stdout');
        return;
      }
      const merged = outChunks.length === 1 ? outChunks[0]! : Buffer.concat(outChunks, outBuffered);
      const headerRaw = merged.subarray(8, 8 + hLen).toString('utf8');
      const payload = merged.subarray(8 + hLen, total);
      awaitingReply = false;
      resetBuffers();
      handlers.onFrame(headerRaw, payload);
    },
  };
}

const CHILD_HOST_BOOTSTRAP = `'use strict';
(() => {
  const _vm = require('node:vm');
  const _createContext = _vm.createContext;
  let _ScriptCtor = _vm.Script;
  const _drainScript = new _ScriptCtor('0');
  const _Buffer = Buffer;
  const _BufferAlloc = Buffer.allocUnsafe;
  const _BufferFrom = Buffer.from;
  const _BufferConcat = Buffer.concat;
  const _stdin = process.stdin;
  const _stdout = process.stdout;
  const _stderr = process.stderr;
  const _stderrWrite = _stderr.write.bind(_stderr);
  const _exit = process.exit.bind(process);
  const _jsonParse = JSON.parse;
  const _jsonStringify = JSON.stringify;

  // Scrub any OS/dyld-injected key (such as macOS __CF_USER_TEXT_ENCODING) so process.env is completely empty.
  for (const envKey of Object.keys(process.env)) {
    try { delete process.env[envKey]; } catch {}
  }

  const _makeDenied = (label) => {
    const fn = () => {
      const err = new Error('capability-child-' + label + '-denied');
      err.code = 'ERR_ACCESS_DENIED';
      throw err;
    };
    return fn;
  };

  // Defence in depth in the child's outer realm before any capability code or VM script is loaded:
  // poison raw Pipe/TCP/UDP wrap prototypes, replace stdio with narrow handle-free stubs, poison
  // network and OS modules (crucial on Node 24.20 where --permission has no --allow-net), sqlite,
  // WebAssembly, module loaders, global builtin getters, and dangerous process methods.
  const _denyNet = _makeDenied('network');
  const _poisonProtoProps = (proto, keys, denyFn, freezeLeaf) => {
    if (!proto || proto === Object.prototype) return;
    for (const k of keys) {
      if (Object.prototype.hasOwnProperty.call(proto, k)) {
        try { Object.defineProperty(proto, k, { value: denyFn, writable: false, configurable: false }); } catch {}
      }
    }
    if (freezeLeaf) {
      try { Object.freeze(proto); } catch {}
    }
  };

  // 1. Poison Pipe / TTY / StreamBase wrap prototypes reachable from stdio handles before hiding stdio.
  const _wrapDenyKeys = ['bind', 'bind6', 'listen', 'connect', 'connect6', 'open', 'fchmod', 'send', 'send6', 'recvStart', 'constructor'];
  for (const sObj of [_stdin, _stdout, _stderr]) {
    try {
      const h = sObj && sObj._handle;
      if (h && typeof h === 'object') {
        let cur = Object.getPrototypeOf(h);
        let isLeaf = true;
        while (cur && cur !== Object.prototype) {
          _poisonProtoProps(cur, _wrapDenyKeys, _denyNet, isLeaf);
          isLeaf = false;
          cur = Object.getPrototypeOf(cur);
        }
      }
    } catch {}
  }

  // 2. Poison UDP wrap prototype directly via a short-lived closed dgram handle before poisoning node:dgram.
  try {
    const dgramPre = require('node:dgram');
    if (dgramPre && typeof dgramPre.Socket === 'function') {
      const tmpUdp = new dgramPre.Socket('udp4');
      try {
        for (const sym of Object.getOwnPropertySymbols(tmpUdp)) {
          const st = tmpUdp[sym];
          if (st && typeof st === 'object' && st.handle && typeof st.handle === 'object') {
            let cur = Object.getPrototypeOf(st.handle);
            let isLeaf = true;
            while (cur && cur !== Object.prototype) {
              _poisonProtoProps(cur, _wrapDenyKeys, _denyNet, isLeaf);
              isLeaf = false;
              cur = Object.getPrototypeOf(cur);
            }
          }
        }
      } finally {
        try { tmpUdp.close(); } catch {}
      }
    }
  } catch {}

  const _poisonModuleExports = (m, denyFn, keepProtoKeys) => {
    if (!m || (typeof m !== 'object' && typeof m !== 'function')) return;
    for (const ctorName of ['Socket', 'Server', 'TLSSocket', 'Agent']) {
      if (m[ctorName] && m[ctorName].prototype) {
        const proto = m[ctorName].prototype;
        const targets = ['connect', 'bind', 'listen', 'send', 'open', 'createConnection', 'addRequest', 'createSocket', '_listen2', 'constructor'];
        for (const fn of targets) {
          if (keepProtoKeys && keepProtoKeys.indexOf(fn) !== -1) continue;
          if (typeof proto[fn] === 'function') {
            try { Object.defineProperty(proto, fn, { value: denyFn, writable: false, configurable: false }); } catch {}
          }
        }
        try { Object.freeze(proto); } catch {}
      }
    }
    if (m.globalAgent && typeof m.globalAgent === 'object') {
      for (const ak of ['createConnection', 'addRequest', 'createSocket']) {
        try { Object.defineProperty(m.globalAgent, ak, { value: denyFn, writable: false, configurable: false }); } catch {}
      }
      try { Object.freeze(m.globalAgent); } catch {}
    }
    if (m.promises && typeof m.promises === 'object') {
      for (const pk of Object.keys(m.promises)) {
        if (typeof m.promises[pk] === 'function') {
          try { Object.defineProperty(m.promises, pk, { value: denyFn, writable: false, configurable: false }); } catch {}
        }
      }
      try { Object.freeze(m.promises); } catch {}
    }
    for (const k of Object.keys(m)) {
      if (typeof m[k] === 'function') {
        try { Object.defineProperty(m, k, { value: denyFn, writable: false, configurable: false }); } catch {}
      }
    }
    try { Object.freeze(m); } catch {}
  };

  for (const modName of [
    'node:net', 'node:dgram', 'node:tls', 'node:dns', 'node:dns/promises',
    'node:http', 'node:https', 'node:http2',
    'node:os', 'node:v8', 'node:vm', 'node:inspector',
    'node:child_process', 'node:worker_threads', 'node:fs', 'node:fs/promises',
  ]) {
    try {
      _poisonModuleExports(require(modName), _denyNet, null);
    } catch {}
  }

  // Poison node:sqlite exports if available on this Node build, then block module loading altogether.
  try {
    const _denySqlite = _makeDenied('sqlite');
    const sqliteMod = require('node:sqlite');
    if (sqliteMod && typeof sqliteMod === 'object') {
      for (const k of Object.keys(sqliteMod)) {
        try { Object.defineProperty(sqliteMod, k, { value: _denySqlite, writable: false, configurable: false }); } catch {}
      }
      try { Object.freeze(sqliteMod); } catch {}
    }
  } catch {}

  try {
    const _denyMod = _makeDenied('module-load');
    const Mod = require('node:module');
    for (const mKey of ['_load', 'createRequire', '_resolveFilename', '_extensions', '_cache', 'builtinModules']) {
      try {
        Object.defineProperty(Mod, mKey, {
          value: _denyMod,
          writable: false,
          configurable: false,
        });
      } catch {}
    }
    if (Mod.prototype) {
      for (const mpKey of ['require', 'load']) {
        try {
          Object.defineProperty(Mod.prototype, mpKey, {
            value: _denyMod,
            writable: false,
            configurable: false,
          });
        } catch {}
      }
      try { Object.freeze(Mod.prototype); } catch {}
    }
    try { Object.freeze(Mod); } catch {}
  } catch {}

  // Detach console's direct references to the original stdout/stderr Socket objects before poisoning globalThis.console.
  try {
    if (globalThis.console && typeof globalThis.console === 'object') {
      try { delete globalThis.console._stdout; } catch {}
      try { delete globalThis.console._stderr; } catch {}
    }
  } catch {}

  // Poison network globals and all lazy builtin module getters attached by Node -e on globalThis.
  const _denyBuiltin = _makeDenied('builtin');
  for (const gKey of ['fetch', 'WebSocket', 'EventSource', 'XMLHttpRequest']) {
    try { delete globalThis[gKey]; } catch {}
    try {
      Object.defineProperty(globalThis, gKey, {
        get: _denyNet,
        configurable: false,
      });
    } catch {}
  }

  for (const gKey of [
    'require', 'module', 'exports', '__filename', '__dirname', 'WebAssembly', 'console',
    'assert', 'async_hooks', 'buffer', 'child_process', 'cluster', 'constants',
    'dgram', 'diagnostics_channel', 'dns', 'domain', 'events', 'fs',
    'http', 'http2', 'https', 'inspector', 'net', 'os', 'path', 'perf_hooks',
    'punycode', 'querystring', 'readline', 'repl', 'stream', 'string_decoder',
    'sys', 'timers', 'tls', 'trace_events', 'tty', 'url', 'util', 'v8', 'vm',
    'wasi', 'worker_threads', 'zlib', 'node:ffi', 'node:sea', 'node:sqlite', 'node:test',
  ]) {
    const _denyGlobal = gKey === 'require' || gKey === 'WebAssembly' ? _makeDenied(gKey) : _denyBuiltin;
    const _isEvalSlot = gKey === 'module' || gKey === 'exports' || gKey === '__filename' || gKey === '__dirname';
    try { delete globalThis[gKey]; } catch {}
    try {
      Object.defineProperty(globalThis, gKey, {
        get: _denyGlobal,
        ...(_isEvalSlot ? { set() {} } : {}),
        configurable: false,
      });
    } catch {}
  }

  // Replace process.stdin / process.stdout / process.stderr with null-prototype stubs that expose
  // zero Socket/Pipe handles, zero symbols, and zero constructor chains.
  const _inertStream = Object.freeze(Object.create(null));
  const _narrowStderr = Object.freeze(
    Object.assign(Object.create(null), {
      write: Object.freeze((chunk) => {
        _stderrWrite(chunk);
        return true;
      }),
    }),
  );
  try { Object.defineProperty(process, 'stdin', { value: _inertStream, writable: false, configurable: false }); } catch {}
  try { Object.defineProperty(process, 'stdout', { value: _inertStream, writable: false, configurable: false }); } catch {}
  try { Object.defineProperty(process, 'stderr', { value: _narrowStderr, writable: false, configurable: false }); } catch {}

  for (const pKey of [
    'kill', '_kill', 'chdir', 'binding', 'dlopen', 'getBuiltinModule', '_linkedBinding',
    'report', '_getActiveHandles', '_getActiveRequests', 'execve', 'loadEnvFile',
    'openStdin', '_rawDebug', 'mainModule', 'setUncaughtExceptionCaptureCallback', 'abort',
  ]) {
    const _denyProc = _makeDenied(pKey);
    try {
      Object.defineProperty(process, pKey, {
        value: _denyProc,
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
        writeFrame({ id, ok: false, error: 'capability-vm-compile-failed', detail: msg }, null);
      }
      return;
    }

    if (!_compiledVmScript) {
      writeFrame({ id, ok: false, error: 'capability-not-initialized' }, null);
      return;
    }

    const rawTimeout = headerObj && typeof headerObj.timeoutMs === 'number' ? headerObj.timeoutMs : 1000;
    const runTimeoutMs = rawTimeout >= 50 && rawTimeout <= 4000 ? (rawTimeout | 0) : 1000;

    try {
      // Isolated microtask queue per run so leftover async work cannot leak onto the outer event loop.
      const ctx = _createContext(Object.create(null), {
        codeGeneration: { strings: false, wasm: false },
        microtaskMode: 'afterEvaluate',
      });
      const runner = _compiledVmScript.runInContext(ctx, { timeout: runTimeoutMs });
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
      // Drain and bound any microtasks queued inside ctx before replying.
      _drainScript.runInContext(ctx, { timeout: Math.min(250, runTimeoutMs) });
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
      const isTimeout = err && err.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT';
      const errMsg = isTimeout
        ? 'capability-deadline-exceeded'
        : (err && typeof err.message === 'string' && err.message.length > 0
            ? err.message.slice(0, 512)
            : 'capability-execution-error');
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
      if (hLen === 0 || hLen > ${MAX_CAPABILITY_HEADER_BYTES} || rLen + sLen > ${MAX_CAPABILITY_FRAME_PAYLOAD_BYTES}) {
        _exit(2);
        return;
      }
      const total = 12 + hLen + rLen + sLen;
      if (buffered < total) break;
      const frame = pullBytes(total);
      let parsedHeader;
      try {
        parsedHeader = _jsonParse(frame.subarray(12, 12 + hLen).toString('utf8'));
      } catch {
        _exit(2);
        return;
      }
      const rgbaSlice = frame.subarray(12 + hLen, 12 + hLen + rLen);
      const summarySlice = frame.subarray(12 + hLen + rLen, total);
      handleFrame(parsedHeader, rgbaSlice, summarySlice);
    }
  });
  _stdin.on('end', () => _exit(0));
})();
`;

export function buildCapabilityChildNodeArgs(
  maxMemoryBytes: number,
  nodeExecPath: string = process.execPath,
): string[] {
  const maxOldSpaceMb = Math.max(48, Math.ceil(maxMemoryBytes / (1024 * 1024)) + 32);
  const netSupport = detectNodeNetworkPermissionSupport(nodeExecPath);
  return [
    '--permission',
    ...(netSupport.enforcesNativeNetworkPermission ? ['--no-allow-net'] : []),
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
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-photo-dimensions');
  }
  if (!(photo.rgba instanceof Uint8Array) || photo.rgba.byteLength !== photo.width * photo.height * 4) {
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-photo-rgba');
  }
  if (summary !== undefined) {
    if (!(summary instanceof Uint8Array) || summary.byteLength > CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes) {
      throw new CapabilitySandboxError('capability-invalid-set-summary', 'capability-invalid-set-summary');
    }
  }
}

function assertValidSetRastersInput(def: CapabilityDefinition, rasters: CapabilitySetRastersInput): void {
  if (def.inputKind !== 'photo-and-set-summary' || !def.setReducerSource) {
    throw new CapabilitySandboxError('capability-no-set-reducer');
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
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-set-dimensions');
  }
  if (
    !(rasters.rgba instanceof Uint8Array)
    || rasters.rgba.byteLength !== rasters.count * rasters.width * rasters.height * 4
  ) {
    throw new CapabilitySandboxError('capability-invalid-input-buffer', 'capability-invalid-set-rgba');
  }
}

type PipedChild = ChildProcessByStdio<Writable, Readable, Readable>;

/**
 * How much of a child's stderr is kept to classify its failure. V8's "Last few GCs" preamble alone can reach
 * 536 bytes on Node 24 before the FATAL ERROR line that says the heap ran out, so 512 was too short.
 */
const CHILD_STDERR_HEAD_CHARS = 4_096;

interface ActiveChildState {
  readonly proc: PipedChild;
  readonly tempDir: string;
  readonly ownsTempDir: boolean;
  readonly reader: ParentStdoutFrameReader;
  hadStrayStderr: boolean;
  /** The start of what the child wrote to stderr (V8's heap-limit report lands here before it aborts). */
  readonly stderrHead: () => string;
  onReply: ((headerRaw: string, payload: Buffer) => void) | null;
  onCrash: ((code: CapabilitySandboxErrorCode, debugDetail: string) => void) | null;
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

function createNodeCapabilitySandboxSession(
  validated: CapabilityDefinition,
  vmScriptSource: string,
  options?: CapabilityNodeSandboxOptions,
): CapabilityNodeSession {
  const vmScriptBytes = new TextEncoder().encode(vmScriptSource);
  const execPath = options?.nodeExecPath ?? process.execPath;
  const netSupport = detectNodeNetworkPermissionSupport(execPath);
  const spawnArgs = buildCapabilityChildNodeArgs(validated.limits.maxMemoryBytes, execPath);
  const receipt: CapabilityNodeSandboxReceipt = Object.freeze({
    nodeExecPath: execPath,
    nodeVersion: netSupport.nodeVersion,
    enforcesNativeNetworkPermission: netSupport.enforcesNativeNetworkPermission,
    handleLockdownActive: true,
    networkRestrictionNote: netSupport.notice
      ?? `Node ${netSupport.nodeVersion} restricts the network natively under --permission --no-allow-net, and the child bootstrap removes raw socket handle constructors.`,
  });
  if (netSupport.notice) {
    if (options?.onNotice) {
      options.onNotice(netSupport.notice);
    } else if (!loggedUnsupportedNetworkNodes.has(execPath)) {
      loggedUnsupportedNetworkNodes.add(execPath);
      console.warn(`[capability-sandbox] ${netSupport.notice}`);
    }
  }

  const rawWorkDir = options?.workDir;
  let validatedWorkDir: string | null = null;
  if (rawWorkDir !== undefined) {
    if (typeof rawWorkDir !== 'string' || rawWorkDir.trim().length === 0) {
      throw new Error('Sandbox workDir must be an existing empty real directory.');
    }
    const workStat = lstatSync(rawWorkDir);
    if (workStat.isSymbolicLink() || !workStat.isDirectory()) {
      throw new Error(`Sandbox workDir must be an existing real directory (not a symbolic link): ${rawWorkDir}`);
    }
    const realWork = realpathSync(rawWorkDir);
    if (readdirSync(realWork).length !== 0) {
      throw new Error(`Sandbox workDir must be empty: ${rawWorkDir}`);
    }
    validatedWorkDir = realWork;
  }

  let activeChild: ActiveChildState | null = null;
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
        const done = () => resolveKill();
        target.proc.once('close', done);
        try {
          target.proc.stdin.destroy();
        } catch { /* teardown is best-effort: the target may already be gone */ }
        try {
          target.proc.kill('SIGKILL');
        } catch {
          resolveKill();
        }
      });
    }
    if (target.ownsTempDir) {
      try {
        rmSync(target.tempDir, { recursive: true, force: true });
      } catch { /* teardown is best-effort: the target may already be gone */ }
    }
  };

  const spawnAndInitChild = async (): Promise<ActiveChildState> => {
    if (closed) throw new CapabilitySandboxError('capability-session-closed');
    if (
      activeChild
      && !activeChild.hadStrayStderr
      && activeChild.proc.exitCode === null
      && activeChild.proc.signalCode === null
    ) {
      return activeChild;
    }
    await hardKillChild();

    let tempDir: string;
    let ownsTempDir = false;
    if (validatedWorkDir !== null && rawWorkDir !== undefined) {
      const workStat = lstatSync(rawWorkDir);
      if (workStat.isSymbolicLink() || !workStat.isDirectory() || realpathSync(rawWorkDir) !== validatedWorkDir) {
        throw new Error('Sandbox workDir changed after validation.');
      }
      if (readdirSync(validatedWorkDir).length !== 0) {
        throw new Error('Sandbox workDir must remain empty.');
      }
      tempDir = validatedWorkDir;
    } else {
      tempDir = mkdtempSync(join(tmpdir(), 'gimpshop-cap-'));
      ownsTempDir = true;
    }
    const proc = spawn(execPath, spawnArgs, {
      cwd: tempDir,
      env: {},
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
    });

    let stderrTail = '';

    const state: ActiveChildState = {
      proc,
      tempDir,
      ownsTempDir,
      hadStrayStderr: false,
      stderrHead: () => stderrTail,
      onReply: null,
      onCrash: null,
      reader: createParentStdoutFrameReader({
        onFrame: (headerRaw, payload) => {
          state.onReply?.(headerRaw, payload);
        },
        onFatal: (reason) => {
          const code = classifyCapabilityRuntimeError(reason);
          if (state.onCrash) {
            state.onCrash(code, reason);
          } else {
            // Stray output while idle between runs is immediately fatal for this child.
            void hardKillChild();
          }
        },
      }),
    };

    proc.stderr.on('data', (chunk: Buffer) => {
      if (chunk.length === 0) return;
      state.hadStrayStderr = true;
      if (stderrTail.length < CHILD_STDERR_HEAD_CHARS) {
        stderrTail = (stderrTail + chunk.toString('utf8')).slice(0, CHILD_STDERR_HEAD_CHARS);
      }
      if (!state.reader.isAwaitingReply()) {
        // Any stray stderr outside an active run invalidates the reused child immediately.
        void hardKillChild();
      }
    });

    proc.stdout.on('data', (chunk: Buffer) => {
      state.reader.push(chunk);
    });

    proc.on('error', (err) => {
      state.onCrash?.('capability-worker-crashed', err.message || 'spawn-error');
    });

    proc.on('exit', (code, signal) => {
      const trimmedStderr = stderrTail.trim();
      const debugDetail = trimmedStderr
        ? `exit:${code ?? signal ?? 'unknown'} stderr:${trimmedStderr}`
        : `exit:${code ?? signal ?? 'unknown'}`;
      const errorCode = classifyCapabilityRuntimeError(trimmedStderr, {
        exitCode: code,
        signal,
      });
      if (state.onCrash) {
        state.onCrash(errorCode, debugDetail);
      } else if (ownsTempDir) {
        try {
          rmSync(tempDir, { recursive: true, force: true });
        } catch { /* teardown is best-effort: the target may already be gone */ }
      }
    });

    activeChild = state;

    // Frame #0: initialize and pre-compile the VM script once in the child process using a random frame id.
    const initId = nextRandomCapabilityRunId();
    await new Promise<void>((resolveInit, rejectInit) => {
      let settled = false;
      const failInit = (code: CapabilitySandboxErrorCode, debugDetail?: string | null): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        state.reader.cancel();
        state.onReply = null;
        state.onCrash = null;
        void hardKillChild().finally(() => rejectInit(new CapabilitySandboxError(code, debugDetail)));
      };

      const timer = setTimeout(() => {
        failInit('capability-deadline-exceeded', 'init-timeout');
      }, Math.max(2_000, validated.limits.maxMilliseconds * 4));

      state.reader.beginReply(0);
      state.onReply = (headerRaw) => {
        if (settled) return;
        if (state.hadStrayStderr) {
          failInit('capability-stray-output', stderrTail.trim() || 'stray-stderr-during-init');
          return;
        }
        try {
          const parsed = JSON.parse(headerRaw) as {
            id?: number;
            ok?: boolean;
            error?: string;
            detail?: string;
          };
          if (parsed && parsed.id === initId && parsed.ok === true) {
            settled = true;
            clearTimeout(timer);
            state.onReply = null;
            state.onCrash = null;
            resolveInit();
            return;
          }
          const rawErr = typeof parsed?.detail === 'string' && parsed.detail.length > 0
            ? parsed.detail
            : (typeof parsed?.error === 'string' ? parsed.error : 'capability-vm-compile-failed');
          failInit(classifyCapabilityRuntimeError(rawErr, { phase: 'init' }), rawErr);
        } catch {
          failInit('capability-invalid-worker-message', 'invalid-init-json');
        }
      };

      state.onCrash = (code, debugDetail) => {
        failInit(code, debugDetail);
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
    inputPixels: number,
    maxExpectedReplyBytes: number,
    timeoutMs: number,
  ): Promise<{ readonly buffer: ArrayBuffer } & CapabilityExecutionMetrics> =>
    enqueue(async () => {
      const child = await spawnAndInitChild();
      const id = nextRandomCapabilityRunId();
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(
        validated.limits.maxMemoryBytes,
        inputByteLength,
        inputPixels,
      );
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;

        const finishFailure = (code: CapabilitySandboxErrorCode, debugDetail?: string | null): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          child.reader.cancel();
          child.onReply = null;
          child.onCrash = null;
          void hardKillChild().finally(() => reject(new CapabilitySandboxError(code, debugDetail)));
        };

        const timer = setTimeout(() => {
          // V8 prints its heap-limit report before it aborts, and on Linux the abort can wait on the
          // core-dump handler past the deadline: a child that already reported running out of memory
          // ran out of memory, whichever of the two events arrives first.
          const stderrHead = child.stderrHead().trim();
          if (classifyCapabilityRuntimeError(stderrHead) === 'capability-out-of-memory') {
            finishFailure('capability-out-of-memory', `timeout:${timeoutMs}ms stderr:${stderrHead}`);
            return;
          }
          finishFailure('capability-deadline-exceeded', `timeout:${timeoutMs}ms`);
        }, timeoutMs);

        child.reader.beginReply(maxExpectedReplyBytes);
        child.onReply = (headerRaw, payload) => {
          if (settled) return;
          if (child.hadStrayStderr) {
            finishFailure('capability-stray-output', 'stray-stderr-during-run');
            return;
          }
          let parsedHeader: Record<string, unknown>;
          try {
            parsedHeader = JSON.parse(headerRaw) as Record<string, unknown>;
          } catch {
            finishFailure('capability-invalid-worker-message', 'invalid-reply-json');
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
            finishFailure(classifyCapabilityRuntimeError(env.error), env.error);
            return;
          }
          if (!env.ok) {
            finishFailure(classifyCapabilityRuntimeError(env.error), env.error);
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

        child.onCrash = (code, debugDetail) => {
          finishFailure(code, debugDetail);
        };

        writeRequestFrame(child.proc.stdin, { ...header, id, timeoutMs }, rgbaBytes, summaryBytes);
      });
    });

  return {
    receipt,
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
        rasters.count * rasters.width * rasters.height,
        CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes,
        Math.min(4_000, Math.max(1_000, validated.limits.maxMilliseconds * 4)),
      );
      if (res.buffer.byteLength > CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes) {
        await hardKillChild();
        throw new CapabilitySandboxError('capability-invalid-set-summary', `summary-bytes:${res.buffer.byteLength}`);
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
      const inputPixels = photo.width * photo.height;
      const maxExpectedReplyBytes = effectiveCapabilityMemoryBytes(
        validated.limits.maxMemoryBytes,
        inputBytes,
        inputPixels,
      );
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
        inputPixels,
        maxExpectedReplyBytes,
        validated.limits.maxMilliseconds,
      );
      const checked = validateCapabilityOutput(validated, res.buffer, photo.width, photo.height);
      if (!checked.ok) {
        await hardKillChild();
        throw new CapabilitySandboxError(classifyCapabilityRuntimeError(checked.reason), checked.reason);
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

export function openNodeCapabilitySandbox(
  def: CapabilityDefinition,
  options?: CapabilityNodeSandboxOptions,
): CapabilityNodeSession {
  const validated = parseCapabilityDefinition(def);
  if (!validated) {
    throw new CapabilitySandboxError('capability-invalid-definition');
  }
  const vmScriptSource = buildCapabilityWorkerSource(validated, 'node');
  return createNodeCapabilitySandboxSession(validated, vmScriptSource, options);
}

/**
 * Internal test-only seam that injects a prebuilt VM source into the exact production session
 * lifecycle (`spawn`, framing, kill, respawn, and reply validation). Guarded by
 * `capabilityCompiler.policy.test.ts` so no non-test module may import or reference it.
 */
export function openNodeCapabilitySandboxWithVmSourceForTestOnly(
  def: CapabilityDefinition,
  vmScriptSource: string,
  options?: CapabilityNodeSandboxOptions,
): CapabilityNodeSession {
  const validated = parseCapabilityDefinition(def);
  if (!validated) {
    throw new CapabilitySandboxError('capability-invalid-definition');
  }
  return createNodeCapabilitySandboxSession(validated, vmScriptSource, options);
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
