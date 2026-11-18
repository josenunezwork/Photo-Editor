/**
 * Self-contained Worker bootstrap generator for `capability-js-v1`.
 *
 * The generated Worker script runs identical `capability-std-v1` math, input-proportional memory
 * accounting, deterministic loop-fuel accounting, intrinsic prototype freezing, and ambient global
 * poisoning in both a Browser `Blob` Worker and a Node `worker_threads` + `vm` context.
 *
 * Fail direction: any use of a poisoned ambient global, constructor chain, dynamic code primitive,
 * unbudgeted allocation, or exhausted fuel throws immediately and returns `{ ok: false }` (or lets
 * the external host terminate the Worker on deadline).
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts` and
 * `scripts/catalogue/capabilityNodeSandbox.ts` own Worker lifecycle, deadlines, and output checks.
 */
import { compileCapabilityFunction } from './capabilityCompiler';
import {
  CAPABILITY_HARD_CEILINGS,
  parseCapabilityDefinition,
  type CapabilityDefinition,
} from './capabilityProtocol';
import { CAPABILITY_STD_FACTORY_SOURCE } from './capabilityStd';

export interface CapabilityWorkerInternalTestOptions {
  /** Security-test seam: injects raw JS in place of compiler output to prove runtime defence in depth. */
  readonly rawUninstrumentedBypassForAttackTest?: string;
}

const KILL_LIST_GLOBALS = [
  'Function', 'eval', 'WebAssembly', 'Proxy', 'Reflect',
  'globalThis', 'self', 'window', 'document', 'frames', 'top', 'parent', 'global',
  'fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'WebTransport',
  'Request', 'Response', 'Headers', 'URL', 'URLSearchParams', 'Blob', 'File', 'FileReader', 'FileReaderSync', 'FormData',
  'RTCPeerConnection', 'FontFace', 'fonts', 'OffscreenCanvas', 'createImageBitmap', 'ImageDecoder',
  'ReportingObserver', 'PerformanceObserver',
  'BroadcastChannel', 'MessageChannel', 'MessagePort', 'Worker', 'SharedWorker', 'ServiceWorker', 'registration',
  'importScripts', 'postMessage', 'onmessage', 'onmessageerror', 'onerror', 'onunhandledrejection', 'onrejectionhandled',
  'close', 'addEventListener', 'removeEventListener', 'dispatchEvent',
  'indexedDB', 'IDBFactory', 'IDBDatabase', 'IDBTransaction', 'IDBObjectStore', 'IDBRequest',
  'caches', 'Cache', 'CacheStorage', 'localStorage', 'sessionStorage', 'cookieStore',
  'navigator', 'WorkerNavigator', 'StorageManager', 'FileSystemDirectoryHandle', 'FileSystemFileHandle',
  'webkitRequestFileSystem', 'webkitRequestFileSystemSync', 'webkitResolveLocalFileSystemURL', 'webkitResolveLocalFileSystemSyncURL',
  'performance', 'Performance', 'Date', 'crypto', 'Crypto', 'SubtleCrypto', 'Intl',
  'Origin', 'origin', 'location', 'WorkerLocation', 'name', 'isSecureContext', 'crossOriginIsolated',
  'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
  'queueMicrotask', 'requestAnimationFrame', 'cancelAnimationFrame',
  'Atomics', 'SharedArrayBuffer', 'ArrayBuffer', 'DataView',
  'Uint8Array', 'Uint8ClampedArray', 'Int8Array', 'Uint16Array', 'Int16Array',
  'Uint32Array', 'Int32Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'FinalizationRegistry', 'WeakRef', 'Promise',
  'process', 'Buffer', 'require', 'module', 'exports', 'console',
] as const;

export function buildCapabilityWorkerSource(
  def: CapabilityDefinition,
  target: 'browser' | 'node',
  internalTestOptions?: CapabilityWorkerInternalTestOptions,
): string {
  const bypass = internalTestOptions?.rawUninstrumentedBypassForAttackTest;
  const validated = bypass ? def : parseCapabilityDefinition(def);
  if (!validated) {
    throw new Error('Cannot build Worker source for an invalid capability definition.');
  }

  const compiledRun = bypass ?? compileCapabilityFunction(validated.source, 'run');
  const compiledReduce = validated.setReducerSource && !bypass
    ? compileCapabilityFunction(validated.setReducerSource, 'reduceSet')
    : null;

  const expectedOutputCtor = validated.outputKind === 'measurement' ? '_Float64Array' : '_Uint8Array';

  const innerRealmBody = `
  const _Uint8Array = Uint8Array;
  const _Int32Array = Int32Array;
  const _Float32Array = Float32Array;
  const _Float64Array = Float64Array;
  const _ArrayBuffer = ArrayBuffer;
  const _Error = Error;
  const _Object = Object;
  const _freeze = Object.freeze;
  const _defineProperty = Object.defineProperty;
  const _getPrototypeOf = Object.getPrototypeOf;
  const _toString = Object.prototype.toString;
  const _isSafeInteger = Number.isSafeInteger;
  const _isArrayBuffer = (v) => v instanceof _ArrayBuffer || (typeof v === 'object' && v !== null && _toString.call(v) === '[object ArrayBuffer]');
  const _Math = _freeze({
    min: Math.min, max: Math.max, abs: Math.abs,
    floor: Math.floor, ceil: Math.ceil, round: Math.round,
    sqrt: Math.sqrt, hypot: Math.hypot, imul: Math.imul,
  });

  const _fnProtos = [
    Function.prototype,
    _getPrototypeOf(async function () {}),
    _getPrototypeOf(function* () {}),
    _getPrototypeOf(async function* () {}),
  ];
  const _protosToFreeze = [
    _Object.prototype,
    Array.prototype,
    ..._fnProtos,
    Number.prototype,
    Boolean.prototype,
    String.prototype,
    RegExp.prototype,
    _Error.prototype,
    _ArrayBuffer.prototype,
    DataView.prototype,
    _getPrototypeOf(_Uint8Array.prototype),
    _Uint8Array.prototype,
    _Int32Array.prototype,
    _Float32Array.prototype,
    _Float64Array.prototype,
    Promise.prototype,
  ];

  const _TypedArrayProto = _getPrototypeOf(_Uint8Array.prototype);
  const _makeSubarray = (Ctor, shift) => function subarray(begin, end) {
    const buf = _TypedArrayBufferGetter.call(this);
    const baseOffset = _TypedArrayByteOffsetGetter.call(this);
    const len = this.length;
    const relStart = begin === undefined ? 0 : (begin | 0);
    const k = relStart < 0 ? _Math.max(len + relStart, 0) : _Math.min(relStart, len);
    const relEnd = end === undefined ? len : (end | 0);
    const fin = relEnd < 0 ? _Math.max(len + relEnd, 0) : _Math.min(relEnd, len);
    const count = _Math.max(0, fin - k);
    return new Ctor(buf, baseOffset + (k << shift), count);
  };
  const _TypedArrayBufferGetter = _Object.getOwnPropertyDescriptor(_TypedArrayProto, 'buffer').get;
  const _TypedArrayByteOffsetGetter = _Object.getOwnPropertyDescriptor(_TypedArrayProto, 'byteOffset').get;

  // Poison Function and TypedArray constructors, uncounted TypedArray.slice, and raw buffer getters before freezing prototypes.
  _defineProperty(_Uint8Array.prototype, 'subarray', { value: _makeSubarray(_Uint8Array, 0), writable: false, configurable: false });
  _defineProperty(_Int32Array.prototype, 'subarray', { value: _makeSubarray(_Int32Array, 2), writable: false, configurable: false });
  _defineProperty(_Float32Array.prototype, 'subarray', { value: _makeSubarray(_Float32Array, 2), writable: false, configurable: false });
  _defineProperty(_Float64Array.prototype, 'subarray', { value: _makeSubarray(_Float64Array, 3), writable: false, configurable: false });
  for (const prop of ['slice', 'buffer', 'byteOffset']) {
    try {
      _defineProperty(_TypedArrayProto, prop, {
        get() { throw new _Error('capability-sandbox-blocked:TypedArray.' + prop); },
        configurable: false,
      });
    } catch {}
  }
  for (const taProto of [
    _TypedArrayProto,
    _Uint8Array.prototype,
    _Int32Array.prototype,
    _Float32Array.prototype,
    _Float64Array.prototype,
    _ArrayBuffer.prototype,
    DataView.prototype,
  ]) {
    try {
      _defineProperty(taProto, 'constructor', {
        get() { throw new _Error('capability-sandbox-blocked:TypedArray.constructor'); },
        configurable: false,
      });
    } catch {}
  }
  for (const fnProto of _fnProtos) {
    try {
      _defineProperty(fnProto, 'constructor', {
        get() { throw new _Error('capability-sandbox-blocked:Function.constructor'); },
        configurable: false,
      });
    } catch {}
  }
  try {
    _defineProperty(Promise.prototype, 'then', {
      get() { throw new _Error('capability-sandbox-blocked:Promise.then'); },
      configurable: false,
    });
  } catch {}
  try { delete Math.random; _freeze(Math); } catch {}

  // Remove and non-configurably poison ambient globals on the global root and its prototype chain.
  const _root = typeof self !== 'undefined' ? self : globalThis;
  const _killList = ${JSON.stringify(KILL_LIST_GLOBALS)};
  const _poisonTarget = (obj) => {
    for (let i = 0; i < _killList.length; i++) {
      const k = _killList[i];
      try { delete obj[k]; } catch {}
      try {
        _defineProperty(obj, k, {
          get() { throw new _Error('capability-sandbox-blocked:' + k); },
          configurable: false,
        });
      } catch {}
    }
  };
  let _cursor = _root;
  while (_cursor && _cursor !== _Object.prototype) {
    _poisonTarget(_cursor);
    _cursor = _getPrototypeOf(_cursor);
  }

  for (let i = 0; i < _protosToFreeze.length; i++) {
    try { _freeze(_protosToFreeze[i]); } catch {}
  }
  try {
    _freeze(_Uint8Array);
    _freeze(_Int32Array);
    _freeze(_Float32Array);
    _freeze(_Float64Array);
  } catch {}

  const _DECLARED_MAX_MEM = ${validated.limits.maxMemoryBytes};
  const _HARD_MAX_MEM = ${CAPABILITY_HARD_CEILINGS.maxMemoryBytes};
  const _BASE_MEM_FLOOR = ${CAPABILITY_HARD_CEILINGS.baseMemoryFloorBytes};
  const _MEM_PER_INPUT_BYTE = ${CAPABILITY_HARD_CEILINGS.maxMemoryPerInputByte};
  const _MAX_SUMMARY_BYTES = ${CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes};
  const _MAX_FUEL = ${validated.limits.maxFuel};
  const _OUTPUT_KIND = ${JSON.stringify(validated.outputKind)};

  const _cap_idx = (k) => (typeof k === 'number' ? (k >>> 0) : 0);
  const _cap_exhaust = () => { throw new _Error('capability-fuel-exhausted'); };

  ${CAPABILITY_STD_FACTORY_SOURCE}

  _installHandler((msg) => {
    const _id = msg && typeof msg.id === 'number' ? msg.id : 0;
    const _fuelScale = msg && msg.op === 'reduceSet'
      ? _Math.max(2, _Math.min(8, _Math.ceil((msg.count | 0) / 16)))
      : 1;
    let _cap_fuel = _MAX_FUEL * _fuelScale;
    const consumeFuel = (steps) => {
      _cap_fuel -= steps;
      if (_cap_fuel <= 0) _cap_exhaust();
    };
    try {
      const hasRgba = !!(msg && _isArrayBuffer(msg.rgbaBuffer));
      const hasSummary = !!(msg && _isArrayBuffer(msg.summaryBuffer));
      const rgbaByteLength = hasRgba ? msg.rgbaBuffer.byteLength : 0;
      const summaryByteLength = hasSummary ? msg.summaryBuffer.byteLength : 0;
      const inputBytes = rgbaByteLength + summaryByteLength;
      const effectiveBudget = _Math.min(
        _DECLARED_MAX_MEM,
        _HARD_MAX_MEM,
        _BASE_MEM_FLOOR + inputBytes * _MEM_PER_INPUT_BYTE,
      );
      const { std, getUsedBytes } = _makeStd(effectiveBudget, consumeFuel);
      ${compiledRun}
      ${compiledReduce ?? ''}

      if (msg.op === 'reduceSet') {
        ${compiledReduce ? `
        if (!hasRgba) throw new _Error('invalid-input-buffer');
        const rastersInput = _freeze({
          count: msg.count | 0,
          width: msg.width | 0,
          height: msg.height | 0,
          rgba: new _Uint8Array(msg.rgbaBuffer),
        });
        const summary = reduceSet(rastersInput, std);
        if (!(summary instanceof _Uint8Array) || summary.byteLength > _MAX_SUMMARY_BYTES) {
          throw new _Error('invalid-set-summary');
        }
        const out = new _Uint8Array(summary.length);
        out.set(summary);
        const outBuffer = _TypedArrayBufferGetter.call(out);
        _hostPostMessage(
          { id: _id, ok: true, kind: 'set-summary', buffer: outBuffer, usedBytes: getUsedBytes(), fuelRemaining: _cap_fuel },
          [outBuffer],
        );
        ` : `throw new _Error('no-set-reducer');`}
        return;
      }

      if (!hasRgba) throw new _Error('invalid-input-buffer');
      const photo = _freeze({
        width: msg.width | 0,
        height: msg.height | 0,
        rgba: new _Uint8Array(msg.rgbaBuffer),
      });
      const summary = hasSummary
        ? new _Uint8Array(msg.summaryBuffer)
        : new _Uint8Array(0);
      const res = run(photo, std, summary);
      if (!(res instanceof ${expectedOutputCtor})) {
        throw new _Error('invalid-output-type');
      }
      const out = new ${expectedOutputCtor}(res.length);
      out.set(res);
      const outBuffer = _TypedArrayBufferGetter.call(out);
      _hostPostMessage(
        { id: _id, ok: true, kind: _OUTPUT_KIND, buffer: outBuffer, usedBytes: getUsedBytes(), fuelRemaining: _cap_fuel },
        [outBuffer],
      );
    } catch (err) {
      const message = err && typeof err.message === 'string' && err.message.length > 0
        ? err.message.slice(0, 512)
        : 'capability-execution-error';
      _hostPostMessage({ id: _id, ok: false, error: message }, []);
    }
  });
`;

  if (target === 'node') {
    const vmBootstrap = `'use strict';\n(function(_hostPostMessage, _installHandler) {\n${innerRealmBody}\n})`;
    return `'use strict';
(() => {
  const { parentPort } = require('node:worker_threads');
  const _vm = require('node:vm');
  const _ctx = _vm.createContext(Object.create(null), {
    codeGeneration: { strings: false, wasm: false },
  });
  const _boot = _vm.runInContext(${JSON.stringify(vmBootstrap)}, _ctx);
  _boot(
    (msg, transfer) => parentPort.postMessage(msg, transfer),
    (fn) => parentPort.on('message', fn),
  );
})();
`;
  }

  return `'use strict';
(() => {
  const _self = self;
  const _hostPostMessage = _self.postMessage.bind(_self);
  const _addListener = EventTarget.prototype.addEventListener;
  const _installHandler = (fn) => {
    _addListener.call(_self, 'message', (ev) => fn(ev.data));
  };
  ${innerRealmBody}
})();
`;
}
