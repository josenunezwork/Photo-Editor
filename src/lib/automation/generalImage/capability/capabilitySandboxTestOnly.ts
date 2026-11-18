/**
 * Test-only security-probe entrypoints for `project-capability-v1`.
 *
 * Never imported by production code (`capabilityCompiler.policy.test.ts` guards every non-test
 * file under `src/` and `scripts/` against importing this module or referencing its option names).
 * Used exclusively by adversarial unit/process/Playwright tests to prove runtime lockdown and
 * outer iframe/CSP/OS boundaries even when the compiler or inner JS kill-list is bypassed.
 */
import {
  CAPABILITY_IFRAME_SRCDOC,
  type CapabilityBrowserSession,
  type CapabilityExecutionMetrics,
} from './capabilityBrowserSandbox';
import {
  CAPABILITY_HARD_CEILINGS,
  CapabilitySandboxError,
  classifyCapabilityRuntimeError,
  effectiveCapabilityMemoryBytes,
  validateCapabilityOutput,
  validateWorkerReplyEnvelope,
  type CapabilityDefinition,
  type CapabilityOutputKind,
  type CapabilitySandboxErrorCode,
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

function randomTestRunId(): number {
  const buf = new Uint32Array(2);
  crypto.getRandomValues(buf);
  const hi = (buf[0]! & 0x001f_ffff) * 0x1_0000_0000;
  const id = hi + buf[1]!;
  return id > 0 ? id : 1;
}

export function openBrowserCapabilitySandboxForSecurityTest(
  def: CapabilityDefinition,
  options?: CapabilitySecurityTestOptions,
): CapabilityBrowserSession {
  const workerSource = buildCapabilityWorkerSourceForSecurityTest(def, 'browser', options);
  const freshWorkerPerRun = options?.freshWorkerPerRun ?? true;

  let mounted: { readonly iframe: HTMLIFrameElement; readonly port: MessagePort } | null = null;
  let closed = false;
  let queue: Promise<void> = Promise.resolve();

  const killFrame = (): void => {
    if (!mounted) return;
    const dead = mounted;
    mounted = null;
    try { dead.port.postMessage({ op: 'close' }); } catch { /* teardown is best-effort: the target may already be gone */ }
    try { dead.port.close(); } catch { /* teardown is best-effort: the target may already be gone */ }
    try { dead.iframe.remove(); } catch { /* teardown is best-effort: the target may already be gone */ }
  };

  const ensureFrame = async (timeoutMs: number): Promise<{ readonly iframe: HTMLIFrameElement; readonly port: MessagePort }> => {
    if (closed) throw new Error('capability-session-closed');
    if (mounted && mounted.iframe.isConnected) return mounted;
    killFrame();

    const hostParent = document.body ?? document.documentElement;
    if (!hostParent) throw new Error('capability-no-document-host');

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('aria-hidden', 'true');
    iframe.tabIndex = -1;
    iframe.style.display = 'none';
    iframe.srcdoc = CAPABILITY_IFRAME_SRCDOC;

    const frameReady = new Promise<{ readonly iframe: HTMLIFrameElement; readonly port: MessagePort }>((resolveReady, rejectReady) => {
      let settled = false;
      const failInit = (reason: string): void => {
        if (settled) return;
        settled = true;
        clearTimeout(initTimer);
        try { iframe.remove(); } catch { /* teardown is best-effort: the target may already be gone */ }
        rejectReady(new Error(reason));
      };
      const initTimer = setTimeout(() => failInit('capability-sandbox-frame-timeout'), Math.max(2_000, timeoutMs * 4));
      iframe.addEventListener('load', () => {
        if (settled) return;
        const win = iframe.contentWindow;
        if (!win) {
          failInit('capability-sandbox-frame-detached');
          return;
        }
        const channel = new MessageChannel();
        channel.port1.onmessage = (ev: MessageEvent<unknown>) => {
          if (settled) return;
          const d = ev.data as { ready?: unknown } | null;
          if (!d || d.ready !== true) {
            channel.port1.close();
            failInit('capability-invalid-worker-message');
            return;
          }
          settled = true;
          clearTimeout(initTimer);
          channel.port1.onmessage = null;
          resolveReady({ iframe, port: channel.port1 });
        };
        win.postMessage({ op: 'init', workerSource, freshWorkerPerRun }, '*', [channel.port2]);
      }, { once: true });
      iframe.addEventListener('error', () => failInit('capability-sandbox-frame-error'), { once: true });
    });

    hostParent.appendChild(iframe);
    mounted = await frameReady;
    if (closed) {
      killFrame();
      throw new Error('capability-session-closed');
    }
    return mounted;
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
    enqueue(async () => {
      const frame = await ensureFrame(timeoutMs);
      const id = randomTestRunId();
      const maxAllowedMemoryBytes = effectiveCapabilityMemoryBytes(def.limits.maxMemoryBytes, inputByteLength);
      const t0 = performance.now();

      return new Promise((resolve, reject) => {
        let settled = false;
        const cleanup = (): void => {
          frame.port.onmessage = null;
          frame.port.onmessageerror = null;
        };
        const finishError = (code: CapabilitySandboxErrorCode, debugDetail?: string | null): void => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          cleanup();
          killFrame();
          reject(new CapabilitySandboxError(code, debugDetail));
        };
        const timer = setTimeout(() => finishError('capability-deadline-exceeded', `timeout:${timeoutMs}ms`), timeoutMs);

        frame.port.onmessage = (ev: MessageEvent<unknown>): void => {
          if (settled) return;
          const env = validateWorkerReplyEnvelope(ev.data, id, expectedKind, maxAllowedMemoryBytes);
          if (!env.valid) {
            finishError(classifyCapabilityRuntimeError(env.error), env.error);
            return;
          }
          if (!env.ok) {
            finishError(classifyCapabilityRuntimeError(env.error), env.error);
            return;
          }
          settled = true;
          clearTimeout(timer);
          cleanup();
          resolve({
            buffer: env.buffer,
            elapsedMs: performance.now() - t0,
            usedBytes: env.usedBytes,
            fuelRemaining: env.fuelRemaining,
          });
        };
        frame.port.onmessageerror = (): void => finishError('capability-invalid-worker-message', 'capability-worker-message-error');
        frame.port.postMessage({ ...payload, id }, transfer);
      });
    });

  return {
    async reduceSet(rasters) {
      const copy = new Uint8Array(rasters.rgba.length);
      copy.set(rasters.rgba);
      const res = await dispatchOnce(
        { op: 'reduceSet', count: rasters.count, width: rasters.width, height: rasters.height, rgbaBuffer: copy.buffer },
        [copy.buffer],
        'set-summary',
        copy.byteLength,
        Math.min(4_000, Math.max(1_000, def.limits.maxMilliseconds * 4)),
      );
      return { summary: new Uint8Array(res.buffer), elapsedMs: res.elapsedMs, usedBytes: res.usedBytes, fuelRemaining: res.fuelRemaining };
    },
    async executePhoto(photo, summary) {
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
        def.outputKind,
        inputBytes,
        def.limits.maxMilliseconds,
      );
      const checked = validateCapabilityOutput(def, res.buffer, photo.width, photo.height);
      if (!checked.ok) {
        killFrame();
        throw new CapabilitySandboxError(classifyCapabilityRuntimeError(checked.reason), checked.reason);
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
    close() {
      if (closed) return;
      closed = true;
      killFrame();
    },
  };
}
