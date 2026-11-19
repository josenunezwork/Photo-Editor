/**
 * Test-only security-probe entrypoints for `project-capability-v1`.
 *
 * Never imported by production code (`capabilityCompiler.policy.test.ts` guards every non-test
 * file under `src/` and `scripts/` against importing this module or referencing its option names).
 * Used exclusively by adversarial unit/process/Playwright tests to prove runtime lockdown and
 * outer iframe/CSP/OS boundaries even when the compiler or inner JS kill-list is bypassed.
 */
import {
  openBrowserCapabilitySandboxWithWorkerSourceForTestOnly,
  type CapabilityBrowserSession,
} from './capabilityBrowserSandbox';
import {
  CAPABILITY_HARD_CEILINGS,
  type CapabilityDefinition,
} from './capabilityProtocol';
import { CAPABILITY_STD_FACTORY_SOURCE } from './capabilityStd';
import { buildCapabilityWorkerSource } from './capabilityWorkerSource';

export interface CapabilitySecurityTestOptions {
  /** Injects raw JS in place of compiler output while exercising the real production lockdown preamble. */
  readonly rawUninstrumentedBypassForAttackTest?: string;
  /** Skips the inner JS global kill-list so outer OS `--permission` / iframe / CSP boundaries are proven directly. */
  readonly disableInnerKillListForBoundaryTest?: boolean;
  /** Defaults to `true` (one fresh Worker per run). */
  readonly freshWorkerPerRun?: boolean;
}

function buildRawCapFactoryExpr(rawCode: string): string {
  return `(function(_cap_std, _cap_idx, _cap_step) {
  'use strict';
  ${rawCode}
  return {
    run: typeof run === 'function' ? run : null,
    reduceSet: typeof reduceSet === 'function' ? reduceSet : null,
  };
})`;
}

function buildUnlockedBoundaryProbeSource(
  def: CapabilityDefinition,
  target: 'browser' | 'node',
  rawCode: string,
): string {
  const capFactoryExpr = buildRawCapFactoryExpr(rawCode);
  const expectedOutputCtor = def.outputKind === 'measurement' ? 'Float64Array' : 'Uint8Array';
  const sharedBody = `
    const _Uint8Array = Uint8Array;
    const _Int32Array = Int32Array;
    const _Float32Array = Float32Array;
    const _Float64Array = Float64Array;
    const _ArrayBuffer = ArrayBuffer;
    const _Error = Error;
    const _freeze = Object.freeze;
    const _isSafeInteger = Number.isSafeInteger;
    const _Math = {
      min: Math.min, max: Math.max, abs: Math.abs,
      floor: Math.floor, ceil: Math.ceil, round: Math.round,
      sqrt: Math.sqrt, imul: Math.imul, trunc: Math.trunc,
    };
    const _TypedArrayProto = Object.getPrototypeOf(_Uint8Array.prototype);
    const _TypedArrayBufferGetter = Object.getOwnPropertyDescriptor(_TypedArrayProto, 'buffer').get;
    const _TypedArrayLengthGetter = Object.getOwnPropertyDescriptor(_TypedArrayProto, 'length').get;
    const _TypedArrayByteLengthGetter = Object.getOwnPropertyDescriptor(_TypedArrayProto, 'byteLength').get;
    const _nativeTypedArrayFill = _TypedArrayProto.fill;
    const _nativeTypedArraySet = _TypedArrayProto.set;
    const _DECLARED_MAX_MEM = ${def.limits.maxMemoryBytes};
    const _HARD_MAX_MEM = ${CAPABILITY_HARD_CEILINGS.maxMemoryBytes};
    const _BASE_MEM_FLOOR = ${CAPABILITY_HARD_CEILINGS.baseMemoryFloorBytes};
    const _MEM_PER_INPUT_BYTE = ${CAPABILITY_HARD_CEILINGS.maxMemoryPerInputByte};
    const _MAX_FUEL = ${def.limits.maxFuel};
    const _OUTPUT_KIND = ${JSON.stringify(def.outputKind)};
    const _EXPECTED_CTOR = ${expectedOutputCtor};
    ${CAPABILITY_STD_FACTORY_SOURCE}
    function _runBoundaryProbeOnce(width, height, rgbaBuf, summaryBuf) {
      let _cap_fuel = _MAX_FUEL;
      const consumeFuel = (steps) => { _cap_fuel -= steps; if (_cap_fuel <= 0) throw new _Error('capability-fuel-exhausted'); };
      const _cap_step = () => { if ((--_cap_fuel) <= 0) throw new _Error('capability-fuel-exhausted'); };
      const _cap_idx = (k) => (typeof k === 'number' ? (k >>> 0) : 0);
      const inputBytes = (rgbaBuf ? rgbaBuf.byteLength : 0) + (summaryBuf ? summaryBuf.byteLength : 0);
      const budget = Math.min(_DECLARED_MAX_MEM, _HARD_MAX_MEM, _BASE_MEM_FLOOR + inputBytes * _MEM_PER_INPUT_BYTE);
      const { std, getUsedBytes } = _makeStd(budget, consumeFuel);
      const cap = _capFactory(std, _cap_idx, _cap_step);
      const photo = { width: width | 0, height: height | 0, rgba: new _Uint8Array(rgbaBuf) };
      const summary = summaryBuf ? new _Uint8Array(summaryBuf) : new _Uint8Array(0);
      const res = cap.run(photo, std, summary);
      if (res && typeof res.then === 'function') {
        return [2, res];
      }
      if (!(res instanceof _EXPECTED_CTOR)) {
        throw new _Error('invalid-output-type');
      }
      const out = new _EXPECTED_CTOR(res.length);
      out.set(res);
      return [1, _OUTPUT_KIND, out.buffer, getUsedBytes(), _cap_fuel];
    }
  `;

  if (target === 'node') {
    return `'use strict';
(() => {
  const _capFactory = ${capFactoryExpr};
  return (() => {
    ${sharedBody}
    let _stagedRgba = null;
    let _stagedSummary = null;
    function alloc(rgbaBytes, summaryBytes) {
      _stagedRgba = new _ArrayBuffer(rgbaBytes >>> 0);
      _stagedSummary = (summaryBytes >>> 0) > 0 ? new _ArrayBuffer(summaryBytes >>> 0) : null;
      return [_stagedRgba, _stagedSummary];
    }
    function exec(_opCode, width, height) {
      const rb = _stagedRgba;
      const sb = _stagedSummary;
      _stagedRgba = null;
      _stagedSummary = null;
      try {
        const r = _runBoundaryProbeOnce(width | 0, height | 0, rb, sb);
        if (r[0] === 2) {
          return [0, 'capability-async-not-allowed'];
        }
        return r;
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

  return `'use strict';
(() => {
  const _capFactory = ${capFactoryExpr};
  (() => {
    ${sharedBody}
    self.addEventListener('message', (ev) => {
      const msg = ev.data;
      const _id = msg && typeof msg.id === 'number' ? msg.id : 0;
      try {
        const res = _runBoundaryProbeOnce(
          msg ? (msg.width | 0) : 0,
          msg ? (msg.height | 0) : 0,
          msg ? msg.rgbaBuffer : null,
          msg ? msg.summaryBuffer : null,
        );
        if (res[0] === 2) {
          res[1].then(
            (val) => {
              self.postMessage({ id: _id, ok: false, error: 'OUTCOME:' + String(val).slice(0, 480) }, []);
            },
            (err) => {
              const em = err && err.name ? (err.name + ':' + err.message) : String(err);
              self.postMessage({ id: _id, ok: false, error: 'ERR:' + em.slice(0, 480) }, []);
            },
          );
          return;
        }
        self.postMessage(
          { id: _id, ok: true, kind: res[1], buffer: res[2], usedBytes: res[3], fuelRemaining: res[4] },
          [res[2]],
        );
      } catch (err) {
        const message = typeof err === 'string' && err.length > 0
          ? err.slice(0, 512)
          : (err && typeof err.message === 'string' && err.message.length > 0
              ? err.message.slice(0, 512)
              : 'capability-execution-error');
        self.postMessage({ id: _id, ok: false, error: message }, []);
      }
    });
  })();
})();
`;
}

export function buildCapabilityWorkerSourceForSecurityTest(
  def: CapabilityDefinition,
  target: 'browser' | 'node',
  options?: CapabilitySecurityTestOptions,
): string {
  const bypass = options?.rawUninstrumentedBypassForAttackTest;
  const disableKillList = Boolean(options?.disableInnerKillListForBoundaryTest);

  if (disableKillList) {
    return buildUnlockedBoundaryProbeSource(def, target, bypass ?? def.source);
  }

  const productionSource = buildCapabilityWorkerSource(def, target);
  if (bypass === undefined) {
    return productionSource;
  }

  // Splice ONLY `_capFactory` inside the literal production worker source so the exact production
  // lockdown preamble and frozen stdlib are exercised unchanged.
  const startMarker = '  const _capFactory = ';
  const endMarker = target === 'browser'
    ? ';\n  (() => {\n    const _self = self;'
    : ';\n  return (() => {\n';
  const startIdx = productionSource.indexOf(startMarker);
  const endIdx = productionSource.indexOf(endMarker, startIdx);
  if (startIdx === -1 || endIdx === -1) {
    throw new Error('Test harness could not locate _capFactory boundary in production worker source.');
  }
  return (
    productionSource.slice(0, startIdx)
    + startMarker
    + buildRawCapFactoryExpr(bypass)
    + productionSource.slice(endIdx)
  );
}

export function openBrowserCapabilitySandboxForSecurityTest(
  def: CapabilityDefinition,
  options?: CapabilitySecurityTestOptions,
): CapabilityBrowserSession {
  const workerSource = buildCapabilityWorkerSourceForSecurityTest(def, 'browser', options);
  return openBrowserCapabilitySandboxWithWorkerSourceForTestOnly(def, workerSource, {
    freshWorkerPerRun: options?.freshWorkerPerRun,
  });
}
