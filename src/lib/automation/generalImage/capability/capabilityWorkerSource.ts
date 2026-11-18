/**
 * Self-contained sandboxed realm bootstrap generator for `capability-js-v1`.
 *
 * Emits two sibling closures so untrusted capability functions in Sibling 1 (`_capFactory`) have
 * zero lexical visibility into Sibling 2's private runtime bindings (`_Uint8Array`, `_HARD_MAX_MEM`,
 * `_makeStd`, message channels, or host buffers). Sibling 2 locks down `%TypedArray%.prototype` to
 * an explicit allow-list (`length`, `byteLength`, and fuel-charged `fill`, `set`, `subarray`),
 * freezes all reachable intrinsics, iterators, errors, and constructors, poisons ambient globals,
 * and builds a fresh frozen `std` wrapper table on every run.
 *
 * Fail direction: any use of a poisoned global, constructor chain, unallowed TypedArray method,
 * dynamic code primitive, unbudgeted allocation, or exhausted fuel throws immediately.
 *
 * Pointer: `src/lib/automation/generalImage/capability/capabilityBrowserSandbox.ts` runs the browser
 * target inside an opaque-origin sandboxed iframe; `scripts/catalogue/capabilityNodeSandbox.ts` runs
 * the Node target inside a `--permission` child process with a fresh `node:vm` context per run.
 */
import { compileCapabilityUnit } from './capabilityCompiler';
import {
  CAPABILITY_HARD_CEILINGS,
  parseCapabilityDefinition,
  type CapabilityDefinition,
} from './capabilityProtocol';
import { CAPABILITY_STD_FACTORY_SOURCE } from './capabilityStd';

export interface CapabilityWorkerInternalTestOptions {
  /** Security-test seam: injects raw JS in place of compiler output to prove runtime defence in depth. */
  readonly rawUninstrumentedBypassForAttackTest?: string;
  /** Security-test seam: skips the inner JS global kill-list so outer OS/iframe/CSP gates are proven directly. */
  readonly disableInnerKillListForBoundaryTest?: boolean;
}

const KILL_LIST_GLOBALS = [
  'Function', 'eval', 'WebAssembly', 'Proxy', 'Reflect', 'Math', 'Iterator',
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
  'Uint32Array', 'Int32Array', 'Float16Array', 'Float32Array', 'Float64Array', 'BigInt64Array', 'BigUint64Array',
  'FinalizationRegistry', 'WeakRef', 'Promise',
  'process', 'Buffer', 'require', 'module', 'exports', 'console',
] as const;

function buildCapFactorySource(
  validated: CapabilityDefinition,
  bypass: string | undefined,
): { readonly capFactoryExpr: string; readonly hasReducer: boolean } {
  if (bypass !== undefined) {
    return {
      capFactoryExpr: `(function(_cap_std, _cap_idx, _cap_step) {
  'use strict';
  ${bypass}
  return {
    run: typeof run === 'function' ? run : null,
    reduceSet: typeof reduceSet === 'function' ? reduceSet : null,
  };
})`,
      hasReducer: Boolean(validated.setReducerSource),
    };
  }

  const runUnit = compileCapabilityUnit(validated.source, 'run', 0);
  const reduceUnit = validated.setReducerSource
    ? compileCapabilityUnit(validated.setReducerSource, 'reduceSet', runUnit.nextVarIndex)
    : null;

  return {
    capFactoryExpr: `(function(_cap_std, _cap_idx, _cap_step) {
  'use strict';
${runUnit.code}
${reduceUnit ? reduceUnit.code : ''}
  return {
    run: ${runUnit.entryIdent},
    reduceSet: ${reduceUnit ? reduceUnit.entryIdent : 'null'},
  };
})`,
    hasReducer: reduceUnit !== null,
  };
}

function buildRealmLockdownPreamble(
  validated: CapabilityDefinition,
  disableKillList: boolean,
): string {
  const expectedOutputCtor = validated.outputKind === 'measurement' ? '_Float64Array' : '_Uint8Array';

  return `
    const _Uint8Array = Uint8Array;
    const _Int32Array = Int32Array;
    const _Float32Array = Float32Array;
    const _Float64Array = Float64Array;
    const _ArrayBuffer = ArrayBuffer;
    const _DataView = DataView;
    const _Error = Error;
    const _Object = Object;
    const _freeze = Object.freeze;
    const _defineProperty = Object.defineProperty;
    const _getPrototypeOf = Object.getPrototypeOf;
    const _getOwnPropertyNames = Object.getOwnPropertyNames;
    const _getOwnPropertySymbols = Object.getOwnPropertySymbols;
    const _getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
    const _toString = Object.prototype.toString;
    const _isSafeInteger = Number.isSafeInteger;
    const _isArrayBuffer = (v) => v instanceof _ArrayBuffer || (typeof v === 'object' && v !== null && _toString.call(v) === '[object ArrayBuffer]');
    const _Math = _freeze({
      min: Math.min, max: Math.max, abs: Math.abs,
      floor: Math.floor, ceil: Math.ceil, round: Math.round,
      sqrt: Math.sqrt, imul: Math.imul, trunc: Math.trunc,
    });

    const _TypedArrayProto = _getPrototypeOf(_Uint8Array.prototype);
    const _TypedArrayCtor = _getPrototypeOf(_Uint8Array);
    const _TypedArrayBufferGetter = _getOwnPropertyDescriptor(_TypedArrayProto, 'buffer').get;
    const _TypedArrayLengthGetter = _getOwnPropertyDescriptor(_TypedArrayProto, 'length').get;
    const _TypedArrayByteLengthGetter = _getOwnPropertyDescriptor(_TypedArrayProto, 'byteLength').get;
    const _nativeTypedArrayFill = _TypedArrayProto.fill;
    const _nativeTypedArraySet = _TypedArrayProto.set;

    let _activeFill = null;
    let _activeSet = null;
    let _activeSubarray = null;

    const _protoFill = _freeze(function fill(value, start, end) {
      if (!_activeFill) throw new _Error('capability-no-active-run');
      return _activeFill(this, value, start, end);
    });
    const _protoSet = _freeze(function set(src, offset) {
      if (!_activeSet) throw new _Error('capability-no-active-run');
      return _activeSet(this, src, offset);
    });
    const _protoSubarray = _freeze(function subarray(begin, end) {
      if (!_activeSubarray) throw new _Error('capability-no-active-run');
      return _activeSubarray(this, begin, end);
    });

    const _fnCtorObjects = [
      Function,
      (async function () {}).constructor,
      (function* () {}).constructor,
      (async function* () {}).constructor,
    ];
    const _fnProtos = [
      Function.prototype,
      _getPrototypeOf(async function () {}),
      _getPrototypeOf(function* () {}),
      _getPrototypeOf(async function* () {}),
      _getPrototypeOf((function* () {})()),
      _getPrototypeOf((async function* () {})()),
    ];

    const _allTypedArrayCtors = [
      _Uint8Array,
      typeof Uint8ClampedArray !== 'undefined' ? Uint8ClampedArray : null,
      typeof Int8Array !== 'undefined' ? Int8Array : null,
      typeof Uint16Array !== 'undefined' ? Uint16Array : null,
      typeof Int16Array !== 'undefined' ? Int16Array : null,
      typeof Uint32Array !== 'undefined' ? Uint32Array : null,
      _Int32Array,
      typeof Float16Array !== 'undefined' ? Float16Array : null,
      _Float32Array,
      _Float64Array,
      typeof BigInt64Array !== 'undefined' ? BigInt64Array : null,
      typeof BigUint64Array !== 'undefined' ? BigUint64Array : null,
    ].filter(Boolean);

    const _iterProtos = (() => {
      const list = [];
      const pushProto = (v) => { if (v && list.indexOf(v) === -1) list.push(v); };
      try {
        const arrIt = _getPrototypeOf([][Symbol.iterator]());
        pushProto(arrIt);
        pushProto(_getPrototypeOf(arrIt));
      } catch {}
      try { pushProto(_getPrototypeOf(new _Uint8Array(0)[Symbol.iterator]())); } catch {}
      try { pushProto(_getPrototypeOf(''[Symbol.iterator]())); } catch {}
      try { pushProto(_getPrototypeOf(new Map()[Symbol.iterator]())); } catch {}
      try { pushProto(_getPrototypeOf(new Set()[Symbol.iterator]())); } catch {}
      try { pushProto(_getPrototypeOf((/a/[Symbol.matchAll]('a')))); } catch {}
      try {
        const asyncGenObj = (async function* () {})();
        const asyncGenProto = _getPrototypeOf(asyncGenObj);
        pushProto(asyncGenProto);
        pushProto(_getPrototypeOf(asyncGenProto));
      } catch {}
      try {
        if (typeof Iterator !== 'undefined') {
          pushProto(Iterator);
          pushProto(Iterator.prototype);
        }
      } catch {}
      return list;
    })();

    const _errorCtors = [
      _Error,
      typeof TypeError !== 'undefined' ? TypeError : null,
      typeof RangeError !== 'undefined' ? RangeError : null,
      typeof ReferenceError !== 'undefined' ? ReferenceError : null,
      typeof SyntaxError !== 'undefined' ? SyntaxError : null,
      typeof EvalError !== 'undefined' ? EvalError : null,
      typeof URIError !== 'undefined' ? URIError : null,
      typeof AggregateError !== 'undefined' ? AggregateError : null,
    ].filter(Boolean);

    const _miscFreezeTargets = [
      _Object, _Object.prototype,
      Array, Array.prototype,
      Number, Number.prototype,
      Boolean, Boolean.prototype,
      String, String.prototype,
      typeof Symbol !== 'undefined' ? Symbol : null,
      typeof Symbol !== 'undefined' ? Symbol.prototype : null,
      typeof BigInt !== 'undefined' ? BigInt : null,
      typeof BigInt !== 'undefined' ? BigInt.prototype : null,
      RegExp, RegExp.prototype,
      _ArrayBuffer, _ArrayBuffer.prototype,
      _DataView, _DataView.prototype,
      _TypedArrayCtor, _TypedArrayProto,
      Promise, Promise.prototype,
      typeof Map !== 'undefined' ? Map : null,
      typeof Map !== 'undefined' ? Map.prototype : null,
      typeof Set !== 'undefined' ? Set : null,
      typeof Set !== 'undefined' ? Set.prototype : null,
      typeof WeakMap !== 'undefined' ? WeakMap : null,
      typeof WeakMap !== 'undefined' ? WeakMap.prototype : null,
      typeof WeakSet !== 'undefined' ? WeakSet : null,
      typeof WeakSet !== 'undefined' ? WeakSet.prototype : null,
      typeof JSON !== 'undefined' ? JSON : null,
      Math,
    ].filter(Boolean);

    if (!${disableKillList ? 'true' : 'false'}) {
      // Allow-list %TypedArray%.prototype down to length and byteLength only; poison every other method, getter, and symbol.
      for (const key of _getOwnPropertyNames(_TypedArrayProto)) {
        if (key === 'length') {
          try { _defineProperty(_TypedArrayProto, 'length', { get: _TypedArrayLengthGetter, configurable: false }); } catch {}
          continue;
        }
        if (key === 'byteLength') {
          try { _defineProperty(_TypedArrayProto, 'byteLength', { get: _TypedArrayByteLengthGetter, configurable: false }); } catch {}
          continue;
        }
        const label = key === 'constructor' ? 'TypedArray.constructor' : ('TypedArray.' + key);
        try { delete _TypedArrayProto[key]; } catch {}
        try {
          _defineProperty(_TypedArrayProto, key, {
            get() { throw new _Error('capability-sandbox-blocked:' + label); },
            configurable: false,
          });
        } catch {}
      }
      for (const sym of _getOwnPropertySymbols(_TypedArrayProto)) {
        try { delete _TypedArrayProto[sym]; } catch {}
      }

      const _allowedTaSet = [_Uint8Array, _Int32Array, _Float32Array, _Float64Array];
      for (let i = 0; i < _allTypedArrayCtors.length; i++) {
        const Ctor = _allTypedArrayCtors[i];
        const proto = Ctor.prototype;
        for (const key of _getOwnPropertyNames(proto)) {
          if (key === 'constructor') continue;
          try { delete proto[key]; } catch {}
        }
        for (const sym of _getOwnPropertySymbols(proto)) {
          try { delete proto[sym]; } catch {}
        }
        try {
          _defineProperty(proto, 'constructor', {
            get() { throw new _Error('capability-sandbox-blocked:TypedArray.constructor'); },
            configurable: false,
          });
        } catch {}
        if (_allowedTaSet.indexOf(Ctor) !== -1) {
          _defineProperty(proto, 'fill', { value: _protoFill, writable: false, configurable: false });
          _defineProperty(proto, 'set', { value: _protoSet, writable: false, configurable: false });
          _defineProperty(proto, 'subarray', { value: _protoSubarray, writable: false, configurable: false });
        }
      }

      for (const bufProto of [_ArrayBuffer.prototype, _DataView.prototype]) {
        try {
          _defineProperty(bufProto, 'constructor', {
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
      try {
        delete Math.random;
        _defineProperty(Math, 'random', {
          get() { throw new _Error('capability-sandbox-blocked:Math.random'); },
          configurable: false,
        });
      } catch {}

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

      const _everyFreezeTarget = [
        ..._miscFreezeTargets,
        ..._fnCtorObjects,
        ..._fnProtos,
        ..._iterProtos,
        ..._allTypedArrayCtors,
        ..._allTypedArrayCtors.map((c) => c.prototype),
        ..._errorCtors,
        ..._errorCtors.map((c) => c.prototype),
      ];
      for (let i = 0; i < _everyFreezeTarget.length; i++) {
        try { _freeze(_everyFreezeTarget[i]); } catch {}
      }
    }

    const _DECLARED_MAX_MEM = ${validated.limits.maxMemoryBytes};
    const _HARD_MAX_MEM = ${CAPABILITY_HARD_CEILINGS.maxMemoryBytes};
    const _BASE_MEM_FLOOR = ${CAPABILITY_HARD_CEILINGS.baseMemoryFloorBytes};
    const _MEM_PER_INPUT_BYTE = ${CAPABILITY_HARD_CEILINGS.maxMemoryPerInputByte};
    const _MAX_SUMMARY_BYTES = ${CAPABILITY_HARD_CEILINGS.maxSetSummaryBytes};
    const _MAX_FUEL = ${validated.limits.maxFuel};
    const _OUTPUT_KIND = ${JSON.stringify(validated.outputKind)};
    const _EXPECTED_CTOR = ${expectedOutputCtor};

    ${CAPABILITY_STD_FACTORY_SOURCE}

    function _runCapabilityOnce(opCode, width, height, count, rgbaBuf, summaryBuf) {
      const _fuelScale = opCode === 1
        ? _Math.max(2, _Math.min(8, _Math.ceil((count | 0) / 16)))
        : 1;
      let _cap_fuel = _MAX_FUEL * _fuelScale;
      const _cap_exhaust = () => { throw new _Error('capability-fuel-exhausted'); };
      const consumeFuel = (steps) => {
        _cap_fuel -= steps;
        if (_cap_fuel <= 0) _cap_exhaust();
      };
      const _cap_step = _freeze(() => {
        if ((--_cap_fuel) <= 0) _cap_exhaust();
      });
      const _cap_idx = _freeze((k) => (typeof k === 'number' ? (k >>> 0) : 0));

      const hasRgba = _isArrayBuffer(rgbaBuf);
      const hasSummary = _isArrayBuffer(summaryBuf) && summaryBuf.byteLength > 0;
      const rgbaByteLength = hasRgba ? rgbaBuf.byteLength : 0;
      const summaryByteLength = hasSummary ? summaryBuf.byteLength : 0;
      const inputBytes = rgbaByteLength + summaryByteLength;
      const effectiveBudget = _Math.min(
        _DECLARED_MAX_MEM,
        _HARD_MAX_MEM,
        _BASE_MEM_FLOOR + inputBytes * _MEM_PER_INPUT_BYTE,
      );
      const { std, fillArray, setArray, subarrayCopy, getUsedBytes } = _makeStd(effectiveBudget, consumeFuel);
      _activeFill = fillArray;
      _activeSet = setArray;
      _activeSubarray = subarrayCopy;

      try {
        const cap = _capFactory(std, _cap_idx, _cap_step);
        if (cap.run) { try { _freeze(cap.run); } catch {} }
        if (cap.reduceSet) { try { _freeze(cap.reduceSet); } catch {} }

        if (opCode === 1) {
          if (!cap.reduceSet) throw new _Error('no-set-reducer');
          if (!hasRgba) throw new _Error('invalid-input-buffer');
          const rastersInput = _freeze({
            count: count | 0,
            width: width | 0,
            height: height | 0,
            rgba: new _Uint8Array(rgbaBuf),
          });
          const summary = cap.reduceSet(rastersInput, std);
          if (!(summary instanceof _Uint8Array) || _TypedArrayByteLengthGetter.call(summary) > _MAX_SUMMARY_BYTES) {
            throw new _Error('invalid-set-summary');
          }
          const outLen = _TypedArrayLengthGetter.call(summary);
          const out = new _Uint8Array(outLen);
          _nativeTypedArraySet.call(out, summary, 0);
          return [1, 'set-summary', _TypedArrayBufferGetter.call(out), getUsedBytes(), _cap_fuel];
        }

        if (!cap.run) throw new _Error('missing-entry-run');
        if (!hasRgba) throw new _Error('invalid-input-buffer');
        const photo = _freeze({
          width: width | 0,
          height: height | 0,
          rgba: new _Uint8Array(rgbaBuf),
        });
        const summary = hasSummary
          ? new _Uint8Array(summaryBuf)
          : new _Uint8Array(0);
        const res = cap.run(photo, std, summary);
        if (${disableKillList ? 'true' : 'false'} && res && typeof res.then === 'function') {
          return [2, res];
        }
        if (!(res instanceof _EXPECTED_CTOR)) {
          throw new _Error('invalid-output-type');
        }
        const outLen = _TypedArrayLengthGetter.call(res);
        const out = new _EXPECTED_CTOR(outLen);
        _nativeTypedArraySet.call(out, res, 0);
        return [1, _OUTPUT_KIND, _TypedArrayBufferGetter.call(out), getUsedBytes(), _cap_fuel];
      } finally {
        _activeFill = null;
        _activeSet = null;
        _activeSubarray = null;
      }
    }
  `;
}

/**
 * Self-contained `node:vm` context script evaluated inside a brand-new `vm.createContext(null)`
 * on every Node capability run. No outer-realm object ever enters the context: `alloc` allocates
 * inner `ArrayBuffer`s and returns them to the host to copy raw bytes into, and `exec` takes only
 * primitive numbers.
 */
export function buildCapabilityNodeVmScriptSource(
  def: CapabilityDefinition,
  internalTestOptions?: CapabilityWorkerInternalTestOptions,
): string {
  const bypass = internalTestOptions?.rawUninstrumentedBypassForAttackTest;
  const validated = bypass ? def : parseCapabilityDefinition(def);
  if (!validated) {
    throw new Error('Cannot build VM source for an invalid capability definition.');
  }
  const { capFactoryExpr } = buildCapFactorySource(validated, bypass);
  const preamble = buildRealmLockdownPreamble(
    validated,
    Boolean(internalTestOptions?.disableInnerKillListForBoundaryTest),
  );

  return `'use strict';
(() => {
  const _capFactory = ${capFactoryExpr};
  return (() => {
    ${preamble}
    let _stagedRgba = null;
    let _stagedSummary = null;
    function alloc(rgbaBytes, summaryBytes) {
      _stagedRgba = new _ArrayBuffer(rgbaBytes >>> 0);
      _stagedSummary = (summaryBytes >>> 0) > 0 ? new _ArrayBuffer(summaryBytes >>> 0) : null;
      return [_stagedRgba, _stagedSummary];
    }
    function exec(opCode, width, height, count) {
      const rb = _stagedRgba;
      const sb = _stagedSummary;
      _stagedRgba = null;
      _stagedSummary = null;
      try {
        return _runCapabilityOnce(opCode | 0, width | 0, height | 0, count | 0, rb, sb);
      } catch (err) {
        const message = typeof err === 'string' && err.length > 0
          ? err.slice(0, 512)
          : (err && typeof err.message === 'string' && err.message.length > 0
              ? err.message.slice(0, 512)
              : 'capability-execution-error');
        return [0, message];
      }
    }
    return { alloc, exec };
  })();
})();
`;
}

export function buildCapabilityWorkerSource(
  def: CapabilityDefinition,
  target: 'browser' | 'node',
  internalTestOptions?: CapabilityWorkerInternalTestOptions,
): string {
  if (target === 'node') {
    return buildCapabilityNodeVmScriptSource(def, internalTestOptions);
  }

  const bypass = internalTestOptions?.rawUninstrumentedBypassForAttackTest;
  const validated = bypass ? def : parseCapabilityDefinition(def);
  if (!validated) {
    throw new Error('Cannot build Worker source for an invalid capability definition.');
  }

  const { capFactoryExpr } = buildCapFactorySource(validated, bypass);
  const preamble = buildRealmLockdownPreamble(
    validated,
    Boolean(internalTestOptions?.disableInnerKillListForBoundaryTest),
  );

  return `'use strict';
(() => {
  const _capFactory = ${capFactoryExpr};
  (() => {
    const _self = self;
    const _hostPostMessage = _self.postMessage.bind(_self);
    const _addListener = EventTarget.prototype.addEventListener;
    const _installHandler = (fn) => {
      _addListener.call(_self, 'message', (ev) => fn(ev.data));
    };
    ${preamble}
    _installHandler((msg) => {
      const _id = msg && typeof msg.id === 'number' ? msg.id : 0;
      const _opCode = msg && msg.op === 'reduceSet' ? 1 : 0;
      try {
        const res = _runCapabilityOnce(
          _opCode,
          msg ? (msg.width | 0) : 0,
          msg ? (msg.height | 0) : 0,
          msg ? (msg.count | 0) : 0,
          msg ? msg.rgbaBuffer : null,
          msg ? msg.summaryBuffer : null,
        );
        if (res[0] === 2) {
          res[1].then(
            (val) => {
              _hostPostMessage({ id: _id, ok: false, error: 'OUTCOME:' + String(val).slice(0, 480) }, []);
            },
            (err) => {
              const em = err && err.name ? (err.name + ':' + err.message) : String(err);
              _hostPostMessage({ id: _id, ok: false, error: 'ERR:' + em.slice(0, 480) }, []);
            },
          );
          return;
        }
        _hostPostMessage(
          { id: _id, ok: true, kind: res[1], buffer: res[2], usedBytes: res[3], fuelRemaining: res[4] },
          [res[2]],
        );
      } catch (err) {
        const message = typeof err === 'string' && err.length > 0
          ? err.slice(0, 512)
          : (err && typeof err.message === 'string' && err.message.length > 0
              ? err.message.slice(0, 512)
              : 'capability-execution-error');
        _hostPostMessage({ id: _id, ok: false, error: message }, []);
      }
    });
  })();
})();
`;
}
